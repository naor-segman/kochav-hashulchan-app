/* Purchases in words (176, spec §4.6). */

/** Which event a purchase unlocks (WORKPLAN 122): the event, an admin comp on
 *  the whole account, or — a paid row whose event was deleted — nothing. */
export function purchaseTarget(p) {
  if (p.event_id) return p.event_name || "אירוע שנמחק";
  return p.is_manually_managed ? "כל החשבון (ידני)" : "— לא פותח אירוע";
}
