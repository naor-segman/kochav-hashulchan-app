import { describe, it, expect } from "vitest";
import { fitAll, cardTableLabel } from "./nameTagCards.js";

/* A stand-in for the browser: each element fits once --fit is at or below
 * its `need`; a read of a size after a style write is one forced layout. */
function sheet(needs) {
  const log = { layouts: 0, dirty: false };
  const els = needs.map(need => {
    let fit = 1;
    const read = () => { if (log.dirty) { log.layouts++; log.dirty = false; } };
    return {
      need,
      style: { setProperty: (k, v) => { if (k === "--fit") { fit = Number(v); log.dirty = true; } } },
      get scrollHeight() { read(); return fit <= need + 1e-9 ? 100 : 120; },
      get clientHeight() { read(); return 100; },
      get scrollWidth() { read(); return 100; },
      get clientWidth() { read(); return 100; },
    };
  });
  return { els, log };
}

/** The loop this replaced, verbatim in effect: one card at a time. */
function oldFit(els) {
  const out = new Map();
  for (const el of els) {
    let f = 1;
    el.style.setProperty("--fit", "1");
    while (f > 0.55 && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
      f = Math.round((f - 0.05) * 100) / 100;
      el.style.setProperty("--fit", String(f));
    }
    out.set(el, f);
  }
  return out;
}

describe("fitAll (192 SI-17, P-06)", () => {
  const needs = Array.from({ length: 300 }, (_, i) => [1, 1, 1, 0.92, 0.8, 0.6, 0.3][i % 7]);

  it("lands every card on the same --fit as the one-card-at-a-time loop", () => {
    const a = sheet(needs), b = sheet(needs);
    const want = oldFit(a.els), got = fitAll(b.els);
    expect(b.els.map(e => got.get(e))).toEqual(a.els.map(e => want.get(e)));
    expect(got.get(b.els[6])).toBe(0.55);      // too long even at the floor: the floor
    expect(got.get(b.els[0])).toBe(1);
  });

  it("forces one layout per step for the whole sheet, not one per step per card", () => {
    const a = sheet(needs), b = sheet(needs);
    oldFit(a.els);
    fitAll(b.els);
    expect(a.log.layouts).toBeGreaterThan(1000);
    expect(b.log.layouts).toBeLessThanOrEqual(10);
  });
});

describe("cardTableLabel (192 SI-24)", () => {
  it("a reserve table prints as 'רזרבה 1', not 'שולחן רזרבה 1'", () => {
    expect(cardTableLabel({ name: "רזרבה 1", reserve: true })).toBe("רזרבה 1");
    expect(cardTableLabel({ name: "5" })).toBe("שולחן 5");
    expect(cardTableLabel({ name: "שולחן 3" })).toBe("שולחן 3");
  });
});
