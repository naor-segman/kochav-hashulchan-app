import { getPlanLabel } from "./planConfig.js";
import { CAPS, toShown } from "./capsConfig.js";
/* A Hebrew label for every action the admin functions write to
   admin_audit_log (WORKPLAN 176, spec §4.13). auditLabels.test.js parses the
   migration for every `admin_log('…'` and every action admin_record_action
   accepts, and fails if one has no label here — an unlabelled row would show
   the raw key ("package.grant") to the owner. */
export const AUDIT_LABELS = {
  "package.grant":       "פתיחת חבילה בתשלום",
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
  // 20261214200100_admin_ops_2 (spec night2 §3.1e). A user action writes two
  // rows: the request (under the admin's own login) and its result.
  "notice.set":                     "עדכון הודעה ללקוחות",
  "user.ban":                       "חסימת לקוח",
  "user.ban.done":                  "החסימה בוצעה",
  "user.ban.failed":                "החסימה נכשלה",
  "user.unban":                     "ביטול חסימה",
  "user.unban.done":                "ביטול החסימה בוצע",
  "user.unban.failed":              "ביטול החסימה נכשל",
  "user.delete":                    "מחיקת חשבון לקוח",
  "user.delete.done":               "החשבון נמחק",
  "user.delete.failed":             "מחיקת החשבון נכשלה",
  "storage.cleanup_orphans":        "ניקוי קבצים שלא שייכים לאף אירוע",
  "storage.cleanup_orphans.done":   "הקבצים נוקו",
  "storage.cleanup_orphans.failed": "ניקוי הקבצים נכשל",
  "template.save":                  "שמירת תבנית פתיחה",
  "template.delete":                "מחיקת תבנית פתיחה",
  // 20261222100200_support_tools (195.7b).
  "feedback.status":                "מצב פנייה",
  "user.confirm_email":             "אישור מייל ידני",
  "user.confirm_email.done":        "המייל אושר",
  "user.confirm_email.failed":      "אישור המייל נכשל",
  "user.change_email":              "שינוי המייל של לקוח",
  "user.change_email.done":         "המייל שונה",
  "user.change_email.failed":       "שינוי המייל נכשל",
  "user.self_delete":               "הלקוח מחק את החשבון בעצמו",
  "user.self_delete.done":          "החשבון נמחק",
  "user.self_delete.failed":        "המחיקה העצמית נכשלה",
  "event.rotate_link":              "החלפת קישור של אירוע",
  "event.transfer":                 "העברת אירוע לחשבון אחר",
  "guests.export":                  "רשימת האורחים לקובץ",
  // 20261222100100_event_history (195.7a).
  "event.restore_version":          "שחזור אירוע לגרסה קודמת",
  "event.undelete":                 "החזרת אירוע שנמחק",
  // 20261222100300_event_comanager (195.7c).
  "event.remove_manager":           "הסרת מנהל נוסף מאירוע",
  // 20261222100400_package_records (195.8)
  "records.set":                    "שינוי רשומות בחבילה לאירוע",
  // 20261230100100_paid_event_lock (13b–13c).
  "event.delete":                   "מחיקת אירוע (לאירועים שנמחקו)",
  // 20261230100600_round3 (195 round 3).
  "user.support_bot":               "העוזר האוטומטי ללקוח",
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
const STATUS_WORD = { open: "לא טופלה", in_progress: "בטיפול", done: "טופלה" };
const LINK_WORD = { rsvp: "אישור הגעה", invite: "אתר האירוע", gift: "מתנות", album: "אלבום", hostess: "עמדת הכניסה", collab: "טבלה שיתופית" };
const whenWords = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** One line saying what changed; "" when the action has nothing to show. */
export function auditChange(row) {
  const b = row?.before ?? {};
  const a = row?.after ?? {};
  switch (row?.action) {
    case "package.grant":
      return `נפתחה „${getPlanLabel(a.plan)}”${a.event_id ? " לאירוע" : " לכל החשבון"}${a.expires_at ? ", עם תאריך סיום" : ""}`;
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
    case "notice.set":
      return !b.active && a.active ? "ההודעה הופעלה" : b.active && !a.active ? "ההודעה כובתה" : "ההודעה עודכנה";
    case "user.ban":
      return `בקשה לחסום את ${b.email ?? "החשבון"}`;
    case "user.unban":
      return `בקשה לבטל את החסימה של ${b.email ?? "החשבון"}`;
    case "user.delete":
      return `בקשה למחוק את ${b.email ?? "החשבון"}, ${n(b.counts?.events ?? 0)} אירועים`;
    case "storage.cleanup_orphans":
      return `${n(b.objects ?? 0)} קבצים לניקוי`;
    case "feedback.status":
      return `${n(a.count ?? 0)} פניות סומנו „${STATUS_WORD[a.status] ?? "מצב אחר"}”`;
    case "user.confirm_email":
      return `בקשה לאשר את ${b.email ?? "המייל"}`;
    case "user.change_email":
      return `מ־${b.email ?? "—"} ל־${b.new_email ?? "—"}`;
    case "user.self_delete":
      return `${b.email ?? "החשבון"}, ${n(b.counts?.events ?? 0)} אירועים`;
    case "event.rotate_link":
      return `הוחלף הקישור „${LINK_WORD[a.key ?? b.key] ?? "קישור"}” — הישן הפסיק לעבוד`;
    case "event.transfer":
      return `מ־${b.email ?? "—"} ל־${a.email ?? "—"}`;
    case "guests.export":
      return `ירד קובץ עם ${n(a.guests)} שורות אורחים`;
    case "user.confirm_email.done":
    case "user.change_email.done":
      return "בוצע";
    case "user.self_delete.done":
      return `בוצע, ${n(a.files_removed ?? 0)} קבצים נמחקו`;
    case "user.confirm_email.failed":
    case "user.change_email.failed":
    case "user.self_delete.failed":
      return a.files_removed ? `לא הושלם, ${n(a.files_removed)} קבצים כבר נמחקו` : "לא הושלם";
    case "user.ban.done":
    case "user.unban.done":
      return "בוצע";
    // 195.7a — the version's time, in the owner's own clock (Israel).
    case "event.restore_version":
      return b.version_at ? `לגרסה מ־${whenWords(b.version_at)}` : "לגרסה קודמת";
    case "event.undelete":
      return "האירוע חזר לרשימת האירועים של הלקוח";
    case "event.delete":
      return b.paid ? "עבר לאירועים שנמחקו — היה לו חבילה פעילה" : "עבר לאירועים שנמחקו של הלקוח";
    // 195.7c — who was removed (an open invitation counts as cancelled).
    case "event.remove_manager": {
      const who = (b.managers ?? []).map((m) => m.email).filter(Boolean).join(", ");
      return who ? `הוסר/ה: ${who}` : (a.invites_cancelled ? "ההזמנה בוטלה" : "");
    }
    case "user.delete.done":
    case "storage.cleanup_orphans.done":
      return `בוצע, ${n(a.files_removed ?? 0)} קבצים נמחקו`;
    case "user.ban.failed":
    case "user.unban.failed":
    case "user.delete.failed":
    case "storage.cleanup_orphans.failed":
      // The error itself is technical English; it stays in the function's log.
      return a.files_removed ? `לא הושלם, ${n(a.files_removed)} קבצים כבר נמחקו` : "לא הושלם";
    case "template.save": {
      const name = a.name ?? b.name ?? "תבנית";
      if (!row.before) return `נוספה התבנית „${name}”`;
      if (b.is_active !== undefined && a.is_active !== undefined && b.is_active !== a.is_active) return `„${name}” ${a.is_active ? "הופעלה" : "הושבתה"}`;
      return `„${name}” עודכנה`;
    }
    case "template.delete":
      return `נמחקה התבנית „${b.name ?? "תבנית"}”`;
    case "user.support_bot":
      return a.enabled ? "העוזר האוטומטי נפתח ללקוח" : "העוזר האוטומטי נסגר ללקוח";
    case "records.set": {
      const was = (v) => (v === null || v === undefined ? "ברירת המחדל" : `${n(v)} רשומות`);
      return `רשומות לאירוע: מ־${was(b.records)} ל־${was(a.records)}`;
    }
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
    case "template": return "/admin/templates";
    case "notice": return "/admin/notice";
    case "storage": return "/admin/health";
    default: return null;
  }
}
