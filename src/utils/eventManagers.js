import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

/* 195.7c — a second manager for an event (owner 22.12: "להוסיף משתמש מנהל
 * נוסף לאותו אירוע… הבן זוג… עד 2"). Migration 20261222100300_event_comanager.
 *
 * Simpler since 30.12 (owner's decision 20, migration 20261230100300): the
 * owner adds an address, and that is all. Whoever signs in with that
 * CONFIRMED address finds the event in their list — no link, no invitation
 * screen, no accept click (cloudSync's fetchCloudEvents claims it on every
 * read). The second manager reads and edits the event like the owner. Only
 * the owner adds, removes, and deletes the event; the second manager can
 * leave. At most two managers — the server's rule, not this file's.
 *
 * /join/<token> still works for links sent before 30.12 (peekInvite,
 * acceptInvite — JoinEventScreen). No new links are shown. */

const notReady = () => Object.assign(new Error("not_configured"), { code: "not_configured" });

function raise(error) {
  const e = new Error(error?.message || "request failed");
  e.code = error?.code;
  throw e;
}

async function call(fn, args) {
  if (!isSupabaseConfigured || !supabase) throw notReady();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) raise(error);
  return data;
}

/** The event is another account's, shared with `userId`. */
export function isSharedWithMe(ev, userId) {
  return !!(ev?.ownerId && userId && ev.ownerId !== userId);
}

export const inviteManager    = (cloudId, email) => call("invite_event_manager", { p_event: cloudId, p_email: email });
export const listManagers     = (cloudId) => call("event_managers_of", { p_event: cloudId });
export const removeManager    = (cloudId) => call("remove_event_manager", { p_event: cloudId });
export const leaveEvent       = (cloudId) => call("leave_managed_event", { p_event: cloudId });
export const peekInvite       = (token) => call("event_manager_invite_peek", { p_token: token });
export const acceptInvite     = ({ token = null, inviteId = null }) =>
  call("accept_event_manager_invite", { p_token: token, p_invite: inviteId });

/** How long an addition waits for the address to sign in (round 3, owner
 *  30.12) — the server's event_manager_invites.expires_at default
 *  (20261230100600_round3), pinned by eventManagers.test.js. */
export const INVITE_DAYS = 14;

/**
 * What is left of an open addition, in words: "בתוקף עוד 13 ימים", "בתוקף עוד יום אחד",
 * "בתוקף עוד פחות מיום". Two instants subtracted — a countdown, not a calendar date, so
 * no day can shift. "" when it is not known.
 */
export function inviteLeft(expiresAt, now = Date.now()) {
  const end = Date.parse(expiresAt ?? "");
  if (!Number.isFinite(end)) return "";
  const days = Math.floor((end - now) / 86_400_000);
  if (end <= now) return "";
  if (days < 1) return "בתוקף עוד פחות מיום";
  return days === 1 ? "בתוקף עוד יום אחד" : `בתוקף עוד ${days} ימים`;
}

/** "d***@gmail.com" — the address waiting to sign in, as the owner's card shows it. */
export function maskEmail(raw) {
  const e = String(raw ?? "").trim();
  const at = e.indexOf("@");
  return at < 1 ? e : `${e[0]}***${e.slice(at)}`;
}

/** A token as the link carries it — 64 hex characters, or null. */
export function cleanToken(raw) {
  const t = String(raw ?? "").trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(t) ? t : null;
}

/** The address as the owner typed it, or null when it is not one. */
export function cleanEmail(raw) {
  const e = String(raw ?? "").trim().toLowerCase();
  return e.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

/** What the host is told when a call fails. */
export function managersErrorNote(err) {
  const code = String(err?.code ?? "");
  const msg = String(err?.message ?? "");
  if (/^(PGRST202|PGRST205|42883|42P01)$/.test(code) || code === "not_configured") {
    return "האפשרות הזו עוד לא פעילה. נסו שוב מאוחר יותר.";
  }
  if (/manager_limit/.test(msg)) return "לאירוע כבר יש שני מנהלים — זה המקסימום.";
  if (/manager_cap/.test(msg)) return "החשבון הזה כבר מנהל 20 אירועים של אחרים — זה המקסימום.";
  if (/invite_bad_email/.test(msg)) return "כתובת המייל לא תקינה.";
  if (/invite_self/.test(msg)) return "זו הכתובת שלכם — אתם כבר מנהלים את האירוע.";
  if (/invite_rate/.test(msg)) return "נשלחו יותר מדי הזמנות היום לאירוע הזה. נסו שוב מחר.";
  if (/invite_expired/.test(msg)) return "תוקף ההזמנה פג. בקשו ממי שהזמין אתכם לשלוח הזמנה חדשה.";
  if (/invite_used/.test(msg)) return "ההזמנה הזו כבר שומשה או בוטלה. בקשו הזמנה חדשה.";
  if (/invite_unconfirmed/.test(msg)) return "צריך קודם לאשר את כתובת המייל של החשבון — חפשו את מייל האישור שקיבלתם.";
  if (/invite_email_mismatch/.test(msg)) return "ההזמנה נשלחה לכתובת מייל אחרת. היכנסו עם החשבון של הכתובת שהוזמנה.";
  if (/invite_not_found/.test(msg) || code === "P0002") return "ההזמנה לא נמצאה — ייתכן שבוטלה או שהאירוע נמחק.";
  return "לא הצלחנו. בדקו את החיבור ונסו שוב.";
}
