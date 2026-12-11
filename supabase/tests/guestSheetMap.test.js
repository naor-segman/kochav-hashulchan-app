import { describe, it, expect } from "vitest";
import { maskPhones, sheetSample, normalizeSheetMapping, sheetPrompt, SHEET_SCHEMA, SHEET_FIELDS, MAX_ROWS } from "../functions/_shared/guestSheetMap.js";

/* 153 — what the AI step sends and how its answer is read. The owner approved
 * sending the first rows with the phone digits hidden (11.12). */
describe("maskPhones — only the first three digits of a phone leave the device", () => {
  it("every shape a phone comes in", () => {
    expect(maskPhones("052-1234567")).toBe("052-XXXXXXX");
    expect(maskPhones("0521234567")).toBe("052XXXXXXX");
    expect(maskPhones("+972-52-123-4567")).toBe("+972-XX-XXX-XXXX");
    expect(maskPhones("052 123 4567")).toBe("052 XXX XXXX");
    expect(maskPhones("דנה כהן 050-1234567 / 052-7654321")).toBe("דנה כהן 050-XXXXXXX / 052-XXXXXXX");
    expect(maskPhones(521234567)).toBe("521XXXXXX");
  });
  it("leaves a party size, a year and a name alone", () => {
    expect(["3", "2+2", "2026", "משפחת כהן +3", "12.12"].map(maskPhones)).toEqual(["3", "2+2", "2026", "משפחת כהן +3", "12.12"]);
  });
});

describe("sheetSample", () => {
  it("at most 25 non-empty rows, cells cut short, no phone digits left", () => {
    const rows = [[], ["שם", "טל"], ...Array.from({ length: 40 }, (_, i) => [`אורח ${i}`, `05${i % 10}-12345${String(i).padStart(2, "0")}`, "x".repeat(200)])];
    const s = sheetSample(rows);
    expect(s).toHaveLength(MAX_ROWS);
    expect(s[0]).toEqual(["שם", "טל"]);
    expect(s.flat().every(c => !/\d{4,}/.test(c.replace(/[-\s]/g, "")))).toBe(true);
    expect(Math.max(...s.flat().map(c => c.length))).toBeLessThanOrEqual(80);
  });
});

describe("normalizeSheetMapping", () => {
  const sample = [["#", "מוזמן", "נייד", "כמה"], ["1", "דנה", "052-XXXXXXX", "2"]];
  it("keeps the columns that exist, each once, and maps the split name", () => {
    expect(normalizeSheetMapping({ header_row: 0, columns: { name: 1, phone: 2, count: 3, side: 9, group: 2 }, note: null }, sample))
      .toEqual({ headerRow: 0, columns: { name: 1, phone: 2, count: 3 }, note: null });
    expect(normalizeSheetMapping({ header_row: null, columns: { first_name: 1, last_name: 2 } }, sample).columns)
      .toEqual({ first: 1, last: 2 });
  });
  it("half a split name is the name; garbage is nothing", () => {
    expect(normalizeSheetMapping({ columns: { first_name: 1 } }, sample).columns).toEqual({ name: 1 });
    expect(normalizeSheetMapping("nonsense", sample)).toEqual({ headerRow: null, columns: {}, note: null });
    expect(normalizeSheetMapping({ header_row: 7, columns: { name: -1 } }, sample).headerRow).toBe(null);
  });
  it("the schema asks for every field, nullable, closed", () => {
    expect(SHEET_SCHEMA.properties.columns.required).toEqual(SHEET_FIELDS);
    expect(SHEET_SCHEMA.additionalProperties).toBe(false);
    expect(sheetPrompt(sample)).toContain(JSON.stringify(sample));
  });
});
