import { describe, it, expect } from "vitest";
import { latestPerRespondent, namesOverlap } from "./rsvpApply.js";

// 138 — answers from a personal link carry guest_id.

describe("latestPerRespondent with guest ids", () => {
  const rows = [
    { id: "a", guest_id: "g1", guest_name: "דנה", phone: null, status: "no", created_at: "2026-09-21T10:00:00Z" },
    { id: "b", guest_id: "g1", guest_name: "דנה כהן", phone: null, status: "yes", created_at: "2026-09-20T10:00:00Z" },
    { id: "c", guest_name: "יוסי", phone: "0521111111", status: "yes", created_at: "2026-09-20T10:00:00Z" },
  ];
  it("two answers from one personal link are one respondent — the newest", () => {
    expect(latestPerRespondent(rows).map(r => r.id)).toEqual(["a", "c"]);
  });
  it("the screen's own match joins a general-link answer to the guest", () => {
    const gen = { id: "d", guest_name: "דנה כ", phone: "0501234567", status: "maybe", created_at: "2026-09-22T10:00:00Z" };
    const out = latestPerRespondent([...rows, gen], r => r.guest_id || (r.id === "d" ? "g1" : null));
    expect(out.map(r => r.id)).toEqual(["c", "d"]);
  });
  it("a resolver that says null (a forwarded link) keeps the answer apart", () => {
    const out = latestPerRespondent(rows, r => (r.id === "a" ? null : r.guest_id || null));
    expect(out.map(r => r.id).sort()).toEqual(["a", "b", "c"]);
  });
});

describe("namesOverlap — the same guest, or a forwarded link?", () => {
  it("a completed or shortened name is the same guest", () => {
    expect(namesOverlap("דנה", "דנה כהן")).toBe(true);
    expect(namesOverlap("יוסי ורותי לוי", "משפחת לוי")).toBe(true);
    expect(namesOverlap("  DANA  Cohen ", "dana")).toBe(true);
  });
  it("someone else entirely is not", () => {
    expect(namesOverlap("משה רוזן", "דנה כהן")).toBe(false);
    expect(namesOverlap("משפחת רוזן", "משפחת לוי")).toBe(false);   // "משפחת" alone is no match
  });
  it("one-letter words do not count", () => {
    expect(namesOverlap("א ב", "א ג")).toBe(false);
    expect(namesOverlap("א", "א")).toBe(true);                     // identical short names still are
  });
});
