import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/* 192 M-09: on a 1,000-row, 150-table event a seat change laid out and
 * painted every table card, on screen or not (Paint + PrePaint + Layerize
 * ~60–90ms at a mid-phone's speed). Off-screen cards skip it now — and must
 * still print. */
const css = readFileSync(new URL("./SeatingScreen.module.css", import.meta.url), "utf8");

describe("table cards off screen skip layout and paint", () => {
  it(".tCard is content-visibility: auto with a remembered intrinsic size", () => {
    const rule = css.match(/\n\.tCard\s*\{[^}]*\}/)?.[0] || "";
    expect(rule).toMatch(/content-visibility:\s*auto/);
    expect(rule).toMatch(/contain-intrinsic-size:\s*auto\s+\d+px/);
  });
  it("and print renders them all", () => {
    expect(css).toMatch(/@media print\s*\{\s*\.tCard\s*\{\s*content-visibility:\s*visible/);
  });
});
