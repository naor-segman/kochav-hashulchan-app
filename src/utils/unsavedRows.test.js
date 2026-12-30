// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  recordsRefusal, unsyncedAdditions, dropNewestAdditions, readUnsavedRows, keepUnsavedRows,
  clearUnsavedRows, unsavedRowsText,
} from "./unsavedRows.js";

/* Review of 30.12 #5 — the pure half of letting go of rows over the package. */
const g = (id, name) => ({ id, name });
beforeEach(() => localStorage.clear());

describe("unsavedRows", () => {
  it("reads the server's refusal for records, and nothing else", () => {
    expect(recordsRefusal({ message: "event_quota:records — the list holds 101 records, the package 100" })).toEqual({ used: 101, allowance: 100 });
    expect(recordsRefusal({ message: "event_quota:size — payload is 9 bytes" })).toBeNull();
    expect(recordsRefusal(null)).toBeNull();
  });

  it("an addition is a row the cloud never had; no base in the cloud → none can be told", () => {
    const ev = { cloudId: "c", guests: [g("a"), g("b"), g("c")], syncBase: { guests: { a: "", b: "" } } };
    expect(unsyncedAdditions(ev).map((x) => x.id)).toEqual(["c"]);
    expect(unsyncedAdditions({ cloudId: "c", guests: [g("a")] })).toEqual([]);
    expect(unsyncedAdditions({ cloudId: null, guests: [g("a")] }).map((x) => x.id)).toEqual(["a"]);
  });

  it("lets go of the NEWEST additions only, never a row the cloud holds", () => {
    const ev = { cloudId: "c", guests: [g("a"), g("n1"), g("b"), g("n2"), g("n3")], syncBase: { guests: { a: "", b: "" } },
      seating: { n3: "t", a: "t" }, lockedGuests: ["n3"], constraints: [{ guestA: "a", guestB: "n3" }, { guestA: "a", guestB: "b" }] };
    const { event, dropped } = dropNewestAdditions(ev, 2);
    expect(dropped.map((x) => x.id)).toEqual(["n2", "n3"]);
    expect(event.guests.map((x) => x.id)).toEqual(["a", "n1", "b"]);
    expect(event.seating).toEqual({ a: "t" });
    expect(event.lockedGuests).toEqual([]);
    expect(event.constraints).toEqual([{ guestA: "a", guestB: "b" }]);
    expect(dropNewestAdditions(ev, 9).dropped.map((x) => x.id)).toEqual(["n1", "n2", "n3"]);
    expect(dropNewestAdditions(ev, 0).event).toBe(ev);
  });

  it("keeps the rows by event, beside earlier ones, until closed", () => {
    keepUnsavedRows("E", [g("x", "דנה")]);
    keepUnsavedRows("E", [g("y", "יוסי"), g("x", "דנה")]);
    expect(readUnsavedRows("E").map((r) => r.id)).toEqual(["y", "x"]);
    expect(readUnsavedRows("F")).toEqual([]);
    clearUnsavedRows("E");
    expect(readUnsavedRows("E")).toEqual([]);
  });

  it("names them, five and a count", () => {
    expect(unsavedRowsText([g("a", "דנה")])).toBe("לא נשמרו — אין מקום בחבילה: דנה.");
    const many = Array.from({ length: 7 }, (_, i) => g(`r${i}`, `אורח ${i}`));
    expect(unsavedRowsText(many)).toBe("לא נשמרו — אין מקום בחבילה: אורח 0, אורח 1, אורח 2, אורח 3, אורח 4 ועוד 2.");
    expect(unsavedRowsText([g("a", "")])).toContain("אורח ללא שם");
  });
});
