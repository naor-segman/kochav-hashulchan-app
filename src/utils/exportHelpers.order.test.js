import { describe, it, expect, vi } from "vitest";

/* 192 SEAT-08: the seating sheet listed tables in the order they were made —
 * off a venue map that is 29, 28, 27… — while the screen showed them by
 * number. Same xlsx stub as exportHelpers.mutants.test.js. */
const sheets = [];
vi.mock("xlsx", () => ({
  utils: {
    book_new: () => ({ SheetNames: [], Sheets: {} }),
    aoa_to_sheet: rows => ({ __rows: rows }),
    book_append_sheet: (wb, ws, name) => { wb.SheetNames.push(name); wb.Sheets[name] = ws; sheets.push({ name, rows: ws.__rows }); },
  },
  writeFile: () => {},
}));
const { exportToExcel } = await import("./exportHelpers.js");

describe("Excel seating sheet — tables by number", () => {
  it("made 3, 2, 1 → written 1, 2, 3", async () => {
    const ev = {
      name: "x", guests: [{ id: "a", name: "אבי", side: "bride", rsvp: "confirmed" }],
      tables: [3, 2, 1].map(n => ({ id: "t" + n, name: "שולחן " + n, capacity: 10, type: "regular" })),
      seating: { a: "t2" }, constraints: [],
    };
    await exportToExcel(ev, () => "כלה", []);
    const first = sheets[0].rows.map(r => r[0]).filter(c => /^שולחן \d$/.test(String(c)));
    expect([...new Set(first)]).toEqual(["שולחן 1", "שולחן 2", "שולחן 3"]);
  });
});
