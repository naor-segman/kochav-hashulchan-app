/**
 * Which Unica card (WORKPLAN 175), if any, a host screen shows — and the
 * "לא עכשיו" memory. The words live in src/data/unica.js; this file decides.
 *
 * One screen, one moment at most: unicaMomentFor returns a single key or
 * null, so two Unica cards can never stand on one screen.
 */
import { daysUntil } from "./dateFormat.js";

const KEY = "kochav_unica_cards_v1";

/* The suppliers' window: a date is set and the event is more than a week out
   (the last week belongs to the weekBefore card), within a year (further out
   is too early to be closing anything). */
const PLANNING_MIN_DAYS = 8;
const PLANNING_MAX_DAYS = 365;
const WEEK = 7;

/** The host already works with Unica — every card stays away. */
export function hasUnicaVendor(ev) {
  return (Array.isArray(ev?.vendors) ? ev.vendors : [])
    .some(v => v && v.status !== "declined" && /unica|יוניקה/i.test(String(v.name || "")));
}

/**
 * The host has already closed photography — a supplier filed under "צילום"
 * (photographer) whose status is "סגור" (booked). Then "עוד לא סגרתם עמדת
 * צילום?" asks a question the host has already answered: the pushy
 * placement the owner ruled out ("לא להעמיס, שיבוא בטבעיות").
 */
export function hasBookedPhotography(ev) {
  return (Array.isArray(ev?.vendors) ? ev.vendors : [])
    .some(v => v && v.category === "photographer" && v.status === "booked");
}

/**
 * @param {"hub"|"quotes"} screen   the host screen asking
 * @param {object} ev               the event
 * @param {{ today?: Date, dismissed?: Record<string, unknown>, seenTour?: boolean, justCreated?: boolean }} ctx
 * @returns {"planning"|"vendors"|"weekBefore"|null}
 */
export function unicaMomentFor(screen, ev, { today = new Date(), dismissed = {}, seenTour = false, justCreated = false } = {}) {
  if (!ev || !ev.id) return null;
  // Never in the first-run flow: not on the visit the event was born, and not
  // before this browser has been walked through the screen once.
  if (justCreated || !seenTour) return null;
  if (hasUnicaVendor(ev)) return null;
  const pick = (m) => (dismissed && dismissed[m] ? null : m);

  if (screen === "quotes") return pick("vendors");

  if (screen === "hub") {
    const days = daysUntil(ev.date, today);
    if (days == null || days < 1) return null;           // no date, the day itself, or past
    if (days <= WEEK) return hasBookedPhotography(ev) ? null : pick("weekBefore");
    if (days < PLANNING_MIN_DAYS || days > PLANNING_MAX_DAYS) return null;
    // "כשמתחילים לסגור ספקים": the host has put at least one supplier or
    // quote in — not a card on a hub that has only just been set up.
    const started = (Array.isArray(ev.vendors) ? ev.vendors : []).length > 0;
    return started ? pick("planning") : null;
  }
  return null;
}

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** The moments dismissed for this event: { planning: "2026-12-14", … }. */
export function dismissedFor(eventId) {
  const all = readAll();
  const one = eventId ? all[eventId] : null;
  return one && typeof one === "object" && !Array.isArray(one) ? one : {};
}

/**
 * "לא עכשיו" — this moment, for this event, on this device. A per-viewer
 * convenience (like the tour's "seen"), so localStorage and not the event:
 * a card that comes back on another phone costs one tap, and a field on the
 * event would ride every cloud round-trip for nothing. The day is stored as
 * local parts (bug class 2), for whoever reads the store by hand.
 */
export function dismissMoment(eventId, moment, now = new Date()) {
  if (!eventId || !moment) return;
  const all = readAll();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  all[eventId] = { ...dismissedFor(eventId), [moment]: day };
  // Private mode can refuse the write; then the card is back next visit —
  // the lesser failure.
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* best effort */ }
}

export const UNICA_CARDS_KEY = KEY;
