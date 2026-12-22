import { describe, it, expect } from "vitest";
import { parseGuestList } from "./parseGuestList.js";
import { buildImportRows, editImportRow, isFlagged } from "./importReview.js";
import { readGuestSheet } from "./guestSheetImport.js";
import { PASTE_CORPUS } from "./pasteCorpus195.js";

/* 195.1 (owner, 22.12): "דניאל ואודליה" pasted as free text was one guest
 * called "דניאל ואודליה" with one seat. Every line of the corpus — the main
 * name, who comes with them, the seats, the phone — and the "בדקו" flag only
 * where the line really could be read two ways. Before the fix: 89 of the 204
 * lines (44%); the first 119 alone, 62 (52%). Two rounds written after the
 * fix and not tuned to: 43 of 48, then 28 of 30 — their misses fixed since.
 * `node qa/pasteCorpus.mjs` prints the score and every miss. */
const shape = (rows) => rows.map(r => ({ name: r.name, count: r.count || 1, companions: r.companions || [], phone: r.phone || "" }));
const flagged = (rows) => buildImportRows(rows, []).some(r => r.warnings.includes("unsure"));

describe("free-text paste corpus (195.1)", () => {
  it.each(PASTE_CORPUS.map(c => [c.line, c]))("%s", (_, c) => {
    const parsed = parseGuestList(c.line);
    expect(shape(parsed)).toEqual(c.rows);
    expect(flagged(parsed)).toBe(!!c.unsure);
  });

  it("the corpus is the size the report quotes", () => {
    expect(PASTE_CORPUS.length).toBeGreaterThanOrEqual(80);
  });
});

describe("the parser's doubt reaches the review, and an edit answers it (195.1)", () => {
  it("'כהן, דוד' is flagged although its name alone looks ordinary", () => {
    const rows = buildImportRows(parseGuestList("כהן, דוד"), []);
    expect(rows[0].name).toBe("כהן דוד");
    expect(rows[0].warnings).toContain("unsure");
    expect(isFlagged(rows[0])).toBe(true);
  });

  it("renaming the row clears the flag", () => {
    const rows = buildImportRows(parseGuestList("כהן, דוד"), []);
    const next = editImportRow(rows, rows[0].id, { name: "דוד כהן" });
    expect(next[0].warnings).not.toContain("unsure");
    expect(next[0].unsure).toBeUndefined();
  });

  it("a plain line still produces exactly { name, phone }", () => {
    expect(Object.keys(parseGuestList("דוד לוי")[0])).toEqual(["name", "phone"]);
  });
});

describe("a spreadsheet name cell holding a couple (195.1)", () => {
  const sheet = (rows) => readGuestSheet([["שם מלא", "טלפון", "כמה אנשים", "שמות המצטרפים"], ...rows], {}).rows;

  it("splits the couple, and a partner typed in both columns is one seat", () => {
    const [r] = sheet([["דניאל ואודליה", "0501234567", "2", "אודליה"]]);
    expect(r).toMatchObject({ name: "דניאל", phone: "0501234567", count: 2, companions: ["אודליה"] });
  });

  it("the count column still decides when it says more", () => {
    const [r] = sheet([["דני ומיכל כהן", "", "4", ""]]);
    expect(r).toMatchObject({ name: "דני כהן", count: 4, companions: ["מיכל כהן"] });
  });
});
