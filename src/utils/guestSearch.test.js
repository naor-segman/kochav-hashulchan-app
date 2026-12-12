import { describe, it, expect } from "vitest";
import { guestSearch } from "./guestSearch.js";

/* 192 — G-14: measured on the guests screen, "0527768476" (the guest's own
 * phone) → 0, "052776" → 0, "מאיה ביטון (סבא) " (iOS adds the space) → 0. */
const MAYA = { id: "m", name: "מאיה ביטון (סבא)", phone: "052-776-8476", count: 3, companions: ["זבולון", "רינה כהן"] };
const find = (q, g = MAYA) => guestSearch(q)(g);

describe("guestSearch", () => {
  it("ignores the spaces around the query", () => {
    expect(find("מאיה ביטון (סבא) ")).toBe(true);
    expect(find(" מאיה ביטון")).toBe(true);
  });

  it("finds a guest by their phone, however it is typed", () => {
    expect(find("0527768476")).toBe(true);
    expect(find("052776")).toBe(true);
    expect(find("+972 52-776")).toBe(true);
    expect(find("972")).toBe(true);
    expect(find("0539999")).toBe(false);
  });

  it("finds a guest by a companion's name, and by words in any order", () => {
    expect(find("זבולון")).toBe(true);
    expect(find("כהן רינה")).toBe(true);
    expect(find("ביטון מאיה")).toBe(true);
    expect(find("דוד")).toBe(false);
  });

  it("an empty query is no filter", () => {
    expect(guestSearch("   ")).toBeNull();
  });
});
