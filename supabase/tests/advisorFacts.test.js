import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { renderAdvisorFacts } from "../../qa/advisorFactsRender.mjs";
import { ADVISOR_FACTS } from "../functions/_shared/advisorFacts.js";
import { priceFor as curvePrice, FREE_PACKAGE, PACKAGES } from "../../src/data/pricingCurve.js";
import { PLAN_LIMITS } from "../../src/admin/lib/planConfig.js";
import { COMPANY } from "../../src/data/company.js";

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
});
