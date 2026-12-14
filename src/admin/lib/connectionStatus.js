import { noticeStatus } from "./noticeForm.js";

/* "מה מחובר" in Settings (spec night2 §2.5, WORKPLAN 176).
 *
 * Until tonight the four rows were constants written into the build — the
 * domain row said "מחכה להגדרת DNS" even if the domain had been set up, and
 * nothing said whether the panel itself was protected by a second step. Three
 * of the rows now read what the panel CAN see:
 *
 *   - the panel's domain: location.hostname, as the browser loaded it;
 *   - the second sign-in step: admin_whoami's mfa_enrolled (the guard's copy);
 *   - the customer notice: admin_site_notice (a server without it → no row).
 *
 * Payments and customer emails stay as they were: the panel cannot see the
 * payment provider or the mail templates, so it does not pretend to.
 *
 * Pure: the screen passes the hostname, the session and the notice query in. */

export const PANEL_DOMAIN = "admin.plan.unica-events.co.il";

/** tone: "ok" (green), "warn" (amber), "info" (neutral). */
export function connectionRows({ hostname, mfaEnrolled, notice, now = Date.now() } = {}) {
  const rows = [
    { key: "db", name: "מסד הנתונים והחשבונות", state: "מחובר", tone: "ok", why: "הלקוחות, האירועים והפאנל הזה עובדים עליו." },
    { key: "payments", name: "תשלומים", state: "לא מחובר — דורש קוד (41)", tone: "warn", why: "כפתורי הקנייה באתר כבויים עד שספק הסליקה יחובר. היום חבילות ניתנות רק ידנית." },
    { key: "emails", name: "מיילים ללקוחות", state: "נשלחים מהשרת", tone: "ok", why: "אישור הרשמה ואיפוס סיסמה יוצאים אוטומטית. שינוי העיצוב והנוסח שלהם דורש קוד." },
  ];

  const host = String(hostname ?? "").toLowerCase();
  rows.push(host === PANEL_DOMAIN
    ? { key: "domain", name: "דומיין לפאנל", state: "פעיל", tone: "ok", why: "הפאנל נפתח בכתובת משלו:", host }
    : { key: "domain", name: "דומיין לפאנל", state: "פועל בכתובת הזמנית — הדומיין מחכה להגדרה", tone: "warn",
        why: `הכתובת שלו תהיה ${PANEL_DOMAIN} אחרי הגדרת הרשומה אצל ספק הדומיין. עכשיו הוא נפתח בכתובת:`, host: host || null });

  // null = the server did not say (an older admin_whoami): no row rather than a guess.
  if (mfaEnrolled === true) {
    rows.push({ key: "mfa", name: "כניסה בשני שלבים", state: "מופעלת", tone: "ok", why: "אחרי הסיסמה נדרש קוד מאפליקציה בטלפון." });
  } else if (mfaEnrolled === false) {
    rows.push({ key: "mfa", name: "כניסה בשני שלבים", state: "לא מופעלת", tone: "warn", why: "הכניסה לפאנל מוגנת בסיסמה בלבד. מפעילים בחלק \"כניסה בשני שלבים\" במסך הזה.", to: "#mfa" });
  }

  // notice: { data, error } from useAdminQuery("admin_site_notice").
  if (notice && notice.error?.kind !== "notMigrated") {
    if (notice.data) {
      const st = noticeStatus(notice.data, now).key;
      const NOTICE = {
        shown:     { state: "מוצגת עכשיו ללקוחות", tone: "info" },
        scheduled: { state: "מתוזמנת", tone: "info" },
        expired:   { state: "פג תוקף — לא מוצגת", tone: "ok" },
        off:       { state: "אין הודעה פעילה", tone: "ok" },
      }[st];
      rows.push({ key: "notice", name: "הודעה ללקוחות", ...NOTICE, why: "שורה בראש כל דף באתר ללקוחות. עורכים במסך \"הודעה ללקוחות\".", to: "/admin/notice" });
    } else if (notice.error) {
      rows.push({ key: "notice", name: "הודעה ללקוחות", state: "לא הצלחנו לבדוק", tone: "info", why: "נסו לרענן את המסך.", to: "/admin/notice" });
    }
  }
  return rows;
}
