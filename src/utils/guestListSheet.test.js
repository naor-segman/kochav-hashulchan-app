import { describe, it, expect } from "vitest";
import { guestListSheetRows, guestExportFileName, GUEST_SHEET_HEADER, GUEST_SHEET_COLS } from "./guestListSheet.js";
import { readGuestSheet } from "./guestSheetImport.js";

/* 192 — G-15. The guest export had no table column (104 of 220 were seated)
 * and its file name glued words together: "דנה/יוסי" → "דנהיוסי". */
const guests = [
  { id: "a", name: "משפחת כהן", phone: "0501234567", side: "bride", group: "משפחה", count: 3, companions: ["רון", "דנה"], rsvp: "confirmed" },
  { id: "b", name: "יוסי לוי", phone: "", side: "groom", group: "חברים", count: 1 },
];
const labels = { sideLabel: s => (s === "bride" ? "צד דנה" : "צד יוסי"), mealLabel: () => "" };

describe("guestListSheetRows — the table column (G-15)", () => {
  it("adds each guest's table, last, and keeps every earlier column where it was", () => {
    const aoa = guestListSheetRows(guests, { ...labels, tableName: id => (id === "a" ? "שולחן 4" : "") });
    expect(aoa[0]).toEqual(GUEST_SHEET_HEADER);
    expect(aoa[0].slice(0, 9)).toEqual(["שם מלא", "טלפון", "צד", "קבוצה", "כמות", "מנה", "אישור הגעה", "הערות", "שמות המלווים"]);
    expect(aoa[0].at(-1)).toBe("שולחן");
    expect(aoa[1].at(-1)).toBe("שולחן 4");
    expect(aoa[2].at(-1)).toBe("");
    expect(GUEST_SHEET_COLS).toHaveLength(GUEST_SHEET_HEADER.length);
  });

  it("our own export still reads back as the same guests", () => {
    const aoa = guestListSheetRows(guests, { ...labels, tableName: () => "שולחן 4" });
    const { rows } = readGuestSheet(aoa, { labels: { bride: "צד דנה", groom: "צד יוסי" } });
    expect(rows.map(r => [r.name, r.count || 1, r.side])).toEqual([["משפחת כהן", 3, "bride"], ["יוסי לוי", 1, "groom"]]);
  });
});

describe("guestExportFileName (G-15)", () => {
  it("turns what a file name cannot hold into a space, not into nothing", () => {
    expect(guestExportFileName('החתונה של דנה/יוסי: "הגדולה"')).toBe("אורחים-החתונה של דנה יוסי הגדולה.xlsx");
    expect(guestExportFileName("")).toBe("אורחים-אירוע.xlsx");
  });
});
