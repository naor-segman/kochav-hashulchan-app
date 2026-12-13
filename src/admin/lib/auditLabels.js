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
