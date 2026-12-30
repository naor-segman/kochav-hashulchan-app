/* A paid event is not deleted by the customer (owner 29–30.12, decisions
 * 13b–13c). The words in one place — the dashboard's explanation and the
 * message after a refused delete say the same thing as the Terms, the refund
 * policy and the privacy policy (§8).
 *
 * The server refuses the delete itself (migration 20261230100100,
 * event_soft_delete_apply → 'paid_event_locked' with a Hebrew hint). */

export const PAID_LOCK_TITLE = "לאירוע הזה נרכשה חבילה, ולכן אי אפשר למחוק אותו";
export const PAID_LOCK_BODY = "אפשר לשנות בו הכל — שם, תאריך, אורחים והושבה.";
export const PAID_LOCK_CANCEL = "רוצים לבטל את העסקה? כתבו לנו, ונטפל בזה לפי מדיניות הביטול.";

/** The server's refusal of a customer delete of a paid event. */
export function isPaidDeleteRefusal(err) {
  return typeof err?.message === "string" && err.message.startsWith("paid_event_locked");
}

/** What to tell the host after a refused delete: the server's own words when
 *  it sent them, ours otherwise. */
export function paidDeleteRefusalText(err) {
  const hint = typeof err?.hint === "string" ? err.hint.trim() : "";
  return hint || `${PAID_LOCK_TITLE}. ${PAID_LOCK_CANCEL}`;
}
