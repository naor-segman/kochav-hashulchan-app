import { supabase, isSupabaseConfigured } from "../lib/supabase.js";
import { scrubRoute } from "./errorReport.js";

/**
 * Send typed feedback somewhere the owner can actually read it.
 *
 * `reportError` catches what CRASHES. This catches what is merely wrong — the
 * button nobody finds, the wording that misleads, the step that works and is
 * still the wrong step. None of those throw, so no amount of error reporting
 * surfaces them.
 *
 * Unlike `reportError` this one is allowed to fail LOUDLY: a person deliberately
 * typed something and pressed a button, and telling them it was sent when it was
 * not is worse than telling them it failed. So this returns a result instead of
 * swallowing, and the screen says something true either way.
 *
 * The route is scrubbed of public tokens before it leaves the browser — a token
 * in a URL is a credential, and this lands in a table the admin panel reads.
 * `scrubRoute` is imported rather than re-implemented: two copies of a security
 * rule is one copy that will fall behind.
 */
export async function submitFeedback({ kind, message, contact }, { client = supabase } = {}) {
  const text = String(message || "").trim();
  if (!text) return { ok: false, reason: "empty" };

  if (!isSupabaseConfigured || !client) {
    // Nothing to send to. Say so — the screen offers the mail fallback.
    return { ok: false, reason: "offline" };
  }

  try {
    const { data, error } = await client.rpc("submit_feedback", {
      p_kind:       kind || "other",
      p_message:    text.slice(0, 4000),
      p_contact:    String(contact || "").trim().slice(0, 200) || null,
      p_route:      typeof window !== "undefined" ? scrubRoute(window.location.pathname) : "",
      p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    });
    if (error) return { ok: false, reason: "error" };
    // The RPC returns false when it drops the row on its rate ceiling.
    if (data === false) return { ok: false, reason: "throttled" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "error" };
  }
}

/* ── 195.7b: a signed-in customer's problem report ───────────────────────────
 *
 * Goes to the report-problem edge function: saved for the panel's "תקלות
 * ופניות", emailed to support, and an automatic "קיבלנו" to the account's own
 * address. The event and the screen ride along (owner 22.12: "שמצרף אוטומטית
 * את האירוע, המסך והמכשיר").
 *
 * When the function cannot be reached — not deployed yet (404), no network,
 * a server error — the report still goes in through the submit_problem_report
 * RPC: saved for the panel, no email. The person is told "received" either
 * way, because it was. Only a real refusal (too many reports) says otherwise.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "iPhone · Safari · 390×844" — enough to reproduce, nothing identifying. */
export function describeDevice(ua = typeof navigator !== "undefined" ? navigator.userAgent : "",
  w = typeof window !== "undefined" ? window.innerWidth : 0,
  h = typeof window !== "undefined" ? window.innerHeight : 0) {
  const s = String(ua || "");
  const os = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? "Android"
    : /Windows/.test(s) ? "Windows" : /Mac OS X|Macintosh/.test(s) ? "Mac" : /Linux/.test(s) ? "Linux" : "";
  const browser = /SamsungBrowser/.test(s) ? "Samsung" : /Edg\//.test(s) ? "Edge" : /CriOS|Chrome\//.test(s) ? "Chrome"
    : /FxiOS|Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : "";
  const size = w > 0 && h > 0 ? `${Math.round(w)}×${Math.round(h)}` : "";
  return [os, browser, size].filter(Boolean).join(" · ").slice(0, 120);
}

function functionStatus(error) {
  const res = error?.context;
  return typeof res?.status === "number" ? res.status : 0;
}

/**
 * @param {{ kind: string, message: string, contact?: string, eventId?: string|null, from?: string }} r
 *   eventId: the event's CLOUD id (the server keeps it only if it is the caller's own)
 *   from:    the app route the person came from (scrubbed again here)
 * @returns {Promise<{ ok: true, mailed: boolean } | { ok: false, reason: string }>}
 */
export async function submitProblemReport({ kind, message, contact, eventId, from }, { client = supabase } = {}) {
  const text = String(message || "").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (!isSupabaseConfigured || !client) return { ok: false, reason: "offline" };

  const body = {
    kind: kind || "bug",
    message: text.slice(0, 4000),
    contact: String(contact || "").trim().slice(0, 200) || null,
    route: scrubRoute(from || (typeof window !== "undefined" ? window.location.pathname : "")).slice(0, 200),
    device: describeDevice(),
    user_agent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 300) : "",
    event_id: typeof eventId === "string" && UUID_RE.test(eventId) ? eventId : null,
  };

  try {
    const { data, error } = await client.functions.invoke("report-problem", { body });
    if (!error && data?.ok) return { ok: true, mailed: data.mail?.customer === "sent" };
    const status = functionStatus(error);
    if (status === 429) return { ok: false, reason: "throttled" };
    if (status === 400) return { ok: false, reason: "error" };
    // 401 / 404 / 5xx / no answer: the RPC below.
  } catch { /* the RPC below */ }

  try {
    const { data, error } = await client.rpc("submit_problem_report", {
      p_kind: body.kind, p_message: body.message, p_contact: body.contact, p_route: body.route,
      p_user_agent: body.user_agent, p_device: body.device, p_event: body.event_id,
    });
    if (!error && data?.ok) return { ok: true, mailed: false };
    if (data?.reason === "throttled") return { ok: false, reason: "throttled" };
  } catch { /* the plain feedback path below */ }

  // Last: the anonymous path every visitor has (no event, no email).
  const plain = await submitFeedback({ kind, message: text, contact }, { client });
  return plain.ok ? { ok: true, mailed: false } : plain;
}
