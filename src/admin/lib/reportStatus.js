/* The three statuses of a report (WORKPLAN 195.7b, owner 22.12: "טופלה ·
   בטיפול · לא טופלה") and what happened to its two emails, in words. */
export const REPORT_STATUSES = ["open", "in_progress", "done"];
const LABELS = { open: "לא טופלה", in_progress: "בטיפול", done: "טופלה" };
export const reportStatusLabel = (st) => LABELS[st] ?? "לא ידוע";

/**
 * One line about the two emails (feedback.mail, written by report-problem), or
 * null when the report came in another way (signed out, before 22.12).
 */
export function mailLine(mail) {
  if (!mail || typeof mail !== "object") return null;
  if (mail.reason === "no_key") return "המיילים לא יצאו — שירות המיילים עוד לא מחובר (מפתח Resend). הפנייה נשמרה כאן.";
  const you = mail.support === "sent" ? "נשלח אליכם" : mail.support === "failed" ? "המייל אליכם נכשל" : "לא נשלח אליכם";
  const them = mail.customer === "sent" ? "הלקוח קיבל אישור במייל"
    : mail.customer === "failed" ? "האישור ללקוח נכשל"
      : mail.reason === "unconfirmed" ? "ללקוח לא נשלח אישור — המייל שלו לא מאושר"
        : mail.reason === "daily_limit" ? "ללקוח לא נשלח אישור — כבר קיבל שלושה היום"
          : "ללקוח לא נשלח אישור";
  return `מייל: ${you} · ${them}`;
}
