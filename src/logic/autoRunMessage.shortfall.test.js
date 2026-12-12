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
  it("counts the chairs a run fills, and names the reserve beside them (agrees with the toast)", () => {
    const all = [g("a", 6), g("b", 6), g("c", 3)];
    // open table 10 (6 used → 4 free) + reserve 2: 9 waiting → 5 missing at the open tables.
    const s = waitingShortfall({ waiting: [all[1], all[2]], allGuests: all, tables: [t(1, 10), t(2, 2)], seating: { a: 1 }, reserveTables: [2] });
    expect(s).toMatch(/^חסרים 5 מקומות בשולחנות הפתוחים, ועוד 2 מקומות פנויים בשולחנות הרזרבה לא יספיקו/);
  });
  it("says so when the reserve or a locked table can take the rest by hand", () => {
    const all = [g("a", 6), g("b", 6)];
    const s = waitingShortfall({ waiting: [all[1]], allGuests: all, tables: [t(1, 10), t(2, 10)], seating: { a: 1 }, lockedTables: [2] });
    expect(s).toMatch(/^חסרים 2 מקומות בשולחנות הפתוחים\. יש עוד 10 מקומות פנויים בשולחנות הנעולים — שבצו בהם ידנית/);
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

/* 192 SEAT-06 follow-up (verifier): the run's toast said "חסרים עוד 45
 * מקומות" while the waiting card said "חסרים 35" for the same state — the card
 * counted the reserve's chairs as free. Whatever the state, when both name a
 * number of missing chairs it is the same number. */
describe("the waiting line and the run's toast agree", () => {
  const num = (s) => { const m = s && s.match(/חסר(?:ים)?(?: עוד)? (\d+|מקום אחד)/); return m ? (m[1] === "מקום אחד" ? 1 : Number(m[1])) : null; };
  it("on 400 random halls with reserve and locked tables", () => {
    let a0 = 7; // mulberry32 — deterministic, so a failure reproduces
    const r = (n) => { a0 = (a0 + 0x6D2B79F5) | 0; let x = Math.imul(a0 ^ (a0 >>> 15), 1 | a0); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n; };
    let compared = 0;
    for (let k = 0; k < 400; k++) {
      const tables = Array.from({ length: 2 + r(4) }, (_, i) => t("t" + i, 6 + r(5)));
      const guests = Array.from({ length: 4 + r(16) }, (_, i) => g("g" + i, 1 + r(4), r(6) === 0 ? { rsvp: "declined" } : {}));
      const seating = {};
      for (const x of guests) if (r(3) === 0) seating[x.id] = tables[r(tables.length)].id;
      const lockedTables = tables.filter(() => r(5) === 0).map(x => x.id);
      const reserveTables = tables.filter(() => r(4) === 0).map(x => x.id);
      const waiting = guests.filter(x => x.rsvp !== "declined" && !seating[x.id]);
      if (!waiting.length) continue;
      const a = num(waitingShortfall({ waiting, allGuests: guests, tables, seating, lockedTables, reserveTables }));
      const b = num(waitingReason({ waiting, allGuests: guests, tables, seating, lockedTables, reserveTables }));
      if (a != null && b != null) { expect(a).toBe(b); compared++; }
    }
    expect(compared).toBeGreaterThan(30);
  });
});

describe("waitingReason", () => {
  it("is the reason half of the run message", () => {
    const all = [g("a", 10), g("b", 10)];
    expect(waitingReason({ waiting: [all[1]], allGuests: all, tables: [t(1, 10)], seating: { a: 1 } })).toMatch(/חסרים עוד 10 מקומות/);
  });
});
