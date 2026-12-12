import { describe, it, expect } from "vitest";
import {
  buildImportRows, editImportRow, removeImportRow,
  importSummary, readyImportRows, existingKeysOf, IMPORT_WARNINGS,
} from "./importReview.js";
import { parseGuestList } from "./parseGuestList.js";

// The review screen is what makes an imperfect parser safe. These pin the rules
// it runs on, so the screen can be changed without the rules moving with it.

const guest = (name, phone = "") => ({ id: name, name, phone, count: 1 });

describe("buildImportRows", () => {
  it("gives every row a stable id, not its index", () => {
    // Keying on the index means that after deleting row 1, editing "row 3"
    // edits a different person than the one under the host's finger.
    const rows = buildImportRows(parseGuestList("דנה\nיוסי\nמיכל"));
    expect(new Set(rows.map(r => r.id)).size).toBe(3);
    const left = removeImportRow(rows, rows[0].id);
    expect(left.map(r => r.name)).toEqual(["יוסי", "מיכל"]);
    expect(left[1].id).toBe(rows[2].id);          // מיכל keeps her id
  });

  it("carries name, phone, seats and companions through", () => {
    const [row] = buildImportRows(parseGuestList("דנה כהן 0501234567 +2 (יוסי, מיכל)"));
    expect(row).toMatchObject({
      name: "דנה כהן", phone: "0501234567", count: 3, companions: ["יוסי", "מיכל"],
    });
  });

  it("survives junk without throwing", () => {
    expect(buildImportRows(null)).toEqual([]);
    expect(buildImportRows([{}])[0]).toMatchObject({ name: "", phone: "", count: 1 });
  });
});

describe("the warnings", () => {
  it("flags a guest who is already in the list, by phone OR by name", () => {
    // The second paste of the same WhatsApp thread must not double everybody.
    const existing = [guest("דנה כהן", "050-123-4567")];
    const byPhone = buildImportRows(parseGuestList("דנה אחרת 0501234567"), existing);
    const byName  = buildImportRows(parseGuestList("דנה כהן"), existing);
    expect(byPhone[0].warnings).toContain("duplicate");
    expect(byName[0].warnings).toContain("duplicate");
  });

  it("does not flag someone genuinely new", () => {
    const rows = buildImportRows(parseGuestList("אבי ברק 0529876543"), [guest("דנה כהן", "0501234567")]);
    expect(rows[0].warnings).not.toContain("duplicate");
  });

  it("flags seats that have no names behind them", () => {
    // "+2" with no names is three seats and one person we can print a card for.
    const [row] = buildImportRows(parseGuestList("משפחת כהן +2"));
    expect(row.warnings).toContain("missingNames");
  });

  it("does NOT flag a row whose names are all there", () => {
    const [row] = buildImportRows(parseGuestList("משפחת כהן +2 (יוסי, מיכל)"));
    expect(row.warnings).not.toContain("missingNames");
  });

  it("treats a missing phone as information, not as a problem", () => {
    // Half of any real list has no phone. Painting two hundred rows amber for
    // it would make the colour mean nothing on the rows that matter.
    const [row] = buildImportRows(parseGuestList("דנה כהן"));
    expect(row.warnings).toContain("noPhone");
    expect(IMPORT_WARNINGS.noPhone.tone).toBe("info");
    expect(importSummary([row]).flagged).toBe(0);
  });
});

describe("editing a row", () => {
  const base = () => buildImportRows(parseGuestList("משפחת כהן +3 (יוסי, מיכל)"));

  it("fixing the name clears nothing else", () => {
    const rows = editImportRow(base(), "imp-0", { name: "משפחת לוי" });
    expect(rows[0]).toMatchObject({ name: "משפחת לוי", count: 4, companions: ["יוסי", "מיכל"] });
  });

  it("normalises a phone the host types by hand", () => {
    expect(editImportRow(base(), "imp-0", { phone: "050-123-4567" })[0].phone).toBe("0501234567");
  });

  it("lowering the seats TRIMS the names, and says so by doing it in front of them", () => {
    const rows = editImportRow(base(), "imp-0", { count: 2 });
    expect(rows[0].count).toBe(2);
    expect(rows[0].companions).toEqual(["יוסי"]);
  });

  it("adding a name adds a seat — the host should not have to say it twice", () => {
    const rows = editImportRow(base(), "imp-0", { companions: ["יוסי", "מיכל", "גיל", "נועה"] });
    expect(rows[0].count).toBe(5);
    expect(rows[0].companions).toHaveLength(4);
  });

  it("never lets companions outgrow the seats", () => {
    for (const patch of [{ count: 1 }, { count: 2 }, { companions: ["א", "ב", "ג"] }]) {
      const [row] = editImportRow(base(), "imp-0", patch);
      expect(row.companions.length).toBeLessThanOrEqual(row.count - 1);
    }
  });

  it("clamps a nonsense seat count instead of storing it", () => {
    expect(editImportRow(base(), "imp-0", { count: 0 })[0].count).toBe(1);
    expect(editImportRow(base(), "imp-0", { count: 900 })[0].count).toBe(50);
    expect(editImportRow(base(), "imp-0", { count: "לא מספר" })[0].count).toBe(1);
  });

  it("re-derives the warnings after every edit", () => {
    // Filling in the missing name must make the flag go away, or the host
    // fixes the row and the screen keeps telling them it is broken.
    const rows = editImportRow(base(), "imp-0", { companions: ["יוסי", "מיכל", "גיל"] });
    expect(rows[0].warnings).not.toContain("missingNames");
  });

  it("leaves every other row alone", () => {
    const rows = buildImportRows(parseGuestList("דנה\nיוסי"));
    const out  = editImportRow(rows, "imp-0", { name: "שונה" });
    expect(out[1]).toEqual(rows[1]);
  });
});

describe("the summary on the confirm button", () => {
  it("counts rows and SEATS separately", () => {
    // They differ the moment one line says "+2", and the seats are what the
    // tables have to hold.
    const rows = buildImportRows(parseGuestList("דנה +2\nיוסי 0501234567"));
    expect(importSummary(rows)).toMatchObject({ rows: 2, seats: 4, withPhone: 1 });
  });

  it("counts only the loud warnings as flagged — missing companion names are counted apart (192, G-16)", () => {
    // Since 192 a row with seats and no names is not "flagged": a spreadsheet
    // has a count column and almost never the names, and 62 of 94 rows went
    // amber. It has its own quiet count.
    const rows = buildImportRows(parseGuestList("משפחת כהן +2\nדנה כהן\nדנה כהן 0501234567"));
    expect(importSummary(rows)).toMatchObject({ flagged: 1, missingNames: 1, duplicates: 1 });   // the repeat; not noPhone
    expect(IMPORT_WARNINGS.missingNames.tone).toBe("names");
  });

  it("is safe on an empty list", () => {
    expect(importSummary([])).toEqual({ rows: 0, seats: 0, withPhone: 0, flagged: 0, missingNames: 0, duplicates: 0 });
  });
});

describe("readyImportRows", () => {
  it("drops a row the host blanked out rather than importing an empty guest", () => {
    const rows = editImportRow(buildImportRows(parseGuestList("דנה\nיוסי")), "imp-0", { name: "   " });
    expect(readyImportRows(rows).map(r => r.name)).toEqual(["יוסי"]);
  });

  it("skipDuplicates leaves out who is already on the list, and a repeat within the import (192, G-04)", () => {
    const existing = [{ id: "g1", name: "דנה כהן", phone: "0501234567" }];
    const rows = buildImportRows(parseGuestList("דנה כהן\nיוסי לוי\nרון 052-1111111\nרונן 0521111111"), existing);
    expect(readyImportRows(rows, { skipDuplicates: true }).map(r => r.name)).toEqual(["יוסי לוי", "רון"]);
    expect(readyImportRows(rows).map(r => r.name)).toEqual(["דנה כהן", "יוסי לוי", "רון", "רונן"]);
  });
});

describe("existingKeysOf", () => {
  it("matches a phone however it was punctuated", () => {
    const keys = existingKeysOf([{ name: "דנה", phone: "050-123-4567" }]);
    expect(keys.phones.has("0501234567")).toBe(true);
  });

  it("ignores case and extra spaces in a name", () => {
    const keys = existingKeysOf([{ name: "  Dana   Cohen " }]);
    expect(keys.names.has("dana cohen")).toBe(true);
  });
});

// parseGuestList de-dupes on `name|phone` deliberately — spouses share a
// household line — so the one shape it lets through is the same person once
// bare and once with a number, which is exactly what a WhatsApp export produces
// for an unsaved versus a saved contact. That arrived at the review screen with
// no warning at all, and both rows became guests: a phantom person and a
// phantom seat in the count the caterer is given.
describe("duplicates INSIDE one paste, not just against the existing list", () => {
  const parsed = [
    { name: "דוד לוי",  phone: "" },
    { name: "רונית כהן", phone: "0501111111" },
    { name: "דוד לוי",  phone: "0502222222" },
  ];

  it("flags the second occurrence and leaves the first clean", () => {
    const rows = buildImportRows(parsed, []);
    expect(rows[0].warnings).not.toContain("duplicate");
    expect(rows[1].warnings).not.toContain("duplicate");
    expect(rows[2].warnings).toContain("duplicate");
  });

  it("flags a repeated phone even when the names differ", () => {
    const rows = buildImportRows([
      { name: "משפחת כהן", phone: "050-111-1111" },
      { name: "יוסי כהן",  phone: "0501111111" },
    ], []);
    expect(rows[0].warnings).not.toContain("duplicate");
    expect(rows[1].warnings).toContain("duplicate");
  });

  it("still flags against guests already in the event", () => {
    const rows = buildImportRows([{ name: "דוד לוי", phone: "" }],
                                 [{ id: "g1", name: "דוד לוי", phone: "" }]);
    expect(rows[0].warnings).toContain("duplicate");
  });

  // Removing the FIRST of two identical rows must clear the flag from the one
  // that remains, or the host is left staring at a duplicate warning on the
  // only copy there is.
  it("clears the flag when the row it duplicated is removed", () => {
    const rows = buildImportRows(parsed, []);
    expect(rows[2].warnings).toContain("duplicate");
    const after = removeImportRow(rows, rows[0].id, []);
    expect(after).toHaveLength(2);
    expect(after.find(r => r.name === "דוד לוי").warnings).not.toContain("duplicate");
  });

  // And the other direction: an edit can create a duplicate that did not exist.
  it("raises the flag when an edit makes two rows the same", () => {
    const rows = buildImportRows(parsed.slice(0, 2), []);
    const after = editImportRow(rows, rows[1].id, { name: "דוד לוי" }, []);
    expect(after[1].warnings).toContain("duplicate");
    const back = editImportRow(after, after[1].id, { name: "רונית כהן" }, []);
    expect(back[1].warnings).not.toContain("duplicate");
  });
});

describe("a partner placeholder asks for the name (fifth review 30.9)", () => {
  it("flags missingNames when the only companion name is empty", () => {
    const [row] = buildImportRows([{ name: "יוסי", phone: "0501234567", count: 2, companions: [""] }]);
    expect(row.warnings).toContain("missingNames");
  });
});

// Sixth review 30.9 (סב90c): a name typed after an empty partner slot was shown
// and counted as typed, then cut off by the import.
describe("an empty slot before a name is a seat", () => {
  it("\", רון, נועה\" on a partner-placeholder row imports נועה, four seats", () => {
    const rows = buildImportRows(parseGuestList("דנה (בן/בת זוג, רון)"));
    expect(rows[0].count).toBe(3);
    const edited = editImportRow(rows, rows[0].id, { companionsText: ", רון, נועה" });
    const [ready] = readyImportRows(edited);
    expect(ready.companions).toContain("נועה");
    expect(ready.count).toBe(4);
    expect(importSummary(edited).seats).toBe(4);
  });
  it("a trailing comma while typing is not a chair", () => {
    const rows = buildImportRows(parseGuestList("דנה +1 (רון)"));
    const edited = editImportRow(rows, rows[0].id, { companionsText: "רון, " });
    expect(edited[0].count).toBe(2);
  });
});

// סב91 (1.10): the parser keeps a second phone in `notes`; the review rows and
// the guest built from them dropped it on the way.
import { readFileSync as __read } from "node:fs";
describe("a second phone survives the import (סב91)", () => {
  it("buildImportRows carries notes", async () => {
    const { parseGuestList } = await import("./parseGuestList.js");
    const parsed = parseGuestList("דנה כהן\t050-1234567, 052-7654321");
    const [row] = buildImportRows(parsed);
    expect(row.phone.replace(/\D/g, "")).toBe("0501234567");
    expect(row.notes).toMatch(/052-?7654321/);
  });
  it("the guest manager writes the row's notes onto the guest", () => {
    expect(__read("src/screens/GuestManagerScreen.jsx", "utf8")).toMatch(/notes: r\.notes \|\| ""/);
  });
});

// 153 — a spreadsheet row carries its own side and group through the review;
// a pasted row has neither and takes the panel's.
describe("buildImportRows — side and group from a spreadsheet", () => {
  it("keeps a row's own side and group, and adds none to a pasted row", () => {
    const rows = buildImportRows([
      { name: "דנה כהן", phone: "", side: "bride", group: "צבא" },
      { name: "יוסי לוי", phone: "" },
      { name: "רון", phone: "", side: "nonsense", group: "" },
    ]);
    expect(rows[0]).toMatchObject({ side: "bride", group: "צבא" });
    expect("side" in rows[1] || "group" in rows[1]).toBe(false);
    expect("side" in rows[2] || "group" in rows[2]).toBe(false);
    expect(readyImportRows(rows)[0]).toMatchObject({ side: "bride", group: "צבא" });
  });
});

// Owner 11.12 — "הדודה רוחמה" listed by the mother in the shared table as
// coming WITH someone, and again on her own in the couple's Excel.
describe("duplicates against the people coming with a guest", () => {
  const existing = [{ id: "g1", name: "משפחת כהן", phone: "0501111111", count: 3, companions: ["רוחמה לוי", "מיכל"] }];
  it("a full name already listed as someone's companion is flagged; a first name alone is not", () => {
    const rows = buildImportRows([{ name: "רוחמה לוי", phone: "" }, { name: "מיכל", phone: "" }], existing);
    expect(rows[0].warnings).toContain("maybeListed");
    expect(rows[1].warnings).not.toContain("maybeListed");
    expect(rows[1].warnings).not.toContain("duplicate");
  });
  it("this row's companion already listed on their own is flagged", () => {
    const rows = buildImportRows([{ name: "יוסי לוי", phone: "", count: 2, companions: ["משפחת כהן"] }], existing);
    expect(rows[0].warnings).toContain("maybeListed");
  });
  it("the same main name or phone is still the plain duplicate", () => {
    const rows = buildImportRows([{ name: "משפחת כהן", phone: "" }, { name: "אחר", phone: "050-1111111" }], existing);
    expect(rows.map(r => r.warnings.includes("duplicate"))).toEqual([true, true]);
  });
});
