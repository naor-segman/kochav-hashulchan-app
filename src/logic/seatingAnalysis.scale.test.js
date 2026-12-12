import { describe, it, expect } from "vitest";
import { generateSuggestions, computeQualityScore } from "./seatingAnalysis.js";

/* 192 M-09 (verifier): one seat change on a 1,000-row, 150-table event took
 * 330–540ms to paint at a mid-phone's speed, and ~160ms of it was the
 * analysis, which filtered every guest once per table and per candidate.
 * Counted here as reads of `seating` — a machine-independent measure of the
 * same thing: it was ~T×G (hundreds of thousands), it is now ~G. */
function bigEvent() {
  const tables = Array.from({ length: 150 }, (_, i) => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 10 }));
  const groups = ["משפחה", "עבודה", "חברים", "צבא"];
  const guests = Array.from({ length: 1000 }, (_, i) => ({
    id: "g" + i, name: "אורח " + i, count: 1 + (i % 3), side: i % 2 ? "bride" : "groom",
    group: groups[i % 4], rsvp: i % 17 === 0 ? "declined" : "confirmed",
  }));
  const seating = {};
  guests.forEach((g, i) => { if (i % 5) seating[g.id] = "t" + (i % 150); });
  const constraints = Array.from({ length: 20 }, (_, i) => ({ id: "c" + i, type: i % 2 ? "together" : "apart", guestA: "g" + (i * 7), guestB: "g" + (i * 7 + 3) }));
  return { tables, guests, seating, constraints };
}
const counting = (obj) => {
  let reads = 0;
  const p = new Proxy(obj, { get(t, k) { reads++; return t[k]; } });
  return { p, reads: () => reads };
};

describe("the analysis reads the seating once per guest, not once per table", () => {
  it("generateSuggestions", () => {
    const { tables, guests, seating, constraints } = bigEvent();
    const s = counting(seating);
    const out = generateSuggestions(guests, tables, constraints, s.p, 50, { sideLabels: { bride: "צד דנה", groom: "צד יוסי" } });
    expect(out.length).toBeGreaterThan(0);
    expect(s.reads()).toBeLessThan(40 * guests.length);
  });
  it("computeQualityScore", () => {
    const { tables, guests, seating, constraints } = bigEvent();
    const s = counting(seating);
    computeQualityScore(guests, tables, constraints, s.p, []);
    expect(s.reads()).toBeLessThan(5 * guests.length);
  });
});
