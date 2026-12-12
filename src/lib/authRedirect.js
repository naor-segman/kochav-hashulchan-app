/* The address the page was OPENED with, kept before Supabase reads it
 * (audit 192, ACC-12 / ACC-13).
 *
 * supabase-js reads an emailed link's fragment (#access_token=…&type=recovery,
 * or #error=…) while the client is being created — at module load, before any
 * screen renders — and then wipes it from the address bar. The reset and
 * confirmation screens are lazy chunks that render later, so they found an
 * empty fragment: an old reset link showed "הקישור הזה כבר לא פעיל" while the
 * recovery session had in fact been created, and a failed confirmation link
 * (#error=access_denied…) on a phone that was signed in to ANOTHER account
 * said "האימייל אושר ✓" and opened that other account.
 *
 * This module is imported by lib/supabase.js, so it is evaluated before
 * createClient runs, and it records the address untouched.
 */
let opened = null;

/** Record where the page was opened. Called once below; tests call it too. */
export function captureAuthUrl(loc) {
  opened = loc ? { pathname: loc.pathname || "", search: loc.search || "", hash: loc.hash || "" } : null;
}

if (typeof window !== "undefined") captureAuthUrl(window.location);

/**
 * The parameters an auth link brought to `pathname` — query and fragment
 * together (the fragment wins). The address the page was opened with when it
 * was opened there; the current one otherwise (a screen reached by navigating
 * inside the app has nothing consumed).
 */
export function authLinkParams(pathname) {
  const src = opened && opened.pathname === pathname
    ? opened
    : (typeof window !== "undefined" ? window.location : { search: "", hash: "" });
  const out = {};
  for (const part of [src.search || "", (src.hash || "").replace(/^#/, "")]) {
    new URLSearchParams(part.replace(/^\?/, "")).forEach((v, k) => { out[k] = v; });
  }
  return out;
}

/** The link reports a failure of its own (Supabase's redirect for a spent or expired link). */
export function linkFailed(params) {
  return !!(params.error || params.error_code || params.error_description);
}
