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

const lines = (ls) => ls.map(l => `${l.ok ? "✓" : "✕"} ${l.t}`);
const cell = (v) => v === true ? "✓" : v === false ? "✕" : String(v);

export function buildAdvisorFacts() {
  const steps = [];
  for (let n = GUESTS_MIN; n <= GUESTS_MAX; n += GUESTS_STEP) steps.push(n);
  return {
    brand: COMPANY.name,
    eventTypes: [...EVENT_TYPES],
    record: RECORD_EXPLAINED,
    purchase: PURCHASE,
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
  };
}
