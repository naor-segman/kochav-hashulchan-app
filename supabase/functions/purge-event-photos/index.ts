// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { ownedPaths, purgeHeartbeat } from "../_shared/purgePaths.js";

// =============================================================================
// purge-event-photos — Supabase Edge Function
//
// Deletes the photos of events whose retention window has passed. THE EVENTS
// ARE NOT DELETED — the guest list, seating, arrivals, costs and constraints
// all stay. Only the objects that cost money go, and only the fields that
// pointed at them are cleared.
//
// WHY THIS IS A FUNCTION AND NOT A CRON JOB IN SQL
//
// Deleting the row from storage.objects does NOT free the bytes: the object
// stays in the backing store and stays on the bill, while becoming unreachable
// and therefore un-deletable. Freeing it needs the Storage API, which needs the
// service role. SQL decides what is due and applies the result
// (public.photo_purge_due / public.photo_purge_finalize, migration
// 20260817000000_photo_retention.sql, driven against a real Postgres 16 by
// qa/photoRetentionSql.mjs). This does the one thing SQL cannot.
//
// ORDER MATTERS, and it is objects-then-payload on purpose. If this dies in
// between, the URLs are still in the payload, the event is still due, and the
// next run removes nothing (the objects are already gone) and finalizes
// normally. The reverse order would clear the only reference to a file that was
// still on the bill — unreachable and un-deletable forever.
//
// Request  (POST): no body. Header `x-purge-secret` must match PURGE_SECRET.
// Response (JSON): { scanned, purged, objectsRemoved, binPurged, binObjectsRemoved, failures: [...] }
//   each failure is { eventId, reason: "remove_failed" | "finalize_failed" |
//   "bin_due_failed" | "bin_remove_failed" | "bin_finalize_failed" };
//   the storage/database message is in the function's log, not here.
//
// Deploy:
//   supabase functions deploy purge-event-photos
//
// Schedule it hourly or nightly (Supabase dashboard → Integrations → Cron), as
// a POST to this function's URL with the `x-purge-secret` header set. Running
// it more often than the window is harmless: it is idempotent, and an event
// that is not due is not returned.
//
// Required Edge Function secrets:
//   PURGE_SECRET               — a long random string, also set on the cron job
//   SUPABASE_URL               — auto-injected
//   SUPABASE_SERVICE_ROLE_KEY  — auto-injected
//
// Set `verify_jwt = false` for this function (supabase/config.toml): the caller
// is a scheduler, not a signed-in user, and it authenticates with the shared
// secret below instead.
// =============================================================================

/** The bucket every event-site photo lives in. */
const BUCKET = "event-site";

/** Events per invocation. Bounds a run so a backlog cannot time the function
 *  out and then time out again forever; the remainder is picked up next run. */
const BATCH = 200;

/** 195.7a — the buckets an event's files live in, each under `<eventId>/`.
 *  Binned events (deleted 30 days ago) lose all of them, then the row. */
const BIN_BUCKETS = ["event-site", "event-album", "vendor-files"];
const BIN_BATCH = 50;
const REMOVE_CHUNK = 100;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// storagePath() lived here and turned ANY "/event-site/" URL into a path to
// delete. Replaced by ownedPaths() in ../_shared/purgePaths.js, which also
// requires the path to sit inside the due event's own folder — see there.

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // The scheduler is not a signed-in user, so there is no JWT to check. The
  // shared secret is what stops this endpoint — which deletes customer data
  // across every account — from being callable by anyone who learns the URL.
  //
  // Compared with a length check first and a constant-time-ish scan after, and
  // an absent/blank PURGE_SECRET refuses everything rather than accepting
  // everything, which is the failure mode a missing env var usually has.
  const expected = Deno.env.get("PURGE_SECRET") ?? "";
  const got = req.headers.get("x-purge-secret") ?? "";
  if (expected.length < 16) {
    console.error("PURGE_SECRET is unset or too short — refusing every request");
    return json({ error: "not configured" }, 503);
  }
  if (got.length !== expected.length) return json({ error: "forbidden" }, 403);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return json({ error: "forbidden" }, 403);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  // The admin panel's "did it really run" (176, D14): one system_heartbeat row,
  // written ONLY here — after the secret check, so an unauthenticated request
  // cannot fake a red row — and never allowed to change the purge or its
  // response (e.g. the table is not migrated yet).
  const beat = async (summary: unknown, error: string | null) => {
    try {
      const { error: hbErr } = await supabase.from("system_heartbeat")
        .upsert(purgeHeartbeat(summary, error), { onConflict: "key" });
      if (hbErr) console.error("purge-event-photos heartbeat failed", hbErr.message);
    } catch (e) {
      console.error("purge-event-photos heartbeat failed", String(e));
    }
  };

  const { data: dueRows, error: dueErr } = await supabase
    .rpc("photo_purge_due", { batch_limit: BATCH });
  // The database's own words go to the log, not the response (audit 3.10,
  // leftovers — the same rule as S5 for the other functions). The caller is
  // only the scheduler, but a response body is what a cron dashboard stores
  // and shows; the log is where the detail belongs.
  if (dueErr) {
    console.error("photo_purge_due failed", dueErr);
    await beat(null, "purge_due_failed");
    return json({ error: "purge_due_failed" }, 500);
  }

  const rows = (dueRows ?? []) as Array<{ event_id: string; urls: string[] }>;
  const failures: Array<{ eventId: string; reason: string }> = [];
  let purged = 0;
  let objectsRemoved = 0;

  for (const row of rows) {
    // ONLY paths inside this event's own folder. See _shared/purgePaths.js:
    // this runs as the service role, and the URLs come from a payload the
    // owner can write — so without the folder check, any user could have the
    // purge delete another customer's photos by pasting their URLs in.
    const paths = ownedPaths(row.urls ?? [], row.event_id, BUCKET);

    // A due event whose URLs all point somewhere else still has to be
    // finalized: the fields are dead references either way, and skipping it
    // would leave it due forever and re-scanned on every run.
    if (paths.length > 0) {
      const { error: rmErr } = await supabase.storage.from(BUCKET).remove(paths);
      if (rmErr) {
        // Do NOT finalize. Leaving the URLs in the payload keeps the event due,
        // so the next run tries again. Clearing them here would strand the
        // objects with nothing left pointing at them.
        console.error("purge-event-photos remove failed", row.event_id, rmErr.message);
        failures.push({ eventId: row.event_id, reason: "remove_failed" });
        continue;
      }
      objectsRemoved += paths.length;
    }

    const { error: finErr } = await supabase.rpc("photo_purge_finalize", { ev_id: row.event_id });
    if (finErr) {
      // The objects are gone but the payload still names them. The event stays
      // due and the next run finalizes it — `remove()` on already-deleted keys
      // is not an error, which is what makes the retry safe.
      console.error("purge-event-photos finalize failed", row.event_id, finErr.message);
      failures.push({ eventId: row.event_id, reason: "finalize_failed" });
      continue;
    }
    purged++;
  }

  // ── 195.7a: the recycle bin ────────────────────────────────────────────────
  // An event deleted 30 days ago (migration 20261222100100_event_history):
  // every file in its folders, THEN the row — the same order as above, for
  // the same reason. A failed removal leaves the row, which stays due.
  let binPurged = 0;
  let binObjectsRemoved = 0;
  const { data: binData, error: binErr } = await supabase
    .rpc("event_bin_purge_due", { batch_limit: BIN_BATCH });
  if (binErr) {
    // Not on the server yet (the migration waits for the owner): not a failure.
    if (binErr.code !== "PGRST202") {
      console.error("event_bin_purge_due failed", binErr);
      failures.push({ eventId: "-", reason: "bin_due_failed" });
    }
  }
  const binRows = (Array.isArray(binData) ? binData : []) as Array<{ event_id: string; objects: Array<{ bucket: string; name: string }> }>;
  for (const row of binRows) {
    // Listed by SQL from storage.objects by folder; checked again here, since
    // this runs as the service role: only this event's own folder, only the
    // three buckets.
    const byBucket = new Map<string, string[]>();
    for (const o of Array.isArray(row.objects) ? row.objects : []) {
      if (!o || !BIN_BUCKETS.includes(o.bucket) || typeof o.name !== "string") continue;
      if (!o.name.startsWith(`${row.event_id}/`) || o.name.includes("..")) continue;
      byBucket.set(o.bucket, [...(byBucket.get(o.bucket) ?? []), o.name]);
    }
    let removed = 0;
    let ok = true;
    for (const [bucket, paths] of byBucket) {
      for (let i = 0; i < paths.length && ok; i += REMOVE_CHUNK) {
        const { error: rmErr } = await supabase.storage.from(bucket).remove(paths.slice(i, i + REMOVE_CHUNK));
        if (rmErr) {
          console.error("purge-event-photos bin remove failed", row.event_id, rmErr.message);
          ok = false;
        } else {
          removed += Math.min(REMOVE_CHUNK, paths.length - i);
        }
      }
      if (!ok) break;
    }
    if (!ok) {
      failures.push({ eventId: row.event_id, reason: "bin_remove_failed" });
      continue;
    }
    binObjectsRemoved += removed;
    const { data: gone, error: finErr } = await supabase.rpc("event_bin_purge_finalize", { ev_id: row.event_id });
    if (finErr) {
      console.error("purge-event-photos bin finalize failed", row.event_id, finErr.message);
      failures.push({ eventId: row.event_id, reason: "bin_finalize_failed" });
      continue;
    }
    if (gone === true) binPurged++;
  }

  const summary = { scanned: rows.length, purged, objectsRemoved, binPurged, binObjectsRemoved, failures };
  console.log("purge-event-photos", JSON.stringify(summary));
  await beat(summary, null);
  return json(summary);
});
