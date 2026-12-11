import { describe, it, expect } from "vitest";
import { constraintConflict, contradictedPairs } from "./constraintConflicts.js";

/* 192 SEAT-07: "together" is transitive in the engine (buildClusters), so a
 * chain of them plus one "apart" is a set no seating can keep. */
const tog = (a, b) => ({ id: a + b, type: "together", guestA: a, guestB: b });
const apa = (a, b) => ({ id: a + b, type: "apart", guestA: a, guestB: b });

describe("constraintConflict", () => {
  it("refuses apart between two guests a together-chain binds", () => {
    const r = constraintConflict([tog("A", "B"), tog("B", "C")], "apart", "A", "C");
    expect(r).toEqual({ apart: ["A", "C"], chain: ["A", "B", "C"] });
  });

  it("refuses together that would merge two groups holding an apart pair", () => {
    const r = constraintConflict([tog("A", "B"), apa("A", "C"), tog("C", "D")], "together", "B", "D");
    expect(r.apart).toEqual(["A", "C"]);
    expect(r.chain).toEqual(["A", "B", "D", "C"]);
  });

  it("refuses together straight between an apart pair's groups, either way round", () => {
    expect(constraintConflict([apa("A", "B")], "together", "B", "A")).not.toBeNull();
    expect(constraintConflict([tog("B", "X"), apa("A", "B")], "together", "A", "X").apart).toEqual(["A", "B"]);
  });

  it("allows what can be kept", () => {
    expect(constraintConflict([tog("A", "B")], "apart", "A", "C")).toBeNull();
    expect(constraintConflict([tog("A", "B"), apa("C", "D")], "together", "B", "C")).toBeNull();
    expect(constraintConflict([], "together", "A", "A")).toBeNull();
    expect(constraintConflict([null, { type: "apart" }], "apart", "A", "B")).toBeNull();
  });
});

describe("contradictedPairs", () => {
  it("names the apart pair and every together link in its group", () => {
    const s = contradictedPairs([tog("A", "B"), tog("B", "C"), apa("A", "C"), tog("X", "Y")]);
    for (const k of ["A|C", "C|A", "A|B", "B|A", "B|C", "C|B"]) expect(s.has(k)).toBe(true);
    expect(s.has("X|Y")).toBe(false);
  });
  it("is empty for a consistent set", () => {
    expect(contradictedPairs([tog("A", "B"), apa("A", "C")]).size).toBe(0);
  });
});
