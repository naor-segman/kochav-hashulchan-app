import { describe, it, expect } from "vitest";
import { clampSize, sketchFit, SIZE_MIN, SIZE_MAX } from "./chipSize.js";

describe("clampSize (157)", () => {
  it("keeps a chip between the readable minimum and the maximum, to 2 decimals", () => {
    expect(clampSize(0.1)).toBe(SIZE_MIN);
    expect(clampSize(9)).toBe(SIZE_MAX);
    expect(clampSize(1.2345)).toBe(1.23);
    // 0.7 - 0.1 in floats is 0.59999…; the clamp must not leave 0.6000000001
    expect(clampSize(0.7 - 0.1)).toBe(0.6);
  });
  it("a missing or broken size reads as 1", () => {
    expect(clampSize(undefined)).toBe(1);
    expect(clampSize("x")).toBe(1);
  });
});

describe("sketchFit (157)", () => {
  it("full size on a desktop sketch, smaller on a phone, never under 0.6", () => {
    expect(sketchFit(780)).toBe(1);
    expect(sketchFit(540)).toBe(0.75);
    expect(sketchFit(200)).toBe(0.6);
    expect(sketchFit(0)).toBe(1);
  });
});
