import { GUESTS_MAX, GUESTS_MIN, GUESTS_STEP, priceFor, stepFor, recordsIn } from "../data/pricingCurve.js";

/**
 * How many records an event's package holds, and the 90% / 95% notices
 * (WORKPLAN 195.8, owner 22.12).
 *
 * 💬 "לא לפי מספר… לפי אחוז רשומות… התראה שהוא הגיע ל-90% מהרשומות והגיע
 *    ל-95%… שתי התראות… ואז הוא יקבל החלטה אם הוא רוצה לקנות… חבילה נוספת
 *    להגדלה"
 *
 * THE UNIT is the pricing unit since 8.12: a RECORD is a row of the guest list
 * (one phone) — pricingCurve.js recordsIn(). Not people: the seating cap
 * (featureGates canSeatMore) counts people, the package is bought in records.
 *
 * ── 30.12: the count and the block (owner — 195 decisions 27 / 27b) ─────────
 * EVERY row counts, the declined included, and a row the system sent a
 * message to keeps counting after it is deleted (recordsCount). At 100% of
 * the allowance a NEW record cannot be added — on every package, the free
 * one included — by any way in (typing, paste, Excel, contacts, the family
 * table, an RSVP added to the list, a walk-in at the door). Editing, seating
 * and the answers of guests already on the list are never blocked. The
 * server refuses the same thing (20261230100400_records_block): this file is
 * what the screens ask first, so a host is told before a save is refused.
 * Every OTHER gate stays off (PLAN_GATES_ENFORCED, WORKPLAN 42).
 *
 * EXCEPT ON THE EVENT DAY (round 3, owner 30.12 — eventDayOpen below): from
 * 00:00 of the event's date until 06:00 the next morning nothing blocks a new
 * record, on either side. The rows still count.
 */

/** The words of the block — one place, the screens and the toasts. */
export const RECORDS_FULL_TEXT = "הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה";
export const RECORDS_OVER_TEXT = "עברתם את מספר הרשומות בחבילה";
export const RECORDS_RULE_TEXT = "כל רשומה ברשימה נספרת, גם מי שלא מגיע";

/** Said on the event day, when the list is at or past the package (round 3). */
export const RECORDS_EVENT_DAY_TEXT = "היום יום האירוע — אפשר להוסיף אורחים שהגיעו גם מעבר לחבילה. הם נספרים ברשומות";

// ── The event day (owner, 30.12 — WORKPLAN 195 round 3) ──────────────────────
// 💬 Q-walkin: "on the EVENT DAY the host may add guests past the 100% records
// cap (door). Other days: block stays."
// From 00:00 of the event's date in Israel until 06:00 of the next day — an
// event runs past midnight, and the door is still open at 01:00. The server
// holds the same window in event_day_open() (20261230100600_round3), pinned by
// src/utils/round3Sql.test.js. The rows added that day count as records like
// any other.

/** The hour (Israel) the event day ends, on the day after the date. */
export const EVENT_DAY_UNTIL_HOUR = 6;

const IL_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
});
const DAY_MS = 86_400_000;

/**
 * Is it the event day of `iso` ("YYYY-MM-DD") now? Calendar arithmetic on
 * Israel's wall clock: today's date there, and — before 06:00 — yesterday's.
 * Both ends are UTC midnights, where a day is exactly 24 hours, so a clock
 * change in Israel moves nothing (bug class 2). `new Date("YYYY-MM-DD")` is not
 * used: it parses as UTC and lands on the previous day here.
 */
export function eventDayOpen(iso, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? "").trim());
  if (!m) return false;
  const target = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const t = new Date(target);
  // "2026-02-30" is not a date (the server's safe_iso_date says NULL) — never open.
  if (t.getUTCFullYear() !== Number(m[1]) || t.getUTCMonth() !== Number(m[2]) - 1 || t.getUTCDate() !== Number(m[3])) return false;
  let p;
  try {
    p = Object.fromEntries(IL_PARTS.formatToParts(now).map((x) => [x.type, x.value]));
  } catch {
    return false;   // an invalid `now`
  }
  const today = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  const hour = Number(p.hour) % 24;   // some engines print midnight as "24"
  return target === today || (hour < EVENT_DAY_UNTIL_HOUR && target === today - DAY_MS);
}

/** The two thresholds, in percent — the owner's two notices. */
export const NOTICE_LEVELS = [90, 95];

/**
 * The free package's records: 100 (owner, 29.12 — decision 24), the size of
 * the smallest package on the stepper. Since 30.12 it is a real limit (27).
 * The server holds the same number in free_package_records()
 * (20261230100400_records_block) — src/utils/recordsBlockSql.test.js pins
 * the two together.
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

/** The level of a full package — adding is blocked (27). */
export const FULL_LEVEL = 100;

/**
 * The records an event's list holds (27b): every row of the list, plus the
 * rows the system sent a message to that are no longer on it (`usedIds`,
 * event_records().used_ids). A row deleted before any message is gone.
 */
export function recordsCount(guests, usedIds = []) {
  const live = recordsIn(guests);
  if (!Array.isArray(usedIds) || usedIds.length === 0) return live;
  const ids = new Set((Array.isArray(guests) ? guests : []).filter(Boolean).map((g) => String(g.id)));
  let gone = 0;
  for (const id of new Set(usedIds)) if (!ids.has(String(id))) gone++;
  return live + gone;
}

/** How many NEW records fit: Infinity with no allowance (nothing to measure
    against), never below 0 (an event over its number after a change). */
export function recordsRoom(used, allowance) {
  const a = posInt(allowance);
  if (!a) return Infinity;
  return Math.max(0, a - Math.max(0, Math.floor(Number(used) || 0)));
}

/** What an import may add: the first `room` rows, and how many were left out. */
export function takeWithinRoom(rows, room) {
  const all = Array.isArray(rows) ? rows : [];
  if (!(room < all.length)) return { take: all, left: 0 };
  const n = Math.max(0, Math.floor(room));
  return { take: all.slice(0, n), left: all.length - n };
}

/**
 * Which notice the list has reached: 0, 90, 95 or 100 (full — adding is
 * blocked, 27). Integer arithmetic, so 270 of 300 is exactly 90% and 269 is
 * not — no float rounding decides it. Past 100% it stays 100; the notice
 * tells "reached" from "passed" by the numbers themselves.
 */
export function recordsLevel(used, allowance) {
  const a = posInt(allowance);
  const u = Number.isFinite(used) && used > 0 ? Math.floor(used) : 0;
  if (!a) return 0;
  if (u >= a) return FULL_LEVEL;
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

/* What the package has cost so far, in shekels: the amount the purchase
   recorded (agorot, subscriptions.amount_paid — decision 28) when there is
   one, else the price of the package's own step on today's curve (rounded
   down to the stepper's grid, for an admin number like 330); ₪0 on free. */
function paidSoFar({ plan, allowance, paidAgorot, key }) {
  if (Number.isInteger(paidAgorot) && paidAgorot >= 0) return paidAgorot / 100;
  if (plan === "free" || !CURVE_KEY[plan]) return 0;
  const own = Math.max(GUESTS_MIN, Math.floor(allowance / GUESTS_STEP) * GUESTS_STEP);
  return priceFor(key, own);
}

/**
 * "משלמים רק את ההפרש" — the next step up and what it costs over what the
 * package already cost (paidSoFar), from the one price table (pricingCurve.js).
 * Target: the first 50-record step above both the package and the list.
 * `null` when the next step is above the stepper's top — a quote, as on the
 * pricing page.
 *
 * `fullPrice`: nothing was paid (the free package — owner, 30.12, round 3):
 * the price IS the target package's full price, and the wording must not
 * call it a difference ("₪169 הפרש" from free was wrong).
 */
export function upgradeQuote({ plan = "free", allowance, used = 0, paidAgorot = null } = {}) {
  const a = posInt(allowance);
  if (!a) return null;
  const key = CURVE_KEY[plan] ?? "auto";
  const to = stepFor(Math.max(a, Math.floor(Number(used) || 0)) + 1);
  if (to === null) return null;
  const paid = paidSoFar({ plan, allowance: a, paidAgorot, key });
  const full = priceFor(key, to);
  return { key, from: a, to, price: Math.max(0, Math.round(full - paid)), full, paid, fullPrice: paid === 0 };
}

/**
 * The upgrade chooser (owner, 29.12 — decision 25: "הלקוח בוחר מדרגה (3–4
 * אפשרויות, למשל 350/400/500) עם מחיר ההפרש לכל אחת"). Up to four steps:
 * the next two 50-record steps, then the next two whole hundreds — from 300:
 * 350, 400, 500, 600; from free 100: 150, 200, 300, 400. Each with the
 * difference over what was paid. Nothing above the stepper's top (1,000):
 * past it the chooser offers a quote. [] when there is nothing to measure.
 */
export function upgradeOptions({ plan = "free", allowance, used = 0, paidAgorot = null } = {}) {
  const first = upgradeQuote({ plan, allowance, used, paidAgorot });
  if (!first) return [];
  const s1 = first.to;
  const s2 = s1 + GUESTS_STEP;
  const s3 = Math.ceil((s2 + GUESTS_STEP) / 100) * 100;
  const s4 = s3 + 100;
  const steps = [...new Set([s1, s2, s3, s4])].filter((n) => n <= GUESTS_MAX);
  return steps.map((to) => {
    const full = priceFor(first.key, to);
    return { key: first.key, from: first.from, to, full, paid: first.paid, price: Math.max(0, Math.round(full - first.paid)), fullPrice: first.fullPrice };
  });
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

const CLOSABLE = [...NOTICE_LEVELS, FULL_LEVEL];

/** What was closed for this event: { allowance, at } or null. */
export function readClosedNotice(eventId) {
  const v = eventId ? readAll()[eventId] : null;
  return v && typeof v === "object" && posInt(v.allowance) && CLOSABLE.includes(v.at) ? v : null;
}

/** Close the notice `level` (90 / 95 / 100) for this event at this package
    size — on this device only (decision 26). */
export function closeNotice(eventId, allowance, level) {
  if (!eventId || !posInt(allowance) || !CLOSABLE.includes(level)) return;
  try {
    const all = readAll();
    delete all[eventId];
    const entries = Object.entries(all).slice(-(KEEP - 1));
    entries.push([eventId, { allowance, at: level }]);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* private mode: closed for this visit only */ }
}

/** The notice to show (90 / 95 / 100) or 0 — once per threshold per package size. */
export function noticeToShow(level, allowance, closed) {
  if (!level) return 0;
  if (closed && closed.allowance === allowance && closed.at >= level) return 0;
  return level;
}
