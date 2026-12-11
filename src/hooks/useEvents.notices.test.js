import { describe, it, expect } from "vitest";
import { droppedByCloud, droppedNotice, lostRowsNotice } from "./useEvents.js";
import { syncBaseOf } from "../utils/syncBase.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

/* Audit SY-09 / G1-08 (11.12): sentences for what a merge removed. */
describe("droppedByCloud / droppedNotice", () => {
  const A = { id: "A", cloudId: "c-A", name: "החתונה", version: 3, syncedVersion: 3, updatedAt: 100 };
  it("only on an authoritative read, only cloud-backed events older than the read", () => {
    expect(droppedByCloud([A], [], { cloudIsAuthoritative: false, fetchedAt: 200 })).toEqual([]);
    expect(droppedByCloud([A], [], { cloudIsAuthoritative: true, fetchedAt: 200 })).toEqual([A]);
    expect(droppedByCloud([{ ...A, cloudId: null }], [], { cloudIsAuthoritative: true, fetchedAt: 200 })).toEqual([]);
    expect(droppedByCloud([A], [], { cloudIsAuthoritative: true, fetchedAt: 50 })).toEqual([]);
    expect(droppedByCloud([A], [{ id: "A", cloudId: "c-A" }], { cloudIsAuthoritative: true, fetchedAt: 200 })).toEqual([]);
  });
  it("says when edits made here were lost with it", () => {
    expect(droppedNotice([])).toBeNull();
    expect(droppedNotice([A])).toBe('האירוע "החתונה" נמחק במכשיר אחר.');
    expect(droppedNotice([{ ...A, version: 4 }])).toMatch(/לא נשמרו\.$/);
    expect(droppedNotice([A, { ...A, id: "B" }])).toBe("2 אירועים נמחקו במכשיר אחר.");
  });
});

describe("lostRowsNotice", () => {
  const base = normalizeEvent({ id: "E", guests: [{ id: "g1", name: "דנה" }, { id: "g2", name: "יוסי" }] });
  const sent = { ...base, syncBase: syncBaseOf(base), guests: base.guests.map(g => g.id === "g1" ? { ...g, notes: "ביקשה לבטל" } : g) };
  it("names a guest edited here and deleted there", () => {
    expect(lostRowsNotice(sent, { ...base, guests: [base.guests[1]] })).toBe("דנה נמחק/ה מהרשימה במכשיר אחר, אחרי שעדכנתם אותו/ה כאן.");
  });
  it("is silent for a guest deleted there that nobody edited here", () => {
    expect(lostRowsNotice(sent, { ...base, guests: [base.guests[0]] })).toBeNull();
  });
});
