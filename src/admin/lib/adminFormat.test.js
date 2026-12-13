import { describe, it, expect } from "vitest";
import { daysPhrase, formatAgo, formatCount, formatBytes, formatRelative, formatShortDate, signInPhrase } from "./adminFormat.js";

/* The panel's words for numbers and times (176). Hebrew has a dual: "2 ימים"
 * and "2 שעות" are not what anyone says. */
describe("adminFormat — new helpers", () => {
  it("daysPhrase reads the server's Jerusalem day count", () => {
    expect([0, 1, 2, 12, -1, -2, -9, null].map(daysPhrase)).toEqual(["היום", "מחר", "בעוד יומיים", "בעוד 12 ימים", "אתמול", "לפני יומיים", "לפני 9 ימים", ""]);
  });
  it("formatAgo", () => {
    const now = new Date("2026-12-13T10:00:00Z");
    const at = (s) => new Date(now.getTime() - s * 1000);
    expect(formatAgo(at(10), now)).toBe("עכשיו");
    expect(formatAgo(at(60), now)).toBe("לפני דקה");
    expect(formatAgo(at(120), now)).toBe("לפני שתי דקות");
    expect(formatAgo(at(600), now)).toBe("לפני 10 דקות");
    expect(formatAgo(at(3600), now)).toBe("לפני שעה");
    expect(formatAgo(at(7200), now)).toBe("לפני שעתיים");
    expect(formatAgo(at(5 * 3600), now)).toBe("לפני 5 שעות");
    expect(formatAgo(null, now)).toBe("");
  });
  it("formatRelative uses the dual for two days", () => {
    const now = new Date(2026, 11, 13, 12);
    expect(formatRelative(new Date(2026, 11, 11, 9).toISOString(), now)).toBe("לפני יומיים");
    expect(formatRelative(new Date(2026, 11, 10, 9).toISOString(), now)).toBe("לפני 3 ימים");
  });
  it("counts, bytes and short dates", () => {
    expect(formatCount(1240)).toBe("1,240");
    expect(formatCount(null)).toBe("—");
    expect(formatBytes(187654321)).toBe("187.7 MB");
    expect(formatBytes(412345)).toBe("412 KB");
    expect(formatShortDate("2026-11-03")).toBe("3.11");
    expect(signInPhrase(null)).toBe("לא נכנסו עדיין");
  });
});

describe("maskPhone (176, §4.5)", () => {
  it("keeps only the last four digits", async () => {
    const { maskPhone } = await import("./adminFormat.js");
    expect(maskPhone("0501234567")).toBe("05X-XXX-4567");
    expect(maskPhone("050-123-4567")).toBe("05X-XXX-4567");
    expect(maskPhone("+972 50 123 4567")).toBe("+972-5X-XXX-4567");
    expect(maskPhone("031234567")).toBe("XXX-4567");
    expect(maskPhone("12")).toBe("XXX");
    expect(maskPhone(null)).toBe("");
    for (const p of ["0501234567", "+972501234567", "031234567"]) expect(maskPhone(p)).not.toMatch(/123/);
  });
});
