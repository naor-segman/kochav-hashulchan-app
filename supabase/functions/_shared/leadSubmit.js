/**
 * submit-lead — a new lead from the site (WORKPLAN 195, owner's decision 17).
 *
 * Two doors lead here, both WITHOUT an account:
 *   form — /feedback sent signed out, with a way to reach the sender;
 *   bot  — the package chat on the home/pricing page, after the visitor
 *          ticked "מאשרים שתחזרו אלינו" and left a phone.
 *
 * THE FLOW
 *   1. Only the site's own pages (APP_ORIGINS) — a bare script that sends no
 *      Origin is turned away; one that forges it meets the ceilings.
 *   2. submit_lead (service role, with the address the gateway passed) checks
 *      the fields, the per-address and daily ceilings, and a double tap.
 *   3. Only for a fresh row: one email to plan@ through Resend (key: the
 *      RESEND_API_KEY env, else Vault's resend_api_key via summary_email_key).
 *      NO KEY IS NOT A FAILURE: the lead is saved, the mail recorded as
 *      skipped (owner: the key is not set yet).
 *   4. lead_mail_result records what happened to the mail, once.
 *
 * STATUS CODES. Never 404 — the app tells "not deployed" by exactly that and
 * falls back to the submit_lead RPC as anon (saved, no mail).
 *   200 {ok, id, duplicate?, mail?} · 400 {reason} · 403 · 413 · 429 throttled
 *   · 503 not_migrated / not_configured · 500 failed
 *
 * Plain JavaScript: ../submit-lead/index.ts builds the real client,
 * supabase/tests/leadSubmit.test.js drives this with fakes.
 */
import { corsHeaders } from "./cors.js";
import { EMAIL_FROM } from "./summaryEmail.js";
import { leadEmail } from "./leadEmail.js";

export const MAX_LEAD_BODY = 16_384;
export const DEFAULT_APP_ORIGINS = "https://plan.unica-events.co.il";
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : null);

/** The visitor's address as the gateway passes it — never stored (submit_lead hashes it with the day's salt). */
export function clientIp(h) {
  const v = h.get("cf-connecting-ip") || (h.get("x-forwarded-for") ?? "").split(",")[0] || h.get("x-real-ip") || "";
  return v.trim().slice(0, 100) || null;
}

/**
 * @param {Request} req
 * @param {{ serviceClient: () => any | null,
 *           makeSender: (o: {apiKey: string, from: string}) => Function,
 *           env?: { APP_ORIGINS?: string, RESEND_API_KEY?: string },
 *           sleep?: (ms: number) => Promise<void>, log?: Console }} deps
 */
export async function handleLeadSubmit(req, deps) {
  const log = deps.log ?? console;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const cors = corsHeaders(req.headers.get("Origin"), deps.env?.APP_ORIGINS || DEFAULT_APP_ORIGINS);
  const reply = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { code: "method" });
  if (!cors["Access-Control-Allow-Origin"]) return reply(403, { code: "forbidden" });

  if (Number(req.headers.get("Content-Length") ?? "0") > MAX_LEAD_BODY) return reply(413, { code: "too_large" });
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_LEAD_BODY) return reply(413, { code: "too_large" });
  let body;
  try { body = JSON.parse(raw); } catch { return reply(400, { code: "bad_request" }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, { code: "bad_request" });

  const svc = deps.serviceClient();
  if (!svc) return reply(503, { code: "not_configured" });

  const ctx = body.context && typeof body.context === "object" && !Array.isArray(body.context) ? body.context : null;
  const submit = () => svc.rpc("submit_lead", {
    p_source: str(body.source, 10) ?? "",
    p_contact: str(body.contact, 200) ?? "",
    p_message: str(body.message, 4000),
    p_context: ctx,
    p_consent: body.consent === true,
    p_ip: clientIp(req.headers),
  });
  let { data: lead, error } = await submit();
  if (error?.code === "PGRST303") {
    log.error("submit_lead: PGRST303, retrying once");
    await sleep(300);
    ({ data: lead, error } = await submit());
  }
  if (error) {
    const code = String(error.code ?? "");
    if (code === "PGRST202" || code === "42883") return reply(503, { code: "not_migrated" });
    log.error("submit-lead: submit failed", code, error.message);
    return reply(500, { code: "failed" });
  }
  if (!lead?.ok) {
    if (lead?.reason === "throttled") return reply(429, { code: "throttled" });
    return reply(400, { code: "invalid", reason: String(lead?.reason ?? "bad_request") });
  }
  if (!lead.fresh) return reply(200, { ok: true, id: lead.id, duplicate: true });

  // The mail. Nothing below can turn a saved lead into an error.
  let key = String(deps.env?.RESEND_API_KEY ?? "").trim();
  if (!key) {
    try {
      const { data, error: e } = await svc.rpc("summary_email_key");
      if (e) log.error("submit-lead: summary_email_key failed", e.message);
      key = typeof data === "string" ? data.trim() : "";
    } catch (e) {
      log.error("submit-lead: summary_email_key threw", String(e?.message ?? e));
    }
  }
  let mail = "skipped";
  let reason = null;
  if (!key) {
    reason = "no_key";
    log.error("submit-lead: mail skipped — no resend_api_key in Vault (the lead is saved)", lead.id);
  } else {
    try {
      const send = deps.makeSender({ apiKey: key, from: EMAIL_FROM });
      const s = await send(leadEmail({ lead }), `lead-${lead.id}`);
      mail = s.ok ? "sent" : "failed";
      if (!s.ok) log.error("submit-lead: mail failed", lead.id, s.status);
    } catch (e) {
      mail = "failed";
      log.error("submit-lead: mail threw", lead.id, String(e?.message ?? e));
    }
  }
  try {
    const { error: e } = await svc.rpc("lead_mail_result", { p_id: lead.id, p_mail: mail, p_reason: reason });
    if (e) log.error("submit-lead: mail result not recorded", lead.id, e.message);
  } catch (e) {
    log.error("submit-lead: mail result threw", lead.id, String(e?.message ?? e));
  }
  return reply(200, { ok: true, id: lead.id, mail });
}
