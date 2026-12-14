import { AdminRpcError, rpcErrorMessage } from "./adminRpc.js";

/* The words around block / unblock / delete a customer (WORKPLAN 176, spec
   night2 §2.1). One place, so the customer screen, its tests and the guide
   say the same thing. */

export const BAN_COPY = "הלקוח לא יוכל להתחבר. דפי האורחים של האירועים שלו ממשיכים לעבוד. החסימה נכנסת לתוקף מלא תוך שעה לכל היותר.";
export const UNBAN_COPY = "הלקוח יוכל להתחבר שוב מיד, עם הסיסמה הקיימת שלו.";
export const ADMIN_TARGET_COPY = "לא ניתן לחסום או למחוק מנהל — קודם מורידים אותו מניהול במסך מנהלים.";
export const SELF_TARGET_COPY = "לא ניתן לחסום או למחוק את החשבון שלכם.";
export const FAILED_COPY = "הפעולה לא הושלמה — מה שנרשם מופיע ביומן הפעולות.";
/* The function refuses a malformed, oversized or wrong-method request BEFORE
   admin_user_action_begin writes the audit row — so pointing at the log sent
   the owner to look for a row that does not exist (review 14.12). */
export const NOT_SENT_COPY = "הבקשה לא התקבלה ולא נעשה כלום. אם כתבתם הערה ארוכה — קצרו אותה ונסו שוב.";
const BEFORE_AUDIT = new Set(["bad_request", "too_large", "method"]);
export const MFA_COPY = "הפעולה דורשת כניסה בשני שלבים — מעבירים אתכם להקלדת הקוד מאפליקציית האימות.";

/** The confirm text for deleting an account: three lines, then the typed email. */
export function deleteMessage(user) {
  const n = user?.events?.length ?? 0;
  const what = n === 0
    ? "יימחקו: החשבון (אין לו אירועים)."
    : `יימחקו: החשבון, ${n === 1 ? "אירוע אחד" : `${n.toLocaleString("he-IL")} אירועים`}, כל רשימות האורחים, האישורים, המתנות והקבצים שלהם.`;
  return [
    `למחוק את החשבון ${user?.email ?? ""}?`,
    what,
    "רכישות נשמרות בלי פרטים מזהים (הנהלת חשבונות).",
    "לא ניתן לבטל.",
  ].join("\n");
}

/**
 * The sentence for a failed block / unblock / delete, by kind:
 *   notDeployed  the §0.2 sentence ("…אחרי הפעלת הפונקציה בשרת")
 *   mfa          the second-factor line
 *   invalid      the server's own Hebrew, as it said it
 *   other        "הפעולה לא הושלמה — מה שנרשם מופיע ביומן הפעולות."
 *                (a refusal before the audit row — 400 / 405 / 413 — says
 *                nothing was done instead)
 *   the rest     the panel's sentence for that kind
 */
export function userActionError(e) {
  const kind = e instanceof AdminRpcError ? e.kind : "other";
  if (kind === "mfa") return MFA_COPY;
  if (kind === "invalid") return e.message || rpcErrorMessage(e);
  if (kind === "other") return BEFORE_AUDIT.has(e?.code) ? NOT_SENT_COPY : FAILED_COPY;
  return rpcErrorMessage(e);
}

/** Why this customer cannot be blocked or deleted from here, or null. */
export function targetRefusal(user, selfId) {
  if (!user) return null;
  if (selfId && user.id === selfId) return SELF_TARGET_COPY;
  if (user.role === "admin") return ADMIN_TARGET_COPY;
  return null;
}
