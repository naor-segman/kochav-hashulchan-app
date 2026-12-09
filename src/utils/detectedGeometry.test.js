import { describe, it, expect } from "vitest";
import { detectedGeometry } from "./detectedGeometry.js";

describe("detectedGeometry (158)", () => {
  it("percent of the map's width → fraction", () => {
    expect(detectedGeometry({ len: 10, wid: 4, angle: 90 })).toEqual({ len: 0.1, wid: 0.04, angle: 90 });
  });
  it("leaves out what is missing or not a size, instead of storing a guess", () => {
    expect(detectedGeometry({})).toEqual({});
    expect(detectedGeometry({ len: 0, wid: -3, angle: NaN })).toEqual({});
    expect(detectedGeometry(null)).toEqual({});
  });
  it("angle 0 is not stored (the default); others fold into 0..179", () => {
    expect(detectedGeometry({ angle: 0 })).toEqual({});
    expect(detectedGeometry({ angle: 180 })).toEqual({});
    expect(detectedGeometry({ angle: 190 }).angle).toBe(10);
    expect(detectedGeometry({ angle: -30 }).angle).toBe(150);
  });
  it("the short side is never longer than the long side", () => {
    expect(detectedGeometry({ len: 5, wid: 9 })).toEqual({ len: 0.05, wid: 0.05 });
  });
});
