import { describe, it, expect } from "vitest";
import {
  SIZE_PRESETS, pageFit, cardScale, normalizeCardDesign, cardSize, presetOf, cmLabel,
} from "./cardDesign.js";
import { PER_PAGE } from "./nameTagSizes.js";

describe("cardDesign — page geometry (171)", () => {
  it("the default sizes print exactly what they printed before 171", () => {
    for (const k of Object.keys(PER_PAGE)) expect(pageFit(k, SIZE_PRESETS[k][0]).perPage, k).toBe(PER_PAGE[k]);
  });
  it("a tent counts twice its face height", () => {
    expect(pageFit("table", { w: 148, h: 105 })).toMatchObject({ cols: 1, rows: 1, printedH: 210 });
    expect(pageFit("card",  { w: 148, h: 105 })).toMatchObject({ cols: 1, rows: 2 });
  });
  it("business cards: 2 across, 5 down", () => {
    expect(pageFit("card", { w: 85, h: 55 }).perPage).toBe(10);
  });
});

describe("cardDesign — typography scale", () => {
  it("is 1 at the reference, the smaller side decides, never below 0.6", () => {
    expect(cardScale("table", { w: 190, h: 69 })).toBe(1);
    expect(cardScale("table", { w: 95, h: 69 })).toBe(0.6);
    expect(cardScale("card", { w: 85, h: 55 })).toBeCloseTo(55 / 69);
  });
});

describe("normalizeCardDesign", () => {
  it("drops what it does not know, and clamps sizes to the page", () => {
    const d = normalizeCardDesign({ template: "x", ink: "navy", sizes: { card: { w: 500, h: 10 }, tag: { w: "a" } }, logo: "", logoOpacity: 9 });
    expect(d).toMatchObject({ template: "clean", ink: "navy", logo: null, logoOpacity: 1 });
    expect(d.sizes).toEqual({ card: { w: 190, h: 20 } });
  });
  it("a tent face may be at most half the page", () => {
    expect(normalizeCardDesign({ sizes: { table: { w: 100, h: 200 } } }).sizes.table.h).toBe(138);
  });
  it("cardSize falls back to the default; presetOf recognises a preset", () => {
    expect(cardSize({}, "tag")).toEqual({ w: 63, h: 69 });
    expect(presetOf("tag", { w: 90, h: 54 })).toBe("badge");
    expect(presetOf("tag", { w: 91, h: 54 })).toBe("custom");
  });
  it("labels in centimetres with a Hebrew word between the numbers", () => {
    expect(cmLabel({ w: 95, h: 69 })).toBe("9.5 על 6.9 ס״מ");
    expect(cmLabel({ w: 190, h: 70 })).toBe("19 על 7 ס״מ");
  });
});
