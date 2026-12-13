import { getPlanLabel } from "./planConfig.js";
import { CAPS, toShown } from "./capsConfig.js";
/* A Hebrew label for every action the admin functions write to
   admin_audit_log (WORKPLAN 176, spec §4.13). auditLabels.test.js parses the
   migration for every `admin_log('…'` and every action admin_record_action
   accepts, and fails if one has no label here — an unlabelled row would show
   the raw key ("package.grant") to the owner. */
export const AUDIT_LABELS = {
  "package.grant":       "מתן חבילה",
  "package.revoke":      "ביטול חבילה שניתנה",
  "ai_bonus.set":        "זיהויי AI נוספים לאירוע",
  "caps.update":         "שינוי מגבלות שימוש",
  "note.set":            "הערה פנימית",
  "event_flag.set":      "מתג לאירוע",
  "errors.mark":         "סימון שגיאות",
  "feedback.mark":       "סימון פניות",
  "role.set":            "שינוי הרשאת ניהול",
  "guests.view":         "צפייה ברשימת האורחים",
  "user.reset_email":    "שליחת קישור לאיפוס סיסמה",
  "user.resend_confirm": "שליחה חוזרת של מייל אישור",
  "undo":                "ביטול פעולה",
};

export function auditLabel(action) {
  return Object.prototype.hasOwnProperty.call(AUDIT_LABELS, action) ? AUDIT_LABELS[action] : "פעולה אחרת";
}

// ── before → after, in words (spec §4.13) ───────────────────────────────────
// Never "300 → 400": a line of numbers with no Hebrew letter reverses in an
// RTL paragraph (CLAUDE.md bug class 7). "מ־300 ל־400" is anchored by the
// Hebrew prefixes and reads right in either direction.

const n = (v) => (v === null || v === undefined ? "—" : Number.isFinite(Number(v)) ? Number(v).toLocaleString("he-IL") : String(v));
const flagValue = (v) => (v === null || v === undefined ? "ברירת המחדל" : v === true ? "פתוח" : v === false ? "סגור" : n(v));
const capValue = (key, v) => {
  const cap = CAPS.find((c) => c.key === key);
  if (!cap) return n(v);
  // "מגה־בייט", not "MB": inside a Hebrew sentence "8 MB" paints its unit on
  // the wrong side (the "187.7 MB" defect on the overview, 176).
  return cap.unit === "mb" ? `${n(toShown(cap, v))} מגה־בייט` : n(v);
};
const roleWord = (r) => (r === "admin" ? "מנהל" : "לקוח");

/** One line saying what changed; "" when the action has nothing to show. */
export function auditChange(row) {
  const b = row?.before ?? {};
  const a = row?.after ?? {};
  switch (row?.action) {
    case "package.grant":
      return `ניתנה „${getPlanLabel(a.plan)}”${a.event_id ? " לאירוע" : " לכל החשבון"}${a.expires_at ? ", עם תאריך סיום" : ""}`;
    case "package.revoke":
      return `בוטלה „${getPlanLabel(a.plan ?? b.plan)}”`;
    case "ai_bonus.set":
      return `תוספת זיהויים: מ־${n(b.extra ?? 0)} ל־${n(a.extra ?? 0)}`;
    case "caps.update":
      if (Object.keys(a).length === 0) return "המגבלות עודכנו";
      return Object.keys(a).map((k) => k === "system_notes"
        ? "ההערות לעצמכם עודכנו"
        : `${CAPS.find((c) => c.key === k)?.label ?? k}: מ־${capValue(k, b[k])} ל־${capValue(k, a[k])}`).join(" · ");
    case "note.set":
      return !b.body && a.body ? "נוספה הערה" : b.body && !a.body ? "ההערה נמחקה" : "ההערה עודכנה";
    case "event_flag.set":
      return `${a.key ?? b.key}: מ־${flagValue(b.value)} ל־${flagValue(a.value)}`;
    case "errors.mark":
      return a.seen ? `${n(a.count)} דיווחים סומנו כנקראו` : `${n(a.count)} דיווחים סומנו כלא נקראו`;
    case "feedback.mark":
      return a.seen ? `${n(a.count)} פניות סומנו כטופלו` : `${n(a.count)} פניות נפתחו מחדש`;
    case "role.set":
      return `${a.email ?? b.email ?? "חשבון"}: מ־${roleWord(b.role)} ל־${roleWord(a.role)}`;
    case "guests.view":
      return `הוצגו ${n(a.guests)} שורות אורחים`;
    case "undo":
      return `בוטל: ${auditLabel(a.action)}`;
    default:
      return "";
  }
}

/** Where a row's target lives in the panel, or null. */
export function auditTargetLink(row) {
  const id = row?.target_id;
  switch (row?.target_type) {
    case "event": return id ? `/admin/events/${id}` : null;
    case "user": return id ? `/admin/customers/${id}` : null;
    case "settings": return "/admin/limits";
    case "error_group": return "/admin/errors?show=all";
    case "feedback": return "/admin/feedback?show=all";
    default: return null;
  }
}
