/* 178 — when a logged-out host has done REAL work, worth offering to keep:
 * ten guests on the list, or anyone seated. See SaveNudge.jsx. */
export const NUDGE_MIN_GUESTS = 10;

export function shouldNudgeSave(ev) {
  if (!ev) return false;
  const guests = Array.isArray(ev.guests) ? ev.guests.length : 0;
  const seated = ev.seating && typeof ev.seating === "object" ? Object.keys(ev.seating).length : 0;
  return guests >= NUDGE_MIN_GUESTS || seated > 0;
}
