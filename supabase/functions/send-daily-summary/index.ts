// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { runDailySummary } from "../_shared/dailySummaryRun.js";
import { generateVapidKeys, sendWebPush } from "../_shared/webPush.js";
import { makeResendSender } from "../_shared/resend.js";
import { EMAIL_FROM, EMAIL_REPLY_TO } from "../_shared/summaryEmail.js";

// =============================================================================
// send-daily-summary — Supabase Edge Function (WORKPLAN 166)
//
// The host's evening summary, as a Web Push notification to the devices they
// subscribed in "החשבון שלי": who answered today, who opened their personal
// link, what is due tomorrow. At most once a day per host, only when there is
// something new, never the same words twice. The decisions are in
// ../_shared/dailySummaryRun.js and ../_shared/dailySummary.js (the same code
// as the card on the event's page in the app); this file is the wiring.
//
// Called by pg_cron through public.daily_summary_tick() at 20:00 Israel time
// (migration 20261214100300_host_daily_summary.sql), which reads the URL and
// the secret from Vault.
//
// Request  (POST): body optional — {"dryRun": true} computes and reports the
//   messages it WOULD send, and writes and sends nothing.
//   Header `x-summary-secret` must equal DAILY_SUMMARY_SECRET.
// Response (JSON): { day, hosts, sent, skippedToday, nothingNew, sameAsLast, batchErrors,
//   expired, failed, emailed, emailFailed, emailUnconfigured } (+ messages on a dry run).
//
// SECOND MANAGER (30.12, owner's decision 21): an event's second manager gets
// the summary of the events shared with them too — on their own devices and
// their own email choice, never the owner's (db.sharedEvents).
//
// EMAIL (14.12, opt-in per account — summary_prefs, migration 20261214300200):
// the same summary to the hosts who chose "גם במייל", through Resend
// (../_shared/resend.js, ../_shared/summaryEmail.js). The key is Vault's
// resend_api_key, read through summary_email_key() (service role only); with
// none, email is skipped and counted, and push goes on as before.
//
// Secrets — NONE to set since 14.12 (migration 20261214300100): the tick's
// secret and the VAPID pair live in Vault, made by the server itself; the
// first run makes the pair. Env vars, if ever set, still win:
//   DAILY_SUMMARY_SECRET       — else Vault daily_summary_secret (daily_summary_secret_ok)
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY — else Vault (push_vapid_keys / push_store_vapid_keys)
//   VAPID_SUBJECT              — else mailto:plansupport@unica-events.co.il
//   RESEND_API_KEY             — else Vault resend_api_key (summary_email_key); none: no email
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY — auto-injected
//
// verify_jwt = false (supabase/config.toml): the caller is a scheduler.
// =============================================================================

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

/** PostgREST answers at most 1000 rows; read every page. */
async function all(query: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  // The caller's secret: the env var when set (the purge function's rule),
  // otherwise the one the migration put in Vault. Anything else is refused.
  const got = req.headers.get("x-summary-secret") ?? "";
  const expected = Deno.env.get("DAILY_SUMMARY_SECRET") ?? "";
  if (expected.length >= 16) {
    if (got.length !== expected.length) return json({ error: "forbidden" }, 403);
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff !== 0) return json({ error: "forbidden" }, 403);
  } else {
    if (got.length < 16) return json({ error: "forbidden" }, 403);
    const { data: okSecret, error: secretErr } = await sb.rpc("daily_summary_secret_ok", { p_secret: got });
    if (secretErr) {
      console.error("daily_summary_secret_ok failed", secretErr.message);
      return json({ error: "not configured" }, 503);
    }
    if (okSecret !== true) return json({ error: "forbidden" }, 403);
  }

  // The VAPID pair: env when both are set, else Vault — and on the very first
  // run, a new pair made here and stored (push_store_vapid_keys keeps an
  // existing pair, so a race cannot leave two).
  let vapid = {
    publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "",
    privateKey: Deno.env.get("VAPID_PRIVATE_KEY") ?? "",
    subject: Deno.env.get("VAPID_SUBJECT") || "mailto:plansupport@unica-events.co.il",
  };
  if (!vapid.publicKey || !vapid.privateKey) {
    const { data: stored, error: keysErr } = await sb.rpc("push_vapid_keys");
    if (keysErr) {
      console.error("push_vapid_keys failed", keysErr.message);
      return json({ error: "vapid not configured" }, 503);
    }
    let pair = stored;
    if (!pair) {
      const fresh = await generateVapidKeys();
      const { data: kept, error: storeErr } = await sb.rpc("push_store_vapid_keys",
        { p_public: fresh.publicKey, p_private: fresh.privateKey });
      if (storeErr || !kept) {
        console.error("push_store_vapid_keys failed", storeErr?.message);
        return json({ error: "vapid not configured" }, 503);
      }
      pair = kept;
      console.log("send-daily-summary: a VAPID key pair was made and stored in Vault");
    }
    vapid = { ...vapid, publicKey: pair.public, privateKey: pair.private };
  }
  if (!/^(mailto:|https:)/.test(vapid.subject)) {
    console.error("VAPID_SUBJECT must be mailto: or https:");
    return json({ error: "vapid not configured" }, 503);
  }

  // The email key: env when set, else Vault. A failure to read it costs the
  // email channel only — push still goes out.
  let resendKey = (Deno.env.get("RESEND_API_KEY") ?? "").trim();
  if (!resendKey) {
    const { data: k, error: kErr } = await sb.rpc("summary_email_key");
    if (kErr) console.error("summary_email_key failed", kErr.message);
    resendKey = typeof k === "string" ? k.trim() : "";
  }
  const sendEmail = resendKey
    ? makeResendSender({ apiKey: resendKey, from: EMAIL_FROM, replyTo: EMAIL_REPLY_TO })
    : null;

  let dryRun = false;
  try { dryRun = (await req.json())?.dryRun === true; } catch { /* no body */ }

  const db = {
    subscriptions: () => all((a, b) => sb.from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth").order("id").range(a, b)),
    // The accounts that chose email, with their confirmed address.
    emailHosts: () => all((a, b) => sb.rpc("summary_email_hosts").range(a, b)),
    states: async (users: string[]) => {
      const { data, error } = await sb.from("daily_summary_state")
        .select("user_id, last_day, last_fingerprint").in("user_id", users);
      if (error) throw error;
      return data ?? [];
    },
    // Not an event in "אירועים שנמחקו" (195.7a). Before that migration the
    // column does not exist (42703) — then every row is a live one.
    events: async (users: string[]) => {
      try {
        return await all((a, b) => sb.from("events")
          .select("id, user_id, name, date, payload").in("user_id", users).is("deleted_at", null).order("id").range(a, b));
      } catch (e) {
        if ((e as { code?: string })?.code !== "42703") throw e;
        return await all((a, b) => sb.from("events")
          .select("id, user_id, name, date, payload").in("user_id", users).order("id").range(a, b));
      }
    },
    // The live events these hosts co-manage (195.7c; owner's decision 21) —
    // each row tagged with the manager it is read for.
    sharedEvents: async (users: string[]) => {
      let links: any[];
      try {
        links = await all((a, b) => sb.from("event_managers")
          .select("event_id, user_id").in("user_id", users).order("event_id").order("user_id").range(a, b));
      } catch (e) {
        // A server without 195.7c: nobody co-manages anything.
        if (!/^(PGRST205|42P01)$/.test(String((e as { code?: string })?.code ?? ""))) throw e;
        return [];
      }
      const ids = [...new Set(links.map((l: any) => l.event_id))];
      const rows: any[] = [];
      for (let i = 0; i < ids.length; i += 100) {
        rows.push(...await all((a, b) => sb.from("events")
          .select("id, user_id, name, date, payload").in("id", ids.slice(i, i + 100)).is("deleted_at", null)
          .order("id").range(a, b)));
      }
      const byId = new Map(rows.map((e: any) => [e.id, e]));
      return links.filter((l: any) => byId.has(l.event_id))
        .map((l: any) => ({ ...byId.get(l.event_id), manager_id: l.user_id }));
    },
    // Every answer of these events, not only today's: "עוד לא ענו" leaves out
    // the guests a personal link answered for — as the card in the app does.
    responses: (ids: string[]) => all((a, b) => sb.from("rsvp_responses")
      .select("event_id, created_at, status, attending, guests_count, guest_id, phone, guest_name")
      .in("event_id", ids).order("id").range(a, b)),
    views: (ids: string[], since: string) => all((a, b) => sb.from("guest_link_views")
      .select("event_id, guest_id, first_viewed_at").in("event_id", ids).gte("first_viewed_at", since)
      .order("event_id").order("guest_id").range(a, b)),
    deleteSubscription: async (id: string) => {
      const { error } = await sb.from("push_subscriptions").delete().eq("id", id);
      if (error) console.error("delete subscription failed", error.message);
    },
    touchSubscription: async (id: string, at: string) => {
      const { error } = await sb.from("push_subscriptions").update({ last_sent_at: at }).eq("id", id);
      if (error) console.error("touch subscription failed", error.message);
    },
    markSent: async (user: string, day: string, fingerprint: string, at: string) => {
      const { error } = await sb.from("daily_summary_state")
        .upsert({ user_id: user, last_day: day, last_fingerprint: fingerprint, last_sent_at: at });
      if (error) console.error("mark sent failed", error.message);
    },
  };

  try {
    const report = await runDailySummary({
      db,
      send: (sub: any, payload: string) => sendWebPush(sub, payload, vapid),
      sendEmail,
      dryRun,
    });
    // Counts only in the log: no names, no endpoints.
    console.log("send-daily-summary", JSON.stringify({ ...report, messages: report.messages?.length }));
    return json(report);
  } catch (e) {
    console.error("send-daily-summary failed", (e as any)?.message ?? e);
    return json({ error: "run_failed" }, 500);
  }
});
