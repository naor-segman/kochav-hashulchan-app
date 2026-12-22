import { GUESTS_MIN, GUESTS_STEP, priceFor, stepFor } from "../data/pricingCurve.js";

/**
 * How many records an event's package holds, and the 90% / 95% notices
 * (WORKPLAN 195.8, owner 22.12).
 *
 * 💬 "לא לפי מספר… לפי אחוז רשומות… התראה שהוא הגיע ל-90% מהרשומות והגיע
 *    ל-95%… שתי התראות… ואז הוא יקבל החלטה אם הוא רוצה לקנות… חבילה נוספת
 *    להגדלה"
 *
 * THE UNIT is the pricing unit since 8.12: a RECORD is a row of the guest list
 * (one phone), the declined left out — pricingCurve.js recordsIn(). Not people:
 * the seating cap (featureGates canSeatMore) counts people, the package is
 * bought in records.
 *
 * NOTHING HERE BLOCKS. The gates are frozen (WORKPLAN 42); this only decides
 * whether a calm notice is shown.
 */

/** The two thresholds, in percent — the owner's two notices. */
export const NOTICE_LEVELS = [90, 95];

/**
 * The free package's record count for the notices. The free card says
 * "רשימת אורחים בלי הגבלה" and nothing enforces a number, so this is not a
 * cap: it is the size of the smallest package on the stepper (GUESTS_MIN,
 * 100 records), so a free host hears at 90 and 95 records that the list is
 * reaching the size where buying starts. ❓ Owner question in the 195.8 report.
 */
export const FREE_RECORDS = GUESTS_MIN;

/**
 * Upgrade checkout is not built (payments are WORKPLAN 41: no provider keys,
 * purchase buttons disabled). The one switch the Grow/Morning flow flips; until
 * then the button says honestly that it opens soon.
 */
export const UPGRADE_CHECKOUT_LIVE = false;

const posInt = (v) => (Number.isInteger(v) && v > 0 ? v : null);

/**
 * The records this event's package holds.
 *   override  — the admin's number for this event (event_record_overrides)
 *   purchased — what the purchase was bought for (subscriptions.records)
 *   plan      — the event's package; free falls back to FREE_RECORDS
 * A paid package with no number recorded (an admin grant, say) → null: there
 * is nothing to measure against, so no notice — never a guessed one.
 */
export function recordAllowance({ plan, purchased, override } = {}) {
  return posInt(override) ?? posInt(purchased) ?? (plan === "free" || !plan ? FREE_RECORDS : null);
}

/**
 * Which notice the list has reached: 0, 90 or 95. Integer arithmetic, so
 * 270 of 300 is exactly 90% and 269 is not — no float rounding decides it.
 * Past 100% it stays 95: the owner asked for two notices, not a third.
 */
export function recordsLevel(used, allowance) {
  const a = posInt(allowance);
  const u = Number.isFinite(used) && used > 0 ? Math.floor(used) : 0;
  if (!a) return 0;
  let level = 0;
  for (const t of NOTICE_LEVELS) if (u * 100 >= a * t) level = t;
  return level;
}

/** The percent of the package used, rounded down (269 of 300 is 89, not 90). */
export function recordsPercent(used, allowance) {
  const a = posInt(allowance);
  if (!a) return 0;
  return Math.floor((Math.max(0, Number(used) || 0) * 100) / a);
}

/** The pricing curve's key for an event's package: free and pro upgrade to
    "auto" (רץ אוטומטי), enterprise stays on "calls". */
const CURVE_KEY = { free: "auto", pro: "auto", enterprise: "calls" };

/**
 * "משלמים רק את ההפרש" — the next step up and what it costs over what the
 * package already holds, from the one price table (pricingCurve.js). Target:
 * the first 50-record step above both the package and the list. Paid so far:
 * the price of the package's own step (rounded down to the stepper's grid,
 * for an admin number like 330); ₪0 on free. `null` when the next step is
 * above the stepper's top — a quote, as on the pricing page.
 */
export function upgradeQuote({ plan = "free", allowance, used = 0 } = {}) {
  const a = posInt(allowance);
  if (!a) return null;
  const key = CURVE_KEY[plan] ?? "auto";
  const to = stepFor(Math.max(a, Math.floor(Number(used) || 0)) + 1);
  if (to === null) return null;
  const own = Math.max(GUESTS_MIN, Math.floor(a / GUESTS_STEP) * GUESTS_STEP);
  const paid = plan === "free" || !CURVE_KEY[plan] ? 0 : priceFor(key, own);
  const full = priceFor(key, to);
  return { key, from: a, to, price: Math.max(0, full - paid), full, paid };
}

// ── "closed" — local to this device, by decision ──────────────────────────────
// Kept like the daily summary's ✕ (DailySummaryCard): a convenience in
// localStorage, never on the event. Nothing is lost if it is not kept (the
// notice shows again), and the event and its cloud mappers stay untouched
// (bug class 3 cannot bite a field that does not exist). Keyed by the event's
// own id AND the package size, so a bigger package starts its notices again.

const KEY = "unica_records_notice_v1";
const KEEP = 200;

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** What was closed for this event: { allowance, at } or null. */
export function readClosedNotice(eventId) {
  const v = eventId ? readAll()[eventId] : null;
  return v && typeof v === "object" && posInt(v.allowance) && NOTICE_LEVELS.includes(v.at) ? v : null;
}

/** Close the notice `level` for this event at this package size. */
export function closeNotice(eventId, allowance, level) {
  if (!eventId || !posInt(allowance) || !NOTICE_LEVELS.includes(level)) return;
  try {
    const all = readAll();
    delete all[eventId];
    const entries = Object.entries(all).slice(-(KEEP - 1));
    entries.push([eventId, { allowance, at: level }]);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* private mode: closed for this visit only */ }
}

/** The notice to show (90 / 95) or 0 — once per threshold per package size. */
export function noticeToShow(level, allowance, closed) {
  if (!level) return 0;
  if (closed && closed.allowance === allowance && closed.at >= level) return 0;
  return level;
}
