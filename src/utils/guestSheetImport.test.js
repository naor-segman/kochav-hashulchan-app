import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { readGuestSheet, headerField, readCount, readSide, sheetRowsFromBuffer, templateSheetRows, TEMPLATE_HEADER } from "./guestSheetImport.js";
import { makeSheet, STYLES, FIXTURE_CTX } from "./guestSheetFixtures.js";

/* WORKPLAN 153 — the Excel import reads the file on its own, and calls AI only
 * when it cannot (owner, 10.12). Measured here against nine kinds of messy
 * sheet (guestSheetFixtures.js) at the sizes the owner named, each written to a
 * real .xlsx and read back the way the app reads a file. */

const SIZES = [100, 200, 300, 400, 500, 600, 700, 800, 1000, 1300, 1600];
const viaXlsx = (aoa) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "גיליון1");
  return sheetRowsFromBuffer(XLSX.write(wb, { type: "array", bookType: "xlsx" }), XLSX);
};

describe("nine messy styles × eleven sizes, through a real .xlsx", () => {
  for (const style of STYLES) {
    it(`${style}: every record — name, phone, party size, side`, () => {
      const wrong = [];
      let records = 0;
      for (const n of SIZES) {
        const { aoa, truth } = makeSheet(n, style, n);
        const res = readGuestSheet(viaXlsx(aoa), FIXTURE_CTX);
        expect(res.needsAI).toBe(false);
        expect(res.rows).toHaveLength(truth.length);
        const byName = new Map(res.rows.map(r => [r.name, r]));
        for (const t of truth) {
          records++;
          const g = byName.get(t.name);
          const got = g && { phone: g.phone || "", count: g.count || 1, side: "side" in t ? g.side : undefined };
          const want = { phone: t.phone, count: t.count, side: "side" in t ? t.side : undefined };
          if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${n} ${t.name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
          if (t.notes) expect(g?.notes).toContain(t.notes);
        }
        // The party sizes add up to the guests the sheet was built for.
        expect(res.rows.reduce((s, r) => s + (r.count || 1), 0)).toBe(n);
      }
      expect(wrong.slice(0, 5)).toEqual([]);
      expect(records).toBeGreaterThan(3000);
    });
  }
});

describe("the pieces", () => {
  it("headers — other words, typos, English; an unknown column is left alone", () => {
    expect(["שם מלא", "שם האורח", "מוזמן", "Full name"].map(headerField)).toEqual(["name", "name", "name", "name"]);
    expect(["טלפו", "נייד", "פלאפון", "Phone"].map(headerField)).toEqual(["phone", "phone", "phone", "phone"]);
    expect(["מס' אנשים", "כמה", "כמות"].map(headerField)).toEqual(["count", "count", "count"]);
    expect(["שם פרטי", "שם משפחה"].map(headerField)).toEqual(["first", "last"]);
    expect(["כתובת", "סטטוס", "אימייל"].map(headerField)).toEqual([null, null, null]);
  });

  // 14.12 — an export's "guest_first" / "guest_last" holds "guest", a name
  // word, too: both columns were read as the full name, the first one won, and
  // every last name was dropped without a word.
  it("a header that holds a name word AND a first/last word is the first/last name", () => {
    expect(["guest_first", "guest_last", "Guest first name", "שם האורח"].map(headerField)).toEqual(["first", "last", "first", "name"]);
    const res = readGuestSheet([["guest_first", "guest_last", "mobile"], ["דנה", "כהן", "050-1234567"], ["יוסי", "לוי", "052-7654321"]]);
    expect(res.rows.map(r => r.name)).toEqual(["דנה כהן", "יוסי לוי"]);
  });

  // Reviewer, 14.12: a correctly headed "הערות" that holds second phone
  // numbers, beside a phone column that is already right, was deleted as a
  // misread header — the notes lost and a paid AI call made for nothing.
  it("a second column of phones beside a right phone column is kept, without AI", () => {
    const sheet = [["שם", "טלפון", "הערות", "כמות"], ["דנה כהן", "050-1234567", "052-1111111", "2"], ["יוסי לוי", "052-7654321", "054-2222222", "3"]];
    const res = readGuestSheet(sheet);
    expect(res.columns).toEqual({ name: 0, phone: 1, notes: 2, count: 3 });
    expect(res.needsAI).toBe(false);
    expect(res.rows.map(r => [r.phone, r.notes])).toEqual([["0501234567", "052-1111111"], ["0527654321", "054-2222222"]]);
    // Under a group word, the second numbers go to the notes, not a group each —
    // and the header was misread, so AI still reads it.
    const grp = readGuestSheet([["שם", "טלפון", "יצירת קשר", "כמות"], ...sheet.slice(1)]);
    expect(grp.columns).toEqual({ name: 0, phone: 1, notes: 2, count: 3 });
    expect(grp.needsAI).toBe(true);
    expect(grp.rows.map(r => [r.phone, r.notes, r.group ?? ""])).toEqual([["0501234567", "052-1111111", ""], ["0527654321", "054-2222222", ""]]);
  });

  it("party sizes — digits, words, sums", () => {
    expect(["3", "3 אנשים", "זוג", "שלושה", "2+2", "זוג + 2 ילדים", "2 (זוג)"].map(readCount)).toEqual([3, 3, 2, 3, 4, 4, 2]);
    expect(["", "abc", 0].map(readCount)).toEqual([null, null, null]);
  });

  it("sides — the event's labels, the couple's names, the usual words", () => {
    expect(["כלה", "צד הכלה", "דנה", "חתן.", "של יוסי"].map(s => readSide(s, FIXTURE_CTX)))
      .toEqual(["bride", "bride", "bride", "groom", "groom"]);
    expect(readSide("משפחה", FIXTURE_CTX)).toBe(null);
  });

  it("a group that merely CONTAINS a side word stays a group (\"עבודה של אבא\")", () => {
    const res = readGuestSheet([["שם", "צד", "קבוצה"], ["דנה כהן", "כלה", "עבודה של אבא"], ["יוסי לוי", "", "חתן"], ["רון לוי", "", "עבודה של אבא"]], FIXTURE_CTX);
    expect(res.rows[0]).toMatchObject({ side: "bride", group: "עבודה של אבא" });
    // the side cell empty and the group only CONTAINS "אבא": still a group, no side
    expect(res.rows[2]).toMatchObject({ group: "עבודה של אבא" });
    expect(res.rows[2].side).toBeUndefined();
    expect(res.rows[1].side).toBe("groom");     // the side typed into the group column
    expect(res.rows[1].group).toBeUndefined();
    const noSideCol = readGuestSheet([["שם", "קבוצה"], ["דנה כהן", "חתן"]], FIXTURE_CTX);
    expect(noSideCol.rows[0]).toMatchObject({ group: "חתן" });
    expect(noSideCol.rows[0].side).toBeUndefined();
  });

  it("a total row is not a guest (it came in as one with 50 seats)", () => {
    const res = readGuestSheet([["שם", "כמות"], ["דנה כהן", 2], ["סה\"כ", 2]]);
    expect(res.rows.map(r => r.name)).toEqual(["דנה כהן"]);
  });

  // Owner 11.12: "לא להגדיר את ה-2 הראשונים כי זה יהיה טעות אם הם ימחקו!
  // להגדיר משהו מאד ספציפי ומדויק" — a row is an example only when BOTH its
  // name and its phone are the example's, wherever it sits in the sheet.
  it("an example row is skipped by its exact name AND phone, wherever it is — never by position", () => {
    const [head, ex1, ex2] = templateSheetRows(FIXTURE_CTX.labels);
    const real1 = ["דנה כהן", "050-1111111", 2, "רון", "צד דנה", "חברים", ""];
    const real2 = ["יוסי לוי", "052-2222222", 1, "", "צד יוסי", "עבודה", ""];
    const names = (rows) => readGuestSheet([head, ...rows], FIXTURE_CTX).rows.map(r => r.name);
    // examples deleted: the first two rows are real guests, and both come in
    expect(names([real1, real2])).toEqual(["דנה כהן", "יוסי לוי"]);
    // examples left at the bottom, or in between
    expect(names([real1, ex2, real2, ex1])).toEqual(["דנה כהן", "יוסי לוי"]);
    // an example row the host typed over (another phone, or another name) is a guest
    expect(names([["ישראל ישראלי", "050-9999999", 4, "מיכל, אורי, תמר"], ["ציון ציוני", "", 2]])).toEqual(["ישראל ישראלי", "ציון ציוני"]);
    expect(names([["משה כהן", "052-1234567", 1]])).toEqual(["משה כהן"]);
  });

  it("a group written a little differently is the event's own; a new one stays as written", async () => {
    const { matchGroup } = await import("./guestSheetImport.js");
    const opts = ["חברים מהצבא", "משפחה קרובה", "חברים"];
    expect(["חברים מצבא", "  משפחה קרובה ", "משפחה קרובע", "חברים", "שכנים מהבניין"].map(g => matchGroup(g, opts)))
      .toEqual(["חברים מהצבא", "משפחה קרובה", "משפחה קרובה", "חברים", "שכנים מהבניין"]);
  });

  it("the template's second sheet names this event's sides and groups", async () => {
    const { templateHelpRows } = await import("./guestSheetImport.js");
    const text = templateHelpRows(FIXTURE_CTX.labels, ["חברים", "אחר"]).flat().join(" | ");
    expect(text).toContain("צד דנה");
    expect(text).toContain("צד יוסי");
    expect(text).toContain("חברים");
    expect(text).toMatch(/לא ייכנסו/);
  });

  it("the template's example rows are skipped if the host leaves them in", () => {
    const rows = templateSheetRows({ bride: "צד דנה", groom: "צד יוסי" });
    expect(rows[0]).toEqual(TEMPLATE_HEADER);
    const res = readGuestSheet([...rows, ["דנה כהן", "050-1234567", 3, "רון, נועה", "צד דנה", "חברים", ""]], FIXTURE_CTX);
    expect(res.rows.map(r => r.name)).toEqual(["דנה כהן"]);
    // the companions' own column (owner 11.12), the count still deciding the seats
    expect(res.rows[0]).toMatchObject({ count: 3, companions: ["רון", "נועה"], side: "bride", group: "חברים" });
    expect(res.skipped).toBe(2);
  });

  // 11.12 — the file built to try the AI step was read by the code alone, and
  // wrong: its group column ("משפחה") became the names, the row numbers the
  // party size, the header row a guest.
  it("a header row nobody recognises → AI is asked; the code's own guess is right and kept for when AI is not there", () => {
    const sheet = [
      ["Guest list — Dana & Yossi"], [],
      // the group column BEFORE the names: words alone would take it
      ["#", "Circle", "Invitee", "Contact", "Party", "Who invited"],
      [1, "משפחה", "David Cohen", "052-3456789", 2, "כלה"],
      [2, "חברים", "Sarah Levi", "054-7654321", 1, "כלה"],
      [3, "משפחה", "The Goldstein family", "053-9998877", 5, "חתן"],
      [4, "משפחה", "Avi Biton", "054-2223344", 3, "כלה"],
    ];
    const res = readGuestSheet(sheet, FIXTURE_CTX);
    expect(res.needsAI).toBe(true);
    expect(res.guessed).toBe(true);
    expect(res.rows.map(r => [r.name, r.count || 1, r.side])).toEqual([
      ["David Cohen", 2, "bride"], ["Sarah Levi", 1, "bride"], ["The Goldstein family", 5, "groom"], ["Avi Biton", 3, "bride"],
    ]);
  });

  it("no column of names at all → AI is needed (and only then)", () => {
    expect(readGuestSheet([["a", "b"], [1, 2], [3, 4]]).needsAI).toBe(true);
    expect(readGuestSheet([["דנה כהן", "050-1234567"], ["יוסי לוי", "052-7654321"]]).needsAI).toBe(false);
  });
});

describe("a Hebrew CSV, however Excel saved it", () => {
  const text = "שם,טלפון,כמות\nדנה כהן,050-1234567,2\n";
  const cp1255 = Uint8Array.from([...text].map(ch => { const c = ch.codePointAt(0); return c >= 0x5d0 && c <= 0x5ea ? 0xe0 + (c - 0x5d0) : c; }));
  for (const [what, bytes] of [
    ["UTF-8 with a BOM", new TextEncoder().encode("﻿" + text)],
    ["UTF-8 without a BOM", new TextEncoder().encode(text)],
    ["windows-1255", cp1255],
  ]) {
    it(what, () => {
      const res = readGuestSheet(sheetRowsFromBuffer(bytes, XLSX));
      expect(res.rows).toEqual([{ name: "דנה כהן", phone: "0501234567", count: 2, companions: [] }]);
    });
  }
});
