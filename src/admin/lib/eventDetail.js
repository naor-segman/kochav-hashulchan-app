/* Pure helpers of the event screen (176, spec §4.5) — here so the screen file
   exports only its component (Fast Refresh) and the tests can call them. */
import { getSideLabel } from "../../utils/eventHelpers.js";
import { formatCount } from "./adminFormat.js";

/** A guest's side in the event's own words (getSideLabels — "משפחת האם",
 *  "צד דנה", the host's own labels); an old free-text side is shown as is. */
export function sideWords(labels, side) {
  if (!side) return null;
  return side === "bride" || side === "groom" ? getSideLabel(labels ?? {}, side) : String(side);
}

/** The AI numbers of one event: the busiest kind against its cap (each kind
 *  has its own cap of ai_per_event_cap + the bonus — claim_ai_event_call). */
export function aiSummary(ai) {
  const kinds = ai?.by_kind ?? [];
  const used = kinds.reduce((m, k) => Math.max(m, Number(k.used) || 0), 0);
  const bonus = Number(ai?.bonus) || 0;
  const cap = (Number(ai?.cap) || 0) + bonus;
  return { used, bonus, cap, base: Number(ai?.cap) || 0, kinds };
}

/** A catalog value in words. */
export function flagWords(kind, v) {
  if (v === null || v === undefined) return "—";
  if (kind === "bool") return v === true ? "פתוח" : v === false ? "סגור" : String(v);
  return formatCount(v);
}
