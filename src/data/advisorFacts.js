/**
 * What the package-help chat is allowed to know — WORKPLAN 181 part 2.
 *
 * The chat in "צריכים עזרה בבחירת החבילה?" answers from THIS object and
 * nothing else: the package names, lines, prices and contents the pricing page
 * itself shows, read from pricingCurve.js / pricing.js / planConfig.js, never
 * typed again. The edge function cannot import from src/ (Supabase deploys
 * supabase/functions only), so `node qa/genAdvisorFacts.mjs` writes this object
 * into supabase/functions/_shared/advisorFacts.js, and
 * supabase/tests/advisorFacts.test.js fails the moment the two differ — a
 * duplicate kept by hand drifts (bug class 6), and here a drifted price would
 * be quoted to a buyer.
 *
 * Prices and tiers are FROZEN (owner) — this file reads them, it never sets them.
 */
import { COMPANY } from "./company.js";
import { EVENT_TYPES } from "./constants.js";
import {
  FREE_PACKAGE, PACKAGES, COMPARE, HUMAN_SERVICES, PRICING_RULES,
  GUESTS_MIN, GUESTS_MAX, GUESTS_STEP, priceFor,
} from "./pricingCurve.js";
import { PLANS, PRICING_FOOTNOTE } from "./pricing.js";
import { PLAN_LIMITS } from "../admin/lib/planConfig.js";

/** The sentence the help window shows under "מה זה רשומה?" (owner, 8.12). */
export const RECORD_EXPLAINED =
  "רשומה היא אורח או משפחה עם מספר טלפון אחד. משפחה של 4 עם טלפון אחד = רשומה אחת.";

/* Facts that live in no data file yet. Each one says where it is true today;
   change it here when that changes, then run the generator.
   • Purchase: EventPlanCard says "הרכישה תיפתח כאן בקרוב" — no provider is
     connected (WORKPLAN 41), the buttons are off. */
const PURCHASE = "הרכישה באתר עוד לא פתוחה. מתחילים חינם, ולשאלה על רכישה או תשלום כותבים לנו בוואטסאפ.";

/* What the pricing page lists and is NOT built yet — WORKPLAN 183 (items 1–5
   and 7 of the 14.12 list). The owner allows the website to list them before
   launch (10.12: "צריך לזכור שהם לא בנויים"); a one-to-one sales answer is a
   stronger promise, so the chat must say "coming", never "available".
   `texts` are the EXACT strings the pricing data uses for the feature — each
   one is marked ⏳ in the facts below, and buildAdvisorFacts() throws when one
   is no longer found (copy changed → look again, do not let it slip by).
   When a feature is built: delete its entry here, run the generator, and tick
   the row in 183. */
export const NOT_YET = [
  {
    what: "שליחה אוטומטית בוואטסאפ — ההזמנה, וסבב שני למי שלא ענה",
    texts: [
      "וואטסאפ אוטומטי: הזמנה, וסבב שני למי שלא ענה",
      "יוצא לבד: הזמנה, סבב שני, תזכורת ותודה",
      "ההזמנה נשלחת אוטומטית, וסבב שני רק למי שלא ענה",
      // The auto package's tagline (live test 14.12: quoted unmarked, the
      // chat said "רץ אוטומטי שולח לבד הזמנות ותזכורות").
      "הכל קורה לבד — ההזמנות, התזכורות וההושבה",
    ],
  },
  {
    what: "תשובה של האורחים בכפתורים בתוך הוואטסאפ",
    texts: ["האורחים עונים בכפתורים, בתוך הוואטסאפ — בלי קישור ובלי הרשמה"],
  },
  {
    what: "תזכורת לפני האירוע ותודה אחריו שיוצאות לבד",
    texts: ["תזכורת לפני האירוע ותודה אחריו"],
  },
  {
    what: "מספר השולחן שנשלח לבד לכל אורח ביום האירוע",
    texts: ["מספר השולחן נשלח לכל אורח ביום האירוע"],
  },
  {
    what: "סבבי שיחות טלפון למי שלא ענה בוואטסאפ",
    texts: [
      "סבבי שיחות של נציג AI למי שלא ענה",
      "סבבי שיחות טלפון למי שלא ענה",
      "נציג AI מתקשר לכל מי שלא ענה בוואטסאפ",
      "כל תשובה נכנסת לרשימה שלכם לבד",
      "אתם לא מתקשרים לאף אחד",
      "ומי שלא ענה בוואטסאפ — מקבל טלפון מאיתנו",
    ],
  },
  {
    what: "שדרוג חבילה בתשלום ההפרש (אין עדיין רכישה באתר)",
    texts: ["משדרגים בכל רגע — ומשלמים רק את ההפרש"],
  },
];

/** The legend the chat reads the marks by. */
export const MARKS = "✓ קיים היום · ✕ לא כלול בחבילה · ⏳ כלול בחבילה אבל עוד בבנייה — לא זמין היום";

const lines = (ls) => ls.map(l => `${l.ok ? "✓" : "✕"} ${l.t}`);
const cell = (v) => v === true ? "✓" : v === false ? "✕" : String(v);

/**
 * Marks every string of `facts` that states a NOT_YET feature with ⏳ — a
 * "✓ x" line becomes "⏳ x", any other string "⏳ x". Returns a new object.
 * Throws when a listed text is found nowhere: the copy changed under the list.
 */
export function markNotYet(facts, notYet = NOT_YET) {
  const want = new Set(notYet.flatMap(n => n.texts));
  const seen = new Set();
  const walk = (v) => {
    if (typeof v === "string") {
      const bare = v.startsWith("✓ ") ? v.slice(2) : v;
      if (!want.has(bare)) return v;
      seen.add(bare);
      return "⏳ " + bare;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const out = walk(facts);
  const missing = [...want].filter(t => !seen.has(t));
  if (missing.length) {
    throw new Error(`advisorFacts NOT_YET: not found in the pricing data any more — ${missing.join(" | ")}`);
  }
  return out;
}

export function buildAdvisorFacts() {
  const steps = [];
  for (let n = GUESTS_MIN; n <= GUESTS_MAX; n += GUESTS_STEP) steps.push(n);
  const notYet = NOT_YET.map(n => n.what);
  const facts = markNotYet({
    free: {
      key: "free",
      name: FREE_PACKAGE.name,
      price: FREE_PACKAGE.price,
      lead: FREE_PACKAGE.lead,
      seatsLimit: PLAN_LIMITS.free.maxSeatedSeats,
      lines: lines(FREE_PACKAGE.lines),
    },
    packages: PACKAGES.map(p => ({ key: p.key, name: p.name, lead: p.lead, lines: lines(p.lines) })),
    compare: COMPARE.map(r => ({ t: r.t, free: cell(r.free), auto: cell(r.auto), calls: cell(r.calls) })),
    contents: PLANS.map(p => ({
      key: p.key, name: p.name, price: p.price, per: p.per,
      inherits: p.inherits ?? null,
      groups: p.groups.map(g => ({ title: g.title, items: [...g.items] })),
    })),
    prices: {
      unit: "רשומות",
      min: GUESTS_MIN, max: GUESTS_MAX, step: GUESTS_STEP,
      auto: Object.fromEntries(steps.map(n => [n, priceFor("auto", n)])),
      calls: Object.fromEntries(steps.map(n => [n, priceFor("calls", n)])),
    },
    human: HUMAN_SERVICES.map(h => ({ title: h.title, body: h.body })),
    rules: [...PRICING_RULES],
    footnote: PRICING_FOOTNOTE,
  });
  return {
    brand: COMPANY.name,
    eventTypes: [...EVENT_TYPES],
    record: RECORD_EXPLAINED,
    purchase: PURCHASE,
    marks: MARKS,
    notYet,
    ...facts,
  };
}
