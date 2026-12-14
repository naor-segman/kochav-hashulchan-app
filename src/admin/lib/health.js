// "מה קורה במערכת" — the verdicts the health screen and the dashboard draw
// from admin_health() (WORKPLAN 176, spec night2 §2.3 / D14).
//
// The nightly photo purge is judged from what the FUNCTION wrote (its
// heartbeat row) and what pg_net still holds of the HTTP answers — never from
// cron's "succeeded", which only means the request was queued. A verdict with
// nothing to stand on is "unknown", and unknown is never shown as success.

export const PURGE_FRESH_MS = 26 * 60 * 60 * 1000;

const ms = (iso) => { const t = Date.parse(iso ?? ""); return Number.isNaN(t) ? null : t; };
const is2xx = (r) => Number(r?.status_code) >= 200 && Number(r?.status_code) < 300;

/**
 * purgeHealth(h, now) — h is admin_health() (or its `purge` part).
 *   { verdict: "ok" | "failed" | "stale" | "unknown", at, files, code }
 *
 *   ok       the heartbeat is ok and younger than 26 h, and no non-2xx HTTP
 *            answer is newer than it
 *   failed   the heartbeat says ok=false, or a non-2xx answer is newer than
 *            the last ok heartbeat
 *   stale    the heartbeat is older than 26 h — or there is none while cron
 *            ran in the last 26 h AND no 2xx answer is on record
 *   unknown  nothing to judge by
 */
export function purgeHealth(h, now = Date.now()) {
  const p = h?.purge ?? h ?? {};
  const hb = p.heartbeat && typeof p.heartbeat === "object" ? p.heartbeat : null;
  const http = Array.isArray(p.http) ? p.http.filter((r) => ms(r?.at) !== null) : [];
  const hbAt = hb ? ms(hb.at) : null;
  const files = Number.isFinite(Number(hb?.detail?.files_removed)) ? Number(hb.detail.files_removed) : null;

  if (hb && hb.ok === false) return { verdict: "failed", at: hb.at ?? null, files, code: null };

  const okAt = hb && hb.ok === true ? hbAt : null;
  const badNewer = http
    .filter((r) => !is2xx(r) && (okAt === null || ms(r.at) > okAt))
    .sort((a, b) => ms(b.at) - ms(a.at))[0];
  if (badNewer) return { verdict: "failed", at: badNewer.at, files: null, code: badNewer.status_code ?? null };

  if (hb && hbAt !== null) {
    if (now - hbAt > PURGE_FRESH_MS) return { verdict: "stale", at: hb.at, files, code: null };
    if (hb.ok === true) return { verdict: "ok", at: hb.at, files, code: null };
  }

  const cronAt = ms(p.cron_last?.at);
  const cronRecent = cronAt !== null && now - cronAt <= PURGE_FRESH_MS;
  if (!hb && cronRecent && !http.some(is2xx)) return { verdict: "stale", at: p.cron_last.at, files: null, code: null };

  return { verdict: "unknown", at: null, files: null, code: null };
}

/** True for the verdicts that put a red row in "מחכה לכם". */
export const purgeNeedsLook = (v) => v === "failed" || v === "stale";

/** The last N HTTP answers, newest first, as { at, ok, code }. */
export function purgeHttpRows(h, n = 7) {
  const http = Array.isArray(h?.purge?.http) ? h.purge.http : [];
  return http
    .filter((r) => ms(r?.at) !== null)
    .sort((a, b) => ms(b.at) - ms(a.at))
    .slice(0, n)
    .map((r) => ({ at: r.at, ok: is2xx(r), code: r.status_code ?? null, error: r.error ?? null }));
}

/** Hebrew names for the storage buckets. */
export const BUCKET_LABELS = { "event-site": "תמונות אתר האירוע", "event-album": "אלבום משותף", "vendor-files": "קבצי ספקים" };
export const bucketLabel = (b) => BUCKET_LABELS[b] ?? b;

/** Bytes → "12.3" (MB, one decimal; 0 → "0"). */
export function mb(bytes) {
  const v = Number(bytes);
  if (!Number.isFinite(v) || v <= 0) return "0";
  const m = v / (1024 * 1024);
  return m < 0.1 ? "0.1" : m.toLocaleString("he-IL", { maximumFractionDigits: 1 });
}
