import { isAccountWide } from "../../utils/entitlement.js";

/* Purchases in words (176, spec §4.6). */

/** Which event a purchase unlocks (WORKPLAN 122): the event, an admin comp on
 *  the whole account, or — a row whose event was deleted — nothing. A package
 *  given for ONE event is manual too; `scope` / `event_deleted_at`
 *  (20261230100500) keep it from reading as a comp once its event is gone. */
export function purchaseTarget(p) {
  if (p.event_id) return p.event_name || "אירוע שנמחק";
  if (p.event_deleted_at || (p.scope === "event" && p.is_manually_managed)) return "האירוע נמחק — החבילה לא פעילה";
  return isAccountWide(p) ? "כל החשבון (ידני)" : "— לא פותח אירוע";
}
