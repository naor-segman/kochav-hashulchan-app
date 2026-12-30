/**
 * Price by the number of invited people — WORKPLAN 136/139, owner 5.10.
 *
 * The model, as the owner approved it after seeing DIGINET's packages page:
 *   • free, to try — everything self-serve;
 *   • TWO self-serve packages, bought online without talking to anyone,
 *     priced by how many people are invited (a stepper, 100–1,000 in steps of
 *     50). The ONLY difference between them is the human call rounds;
 *   • anything that needs a person AT the event is by quote.
 *
 * ── 8.12: the unit is RECORDS now (owner, in the walkthrough) ───────────────
 * "צריך לשנות את התמחור שלנו לפי רשומות כמו אצלם… אחרת אף אחד לא יקח אותנו.
 * אנחנו חייבים לשבור את המחיר שלהם". A record is a row of the guest list —
 * one phone: a family of four on one phone is ONE record (DIGINET's own
 * definition, and our data model already). Priced per people, a 500-phone
 * wedding (~830 people, our unmeasured estimate) cost ₪739 / ₪1,309 against
 * DIGINET's ₪519 / ₪1,049. The approved curve is ~10% under theirs at every
 * point, 100–1,000 records; above 1,000 is a quote. The paragraph below is
 * the reasoning of the per-PEOPLE model it replaced, kept as history.
 *
 * (Before 8.12) The unit is PEOPLE, not guest-list rows. A row is one phone and our message
 * cost is per row (Meta bills per template message), but a 500-person wedding
 * is roughly 300 rows and pricing by rows would cut the revenue of the event
 * our pricing is built around. People is also the number every couple already
 * knows — no "what counts as a row?" link.
 *
 * DRAFT NUMBERS. Package B's step over A has to cover the human call rounds,
 * whose cost the owner is still working out (WORKPLAN 125). A was set against
 * the Meta rates on record (WORKPLAN, $0.0353 marketing / $0.0053 utility): all
 * messages for one row come to about ₪0.22–0.31, so the margin is safe at
 * every point on the curve.
 */

import { PLAN_LIMITS } from "../admin/lib/planConfig.js";

export const GUESTS_MIN  = 100;
export const GUESTS_MAX  = 1000;
export const GUESTS_STEP = 50;
export const GUEST_PRESETS = [150, 300, 500, 800];

/* Anchor points every 100 people. Between them the price is interpolated and
   then pulled to the nearest number ending in 9. */
const ANCHORS = {
  // Per RECORD (8.12, approved by the owner). DIGINET at the same points:
  //   auto  (their "דיגיטלי בוואטסאפ"): 119 239 339 429 519 599 659 719 (to 800)
  //   calls (their "ראש שקט"):          249 479 689 879 1049 1199 1399 1599
  auto:  { 100: 109, 200: 219, 300: 299, 400: 389, 500: 469, 600: 539, 700: 599, 800: 649, 900: 699, 1000: 749 },
  // 10.12 (owner): "תעלה ל-1529, ותסדר את שאר המחירים בהתאם" — the whole
  // curve × 1529/1429 (≈ +7%), each point back to a 9, so its shape is kept.
  // Now 3.3–4.4% under DIGINET instead of ~10%: the calls are the costly part
  // (the cost calculator, WORKPLAN 144). Was 219 429 619 789 939 1079 1259 1429 1599 1769.
  calls: { 100: 239, 200: 459, 300: 659, 400: 849, 500: 1009, 600: 1159, 700: 1349, 800: 1529, 900: 1709, 1000: 1889 },
};

/** Clamp any typed number onto the stepper's grid. */
export function snapGuests(n) {
  const v = Math.round(Number(n) / GUESTS_STEP) * GUESTS_STEP;
  if (!Number.isFinite(v)) return GUESTS_MIN;
  return Math.min(GUESTS_MAX, Math.max(GUESTS_MIN, v));
}

/** How many PEOPLE a guest list prices at — the same count the seating gate
    uses (featureGates canSeatMore): a row is `count` people, a bare row is one,
    an empty row is nobody, and people who declined are not coming. The event
    card counted the declined too, so a list of 90 coming and 40 declined was
    priced at 150 while the gate said it was inside the free 100. */
export function peopleIn(guests) {
  return (Array.isArray(guests) ? guests : [])
    .filter(Boolean)
    .filter(g => g.rsvp !== "declined")
    .reduce((n, g) => n + Math.max(1, Number(g.count) || 1), 0);
}

/** How many RECORDS a guest list prices at (8.12): one per row of the list —
    a row is one phone, whatever its `count`. EVERY row, the declined
    included (owner, 30.12 — 195 decision 27b: "לא מגיע נספר תמיד… זו עדיין
    רשומה שהם רשמו והמערכת עבדה בשבילם"). Until 30.12 the declined were left
    out, as peopleIn() still leaves them out of the SEATS. The server counts
    the same way (event_records_used, 20261230100400_records_block); rows sent
    a message and then deleted are added on top by packageRecords.js
    recordsCount. */
export function recordsIn(guests) {
  return (Array.isArray(guests) ? guests : []).filter(Boolean).length;
}

/** The step that covers `people` invited — rounded UP, never to the nearest:
    an event of 320 is the 350 step, or the price would cover fewer people than
    are coming. `null` above the stepper's top, where the price is a quote. */
export function stepFor(people) {
  const n = Math.max(0, Number(people) || 0);
  if (n > GUESTS_MAX) return null;
  return Math.max(GUESTS_MIN, Math.ceil(n / GUESTS_STEP) * GUESTS_STEP);
}

const endIn9 = (v) => Math.max(9, Math.round((v + 1) / 10) * 10 - 1);

/** The price of package `key` ("auto" | "calls") for `guests` people. */
export function priceFor(key, guests) {
  const a = ANCHORS[key];
  if (!a) return null;
  const g = snapGuests(guests);
  const lo = Math.floor(g / 100) * 100;
  const hi = Math.min(GUESTS_MAX, lo + 100);
  if (a[g] != null) return a[g];
  const t = (g - lo) / (hi - lo);
  return endIn9(a[lo] + (a[hi] - a[lo]) * t);
}

export const formatShekel = (n) => "₪" + Number(n).toLocaleString("en-US");

/** The lowest price of any paid package — the "from" line on the home page. */
export const PAID_FROM = Math.min(ANCHORS.auto[GUESTS_MIN], ANCHORS.calls[GUESTS_MIN]);

export const FREE_PACKAGE = {
  key: "free",
  name: "חינם באהבה",   // owner, 8.12 — was "הרשימה בידיים"
  price: "₪0",
  lead: "מתחילים בלי כרטיס אשראי ובלי התחייבות",
  lines: [
    { ok: true,  t: "הזמנה דיגיטלית ואתר לאירוע" },
    { ok: true,  t: "אישורי הגעה בקישור — האורחים לא נרשמים" },
    { ok: true,  t: "שליחה מהוואטסאפ שלכם, בלי הגבלה" },
    // 30.12 (195 decision 27c): the free package holds 100 records, and at
    // 100 adding stops (src/utils/packageRecords.js FREE_RECORDS, the same
    // GUESTS_MIN). It said "בלי הגבלה" while that was only a notice.
    { ok: true,  t: `רשימת אורחים — עד ${GUESTS_MIN} רשומות` },
    // From the gate itself, so the card and the limit cannot disagree.
    { ok: true,  t: `הושבה אוטומטית עד ${PLAN_LIMITS.free.maxSeatedSeats} מוזמנים` },
    { ok: false, t: "שליחה אוטומטית בוואטסאפ" },
    { ok: false, t: "אילוצי ישיבה ומפת האולם" },
  ],
  cta: "מתחילים חינם",
};

export const PACKAGES = [
  {
    key: "auto",
    name: "רץ אוטומטי",   // owner, 8.12 — was "בלי הפתעות"
    lead: "הכל קורה לבד — ההזמנות, התזכורות וההושבה",
    lines: [
      { ok: true,  t: "וואטסאפ אוטומטי: הזמנה, וסבב שני למי שלא ענה" },
      { ok: true,  t: "תזכורת לפני האירוע ותודה אחריו" },
      { ok: true,  t: "מספר השולחן נשלח לכל אורח ביום האירוע" },
      { ok: true,  t: "הושבה אוטומטית בלי תקרה" },
      { ok: true,  t: "מי יושב יחד ומי בשום אופן לא — אילוצים ונעילות" },
      { ok: true,  t: "מפת האולם, עמדת כניסה וכרטיסי שם להדפסה" },
      { ok: false, t: "סבבי שיחות טלפון" },
    ],
  },
  {
    key: "calls",
    name: "הכל עלינו — כולל שיחות",   // owner, 8.12 — was "עד התשובה האחרונה"
    lead: "ומי שלא ענה בוואטסאפ — מקבל טלפון מאיתנו",
    highlight: true,
    lines: [
      { ok: true,  t: "כל מה שב״רץ אוטומטי״" },
      // 10.12: an AI agent, not a person (owner). Not built yet (163).
      { ok: true,  t: "סבבי שיחות של נציג AI למי שלא ענה" },
      { ok: true,  t: "כל תשובה נכנסת לרשימה שלכם לבד" },
      { ok: true,  t: "אתם לא מתקשרים לאף אחד" },
    ],
  },
];

/* The three cards side by side (143, owner 8.12: "הדברים העיקריים צריכים
   להופיע בכל חבילה… לא חפירה של מליון שורות, אבל לראות שלא מפספסים דברים
   מאד חשובים ומהותיים שמבדילים בין החבילות"). ONE list of rows, the same on
   every card, so what differs is visible by the ✓ and ✕ in the same place —
   the DIGINET layout he pointed to. `true` = included, `false` = not, a
   string = included, with that qualifier. Every row restates a line already
   in FREE_PACKAGE / PACKAGES above; the full contents are in the "מה בדיוק
   כלול" window (pricing.js PLANS). */
export const COMPARE = [
  { t: "הזמנה דיגיטלית ואתר לאירוע",                free: true,  auto: true, calls: true },
  { t: "רשימת אורחים ואישורי הגעה", free: `עד ${GUESTS_MIN} רשומות`, auto: "לפי מספר הרשומות שבחרתם", calls: "לפי מספר הרשומות שבחרתם" },
  { t: "הושבה אוטומטית", free: `עד ${PLAN_LIMITS.free.maxSeatedSeats} מוזמנים`, auto: "בלי תקרה", calls: "בלי תקרה" },
  { t: "וואטסאפ", free: "שולחים בעצמכם מהוואטסאפ שלכם", auto: "יוצא לבד: הזמנה, סבב שני, תזכורת ותודה", calls: "יוצא לבד: הזמנה, סבב שני, תזכורת ותודה" },
  { t: "מספר השולחן נשלח לכל אורח ביום האירוע",     free: false, auto: true, calls: true },
  { t: "מי יושב יחד ומי בשום אופן לא — אילוצים",    free: false, auto: true, calls: true },
  { t: "מפת האולם, עמדת כניסה וכרטיסי שם",          free: false, auto: true, calls: true },
  { t: "סבבי שיחות טלפון למי שלא ענה",             free: false, auto: false, calls: true },
];

/* Things that need people at the event — never a fixed price, because the
   cost is a person's evening, travel and the venue, and one person cannot be
   at two weddings on the same night. */
export const HUMAN_SERVICES = [
  { mark: "checkin", title: "מנהל הושבה בכניסה",   body: "מקבל את האורחים, מכוון לשולחן ומטפל בשינויים של הרגע האחרון." },
  { mark: "hostess", title: "עמדת קבלת פנים",      body: "דיילות בכניסה, כרטיסי שם מודפסים לפי סידור ההושבה." },
  { mark: "tasks",   title: "ניהול האירוע",        body: "מישהו שלנו מחזיק את כל הערב — מהספקים ועד הסוף." },
];

export const PRICING_RULES = [
  "תשלום אחד לאירוע",
  "בלי מנוי",
  "משדרגים בכל רגע — ומשלמים רק את ההפרש",
];
