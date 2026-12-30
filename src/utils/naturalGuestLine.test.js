import { describe, it, expect } from "vitest";
import { parseGuestList } from "./parseGuestList.js";
import { looksUnsure } from "./naturalGuestLine.js";

/* 154 (owner, 8.12): "אריאל ישראל בא עם מיכאל ואודליה" became one guest
 * named the whole sentence. The ways people write "who comes with whom",
 * each read as: the main name, how many seats, and the companions' names. */
const one = (t) => { const r = parseGuestList(t)[0]; return [r.name, r.count || 1, r.companions || []]; };

describe("free-text companions (154)", () => {
  it.each([
    ["אריאל ישראל בא עם מיכאל ואודליה",  ["אריאל ישראל", 3, ["מיכאל", "אודליה"]]],
    ["אריאל ישראל באה עם מיכאל",         ["אריאל ישראל", 2, ["מיכאל"]]],
    ["אריאל ישראל מגיעים עם מיכאל, אודליה ונועה", ["אריאל ישראל", 4, ["מיכאל", "אודליה", "נועה"]]],
    ["אריאל ישראל עם מיכאל ואודליה",      ["אריאל ישראל", 3, ["מיכאל", "אודליה"]]],
    ["אריאל ישראל יחד עם דנה כהן",        ["אריאל ישראל", 2, ["דנה כהן"]]],
    ["אריאל ישראל בליווי דנה",            ["אריאל ישראל", 2, ["דנה"]]],
    ["אריאל ישראל עם אשתו",              ["אריאל ישראל", 2, ["אשתו"]]],
    ["אריאל ישראל מגיעה עם שני ילדים",     ["אריאל ישראל", 3, []]],
    ["אריאל ישראל עם 2 חברים",            ["אריאל ישראל", 3, []]],
  ])("%s", (t, want) => expect(one(t)).toEqual(want));
});

describe("how many more (154)", () => {
  it.each([
    ["אריאל ישראל ועוד 2",              ["אריאל ישראל", 3, []]],
    ["אריאל ישראל ועוד שניים",           ["אריאל ישראל", 3, []]],
    ["אריאל ישראל ועוד אחת",            ["אריאל ישראל", 2, []]],
    ["אריאל ישראל + עוד 3 אנשים",        ["אריאל ישראל", 4, []]],
    ["אריאל ישראל ומשפחה 4",            ["אריאל ישראל", 4, []]],
    ["אריאל ישראל + משפחה של 5",         ["אריאל ישראל", 5, []]],
    ["אריאל ישראל ומשפחה ארבעה",        ["אריאל ישראל", 4, []]],
    ["אריאל ישראל זוג",                 ["אריאל ישראל", 2, []]],
    ["אריאל ישראל (זוג)",               ["אריאל ישראל", 2, []]],
    ["אריאל ישראל - זוג",               ["אריאל ישראל", 2, []]],
  ])("%s", (t, want) => expect(one(t)).toEqual(want));
});

describe("relations and couples (154)", () => {
  it.each([
    ["אריאל ישראל ואשתו",               ["אריאל ישראל", 2, ["אשתו"]]],
    ["דנה כהן ובעלה",                   ["דנה כהן", 2, ["בעלה"]]],
    ["דנה כהן ובן זוגה",                ["דנה כהן", 2, ["בן זוגה"]]],
    ["אריאל ישראל והחבר",               ["אריאל ישראל", 2, ["החבר"]]],
    ["אריאל ישראל ובעלה והוריו",        ["אריאל ישראל", 4, ["בעלה", "הורה", "הורה"]]],
    ["אריאל ומיכל ישראל",               ["אריאל ישראל", 2, ["מיכל ישראל"]]],
    ["אריאל ישראל ומיכל",               ["אריאל ישראל", 2, ["מיכל"]]],
  ])("%s", (t, want) => expect(one(t)).toEqual(want));

  it("a phone anywhere on the line still comes off first", () => {
    expect(parseGuestList("אריאל ישראל 0521234567 בא עם מיכאל")[0])
      .toMatchObject({ name: "אריאל ישראל", phone: "0521234567", count: 2, companions: ["מיכאל"] });
  });
});

describe("what must NOT be split (154)", () => {
  it.each([
    ["דוד וייס",          ["דוד וייס", 1, []]],          // Weiss
    ["דוד כהן ווייס",      ["דוד כהן ווייס", 1, []]],
    ["רונית ורד כהן",      ["רונית ורד כהן", 1, []]],     // "ורד" is Vered — never "and רד"
    ["דנה בן זוג",         ["דנה בן זוג", 1, []]],         // "בן זוג" is not "זוג"
    ["משפחת כהן 4",        ["משפחת כהן", 4, []]],
    ["דנה + בן זוג",       ["דנה", 2, [""]]],              // the old path, unchanged
  ])("%s", (t, want) => expect(one(t)).toEqual(want));
});

describe("what the rules cannot settle is flagged, not guessed (154)", () => {
  it.each([
    ["אריאל ישראל עם הילדים", true],
    ["אריאל ישראל ומשפחה", true],
    ["אריאל ישראל והילדים", true],
    // Was "דנה ויוסי" → flagged. The owner settled it 22.12 (195.1): two first
    // names joined by ו are two people — see parseGuestList.corpus195.test.js.
    // What is still asked is the ו-NAME: Vered, or "and רד"?
    ["רונית ורד", true],
    ["אריאל ישראל", false],
    ["משפחת כהן", false],
    ["דוד וייס", false],
  ])("%s → unsure %s", (t, want) => expect(looksUnsure(parseGuestList(t)[0].name)).toBe(want));
});

describe("review 8.12 — names that looked like numbers or like 'and'", () => {
  const row = (l) => { const r = parseGuestList(l)[0]; return { name: r.name, count: r.count, companions: r.companions ?? [] }; };
  it("'שני' alone is a name (Shani), not two", () => {
    expect(row("דוד לוי + שני")).toEqual({ name: "דוד לוי", count: 2, companions: ["שני"] });
    expect(row("דוד לוי עם שני")).toEqual({ name: "דוד לוי", count: 2, companions: ["שני"] });
    expect(row("דוד לוי + שני כהן")).toEqual({ name: "דוד לוי", count: 2, companions: ["שני כהן"] });
  });
  it("'שני' before a noun still counts", () => {
    expect(row("דוד לוי עם עוד שני אנשים")).toMatchObject({ name: "דוד לוי", count: 3 });
    expect(row("דוד לוי ועוד שתי בנות")).toMatchObject({ name: "דוד לוי", count: 3 });
  });
  it("a surname that starts with ו is not 'and'", () => {
    for (const l of ["רונית לוי וקנין", "חיים דוד וענונו", "שרה כהן ויסמן", "אבי משה ואזנה"]) {
      expect(row(l), l).toMatchObject({ name: l, companions: [] });
    }
    // …and a real companion still splits.
    expect(row("רונית לוי ויוסי")).toMatchObject({ name: "רונית לוי", count: 2, companions: ["יוסי"] });
  });
});

describe("owner's decisions 29.12 (195 q1–q3)", () => {
  const row = (l) => { const r = parseGuestList(l)[0]; return { name: r.name, count: r.count || 1, companions: r.companions ?? [] }; };
  it("'דניאל ואודליה +1' is three seats: him, her and one more", () => {
    expect(row("דניאל ואודליה +1")).toEqual({ name: "דניאל", count: 3, companions: ["אודליה"] });
  });
  it("a ו before a first name joins a second person", () => {
    expect(row("דניאל ואודליה")).toEqual({ name: "דניאל", count: 2, companions: ["אודליה"] });
  });
  it("'דניאל ונוס' (Venus, a surname) is ONE guest, not flagged", () => {
    expect(row("דניאל ונוס")).toEqual({ name: "דניאל ונוס", count: 1, companions: [] });
    expect(looksUnsure("דניאל ונוס")).toBe(false);
    for (const l of ["שרה ועקנין", "יוסי ואנונו", "רחל ורסנו", "גיל ויזנר", "מאיה וינטר"]) {
      expect(row(l), l).toEqual({ name: l, count: 1, companions: [] });
    }
  });
  it("'ונוס' is matched as a whole word only — 'ונוספים' is not a surname", () => {
    // (what "ונוספים" itself should become is a separate question; here it
    // only must not be swallowed into the name as if it were "ונוס").
    expect(row("דוד ונוספים").name).not.toBe("דוד ונוספים");
  });
  it("'כהן, דוד' and 'רונית ורד' stay one guest and flagged", () => {
    expect(row("כהן, דוד")).toEqual({ name: "כהן דוד", count: 1, companions: [] });
    expect(row("רונית ורד")).toEqual({ name: "רונית ורד", count: 1, companions: [] });
    expect(looksUnsure("רונית ורד")).toBe(true);
  });
});
