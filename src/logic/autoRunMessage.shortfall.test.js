import { describe, it, expect } from "vitest";
import { waitingShortfall, waitingReason } from "./autoRunMessage.js";

/* 192 SEAT-06: the shortage stays said on the waiting list, not only in a
 * toast that is gone in six seconds — and only when it is a real one. */
const g = (id, count = 1, extra = {}) => ({ id, name: "אורח " + id, count, rsvp: "confirmed", ...extra });
const t = (id, capacity) => ({ id, name: "שולחן " + id, capacity });

describe("waitingShortfall", () => {
  it("fewer chairs in the hall than people waiting → how many are missing", () => {
    const all = [g("a", 6), g("b", 6), g("c", 3)];
    // 10 chairs, 6 taken: 4 free for 9 waiting.
    expect(waitingShortfall({ waiting: [all[1], all[2]], allGuests: all, tables: [t(1, 10)], seating: { a: 1 } }))
      .toMatch(/^חסרים 5 מקומות בשולחנות/);
  });
  it("counts every free chair, reserve and locked included", () => {
    const all = [g("a", 6), g("b", 6), g("c", 3)];
    // tables 10 + 2: 6 used, 6 free; 9 waiting → 3 missing.
    const s = waitingShortfall({ waiting: [all[1], all[2]], allGuests: all, tables: [t(1, 10), { ...t(2, 2), reserve: true }], seating: { a: 1 } });
    expect(s).toMatch(/^חסרים 3 מקומות/);
  });
  it("one missing chair is said in the singular", () => {
    const all = [g("a", 9), g("b", 2)];
    expect(waitingShortfall({ waiting: [all[1]], allGuests: all, tables: [t(1, 10)], seating: { a: 1 } })).toMatch(/^חסר מקום אחד/);
  });
  it("a declined guest at a table holds no chair", () => {
    const all = [g("a", 9, { rsvp: "declined" }), g("b", 2)];
    expect(waitingShortfall({ waiting: [all[1]], allGuests: all, tables: [t(1, 10)], seating: { a: 1 } })).toBe(null);
  });
  it("a row bigger than every table", () => {
    const all = [g("a", 12)];
    expect(waitingShortfall({ waiting: all, allGuests: all, tables: [t(1, 10), t(2, 10)], seating: {} })).toMatch(/גדולים מכל שולחן/);
  });
  it("nothing to say when the chairs exist", () => {
    const all = [g("a", 4), g("b", 4)];
    expect(waitingShortfall({ waiting: [all[1]], allGuests: all, tables: [t(1, 10)], seating: { a: 1 } })).toBe(null);
  });
});

describe("waitingReason", () => {
  it("is the reason half of the run message", () => {
    const all = [g("a", 10), g("b", 10)];
    expect(waitingReason({ waiting: [all[1]], allGuests: all, tables: [t(1, 10)], seating: { a: 1 } })).toMatch(/חסרים עוד 10 מקומות/);
  });
});
