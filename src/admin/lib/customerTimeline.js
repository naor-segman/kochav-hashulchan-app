import { getPlanLabel } from "./planConfig.js";
import { auditLabel } from "./auditLabels.js";
import { isAccountWide } from "../../utils/entitlement.js";

/* ציר זמן ללקוח (spec night2 D17, WORKPLAN 176).
 *
 * "What happened with this customer" during a phone call, read top to bottom.
 * Front end only: everything here comes from admin_user_detail, which the
 * customer screen already loads — no new server code, no extra request.
 *
 * Pure. `now` is a parameter so "the package ended" is testable, and every
 * timestamp that does not parse is skipped rather than sorted as NaN (a row
 * with a broken date would otherwise jump to the top or the bottom at random).
 *
 * Text that came from the customer (event names, feedback, error messages) is
 * returned as plain strings and rendered as React text nodes by the screen. */

const SNIPPET = 90;

/** Life order: on equal timestamps the later kind is listed first, because the
 *  list is newest first — a signup stays under the event opened in the same
 *  second, not above it. */
const KIND_ORDER = ["signup", "confirm", "event_created", "event_updated", "purchase", "purchase_ended", "feedback", "error", "admin", "sign_in"];

function ts(v) {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function snippet(text) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  return s.length > SNIPPET ? `${s.slice(0, SNIPPET - 1)}…` : s;
}

const eventName = (name) => (name ? `„${name}”` : "בלי שם");

/**
 * @param {object} detail  admin_user_detail's answer
 * @param {Date}   now
 * @returns {{ id: string, at: string, t: number, kind: string, title: string, text?: string, to?: string }[]}
 */
export function buildCustomerTimeline(detail, now = new Date()) {
  if (!detail || typeof detail !== "object") return [];
  const nowT = now.getTime();
  const out = [];
  const add = (kind, id, at, title, extra = {}) => {
    const t = ts(at);
    if (t === null) return;
    out.push({ id: `${kind}:${id}`, at, t, kind, title, ...extra });
  };

  add("signup", detail.id ?? "u", detail.created_at, "נרשם לאתר");
  add("confirm", detail.id ?? "u", detail.email_confirmed_at, "אישר את כתובת המייל");
  add("sign_in", detail.id ?? "u", detail.last_sign_in_at, "הכניסה האחרונה לאתר");

  for (const e of Array.isArray(detail.events) ? detail.events : []) {
    if (!e?.id) continue;
    const to = `/admin/events/${e.id}`;
    add("event_created", e.id, e.created_at, `פתח אירוע ${eventName(e.name)}`, { to });
    // An event saved once has updated_at == created_at (or a few ms after the
    // insert trigger): that is not a separate "update" worth a line.
    const c = ts(e.created_at), u = ts(e.updated_at);
    if (u !== null && (c === null || u - c > 60_000)) {
      add("event_updated", e.id, e.updated_at, `עדכון אחרון באירוע ${eventName(e.name)}`, { to });
    }
  }

  for (const p of Array.isArray(detail.purchases) ? detail.purchases : []) {
    if (!p?.id) continue;
    const plan = getPlanLabel(p.plan || "free");
    const what = p.event_id ? ` לאירוע ${eventName(p.event_name)}` : isAccountWide(p) ? " לכל החשבון" : p.event_deleted_at ? " לאירוע שנמחק" : "";
    add("purchase", p.id, p.created_at, p.is_manually_managed ? `קיבל חבילה ${plan} ממנהל${what}` : `רכש חבילה ${plan}${what}`);
    const end = ts(p.expires_at);
    if (end !== null && end <= nowT) add("purchase_ended", p.id, p.expires_at, `החבילה ${plan} הסתיימה`);
  }

  for (const f of Array.isArray(detail.feedback) ? detail.feedback : []) {
    if (f?.id == null) continue;
    add("feedback", f.id, f.created_at, "שלח פנייה", { text: snippet(f.message) });
  }

  for (const r of Array.isArray(detail.errors) ? detail.errors : []) {
    if (r?.id == null) continue;
    add("error", r.id, r.created_at, "נתקל בשגיאה באתר", { text: snippet(r.message) });
  }

  for (const a of Array.isArray(detail.audit) ? detail.audit : []) {
    if (a?.id == null) continue;
    add("admin", a.id, a.at, `מנהל: ${auditLabel(a.action)}`, { text: [a.actor_email, a.note].filter(Boolean).join(" · ") });
  }

  return out.sort((x, y) => (y.t - x.t) || (KIND_ORDER.indexOf(y.kind) - KIND_ORDER.indexOf(x.kind)));
}

/** The Hebrew word shown in the kind column of each line. */
export const TIMELINE_KIND = {
  signup: "הרשמה",
  confirm: "חשבון",
  sign_in: "כניסה",
  event_created: "אירוע",
  event_updated: "אירוע",
  purchase: "רכישה",
  purchase_ended: "רכישה",
  feedback: "פנייה",
  error: "שגיאה",
  admin: "מנהל",
};
