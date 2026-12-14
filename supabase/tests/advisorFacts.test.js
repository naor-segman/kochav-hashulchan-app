import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { renderAdvisorFacts } from "../../qa/advisorFactsRender.mjs";
import { ADVISOR_FACTS } from "../functions/_shared/advisorFacts.js";
import { priceFor as curvePrice, FREE_PACKAGE, PACKAGES } from "../../src/data/pricingCurve.js";
import { PLAN_LIMITS } from "../../src/admin/lib/planConfig.js";
import { COMPANY } from "../../src/data/company.js";
import { NOT_YET, markNotYet } from "../../src/data/advisorFacts.js";

/* 181 part 2 — the chat answers from a GENERATED copy of the pricing data
 * (the edge function cannot read src/). A copy kept by hand drifts (bug class
 * 6); here a drifted price would be quoted to a buyer. */
describe("the package-help chat's facts (181)", () => {
  it("are exactly what the generator writes from src/data today — run `node qa/genAdvisorFacts.mjs`", async () => {
    const file = readFileSync(new URL("../functions/_shared/advisorFacts.js", import.meta.url), "utf8");
    expect(file).toBe(await renderAdvisorFacts());
  });

  it("carry every price of the pricing page's curve, both packages, every step", () => {
    const { prices } = ADVISOR_FACTS;
    for (let n = prices.min; n <= prices.max; n += prices.step) {
      expect(prices.auto[n]).toBe(curvePrice("auto", n));
      expect(prices.calls[n]).toBe(curvePrice("calls", n));
    }
  });

  it("name the packages, the free seating ceiling and the brand from code", () => {
    expect(ADVISOR_FACTS.free.name).toBe(FREE_PACKAGE.name);
    expect(ADVISOR_FACTS.packages.map(p => p.name)).toEqual(PACKAGES.map(p => p.name));
    expect(ADVISOR_FACTS.free.seatsLimit).toBe(PLAN_LIMITS.free.maxSeatedSeats);
    expect(ADVISOR_FACTS.brand).toBe(COMPANY.name);
  });

  /* Review of night2/bot, 14.12: the facts said "✓ וואטסאפ אוטומטי" and
   * "✓ סבבי שיחות של נציג AI" with no sign that neither exists (183), and the
   * prompt's "state only what is in FACTS" made the chat affirm them. */
  it("mark every feature that is listed but not built (183) with ⏳ — never ✓", () => {
    const all = JSON.stringify(ADVISOR_FACTS);
    for (const t of NOT_YET.flatMap(n => n.texts)) {
      expect(all).toContain(JSON.stringify("⏳ " + t));
      expect(all).not.toContain(JSON.stringify("✓ " + t));
      expect(all).not.toContain(JSON.stringify(t));
    }
    expect(ADVISOR_FACTS.notYet).toEqual(NOT_YET.map(n => n.what));
    expect(ADVISOR_FACTS.marks).toMatch(/⏳/);
  });

  it("the call rounds and the automatic WhatsApp read as not built in every place the pricing page states them", () => {
    const [auto, calls] = ADVISOR_FACTS.packages;
    expect(auto.lines.filter(l => /וואטסאפ אוטומטי|תזכורת|מספר השולחן/.test(l)).every(l => l.startsWith("⏳"))).toBe(true);
    expect(calls.lines.filter(l => /שיחות/.test(l)).every(l => l.startsWith("⏳"))).toBe(true);
    const callsRow = ADVISOR_FACTS.compare.find(r => /שיחות/.test(r.t));
    expect(callsRow.t.startsWith("⏳")).toBe(true);
  });

  it("refuse to generate when a listed text is gone from the pricing data — the copy changed, look again", () => {
    expect(() => markNotYet({ lines: ["✓ משהו"] }, [{ what: "x", texts: ["טקסט שאיננו"] }])).toThrow(/טקסט שאיננו/);
    expect(markNotYet({ a: ["✓ x", "✕ x", "x", "y"] }, [{ what: "x", texts: ["x"] }])).toEqual({ a: ["⏳ x", "✕ x", "⏳ x", "y"] });
  });
});

/* Live test 14.12: the prompt quoted the auto package's tagline "הכל קורה לבד —
 * ההזמנות, התזכורות וההושבה" unmarked, and the bot told a visitor "רץ אוטומטי
 * שולח לבד הזמנות ותזכורות" — as if it worked today (183). */
describe("the auto package's tagline (181, live test 14.12)", () => {
  it("is marked ⏳ — the invitations and reminders in it are not built", () => {
    expect(ADVISOR_FACTS.packages[0].lead.startsWith("⏳ ")).toBe(true);
    expect(PACKAGES[0].lead).not.toMatch(/^⏳/); // the pricing page's copy is untouched
  });
});
