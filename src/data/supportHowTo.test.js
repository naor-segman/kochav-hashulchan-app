import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { HOW_TO } from "./supportHowTo.js";
import { SELF_SERVE } from "./supportBotFacts.js";
import { readHelpFaq } from "../../qa/lib/helpFaq.mjs";
import { placeText } from "../utils/groupPrefs.js";
import { COMPANY } from "./company.js";

/* Owner, 31.12: "והיא מתעדכנת כל הזמן?… ולא לסבך את האנשים עוד יותר". Every
 * name in "quotes" that מיקה tells a customer to look for must be written in
 * the app today. Rename a button and this fails, with the old name, until her
 * list is updated — the one thing that kept her from drifting silently. */
const SOURCES = ["src/data/supportHowTo.js", "src/data/supportBotFacts.js", "src/screens/HelpScreen.jsx"];
const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return p === join("src", "admin") ? [] : files(p);
  return /\.jsx?$/.test(n) && !/\.test\.jsx?$/.test(n) && !SOURCES.includes(p) ? [p] : [];
});
// Comments quote old names ("was called X") — they are not on the screen.
const code = files("src").map((p) => readFileSync(p, "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1").replace(/\\"/g, '"')).join("\n");
const names = (rows) => rows.flatMap(({ q, a }) => [...a.matchAll(/"([^"]+)"/g)].map((m) => ({ q, name: m[1] })));
// Put together while running, by the same code that shows them — and one
// greeting that is an example of what a host may write, not a button.
const COMPOSED = [placeText({ kind: "dj", want: "far" }), placeText({ kind: "stage", want: "far" }), `נבנה עם ${COMPANY.name}`, "משפחת כהן, מחכים לכם! 🎉"];
const missing = (rows) => names(rows).filter(({ name }) => !code.includes(name) && !COMPOSED.includes(name)).map(({ q, name }) => `${q} → "${name}"`);

describe("every button and screen מיקה names exists in the app (196)", () => {
  it("in the how-to list", () => {
    expect(names(HOW_TO).length).toBeGreaterThan(150);
    expect(missing(HOW_TO)).toEqual([]);
  });
  it("in the self-service list and the help page", () => {
    expect(missing(SELF_SERVE)).toEqual([]);
    expect(missing(readHelpFaq())).toEqual([]);
  });
  it("the check sees a name that is gone, and is not fooled by a comment", () => {
    expect(missing([{ q: "x", a: 'לוחצים "כפתור שלא קיים בכלל"' }])).toHaveLength(1);
    expect(code).not.toContain("מופיע מאוד לא ברור, מאוד בקטן");   // quoted in HelpBuddy's comment only
  });
  it("an answer is short enough to be passed on whole, and no question is there twice", () => {
    expect(HOW_TO.filter((x) => x.a.length > 420).map((x) => x.q)).toEqual([]);
    expect(new Set(HOW_TO.map((x) => x.q)).size).toBe(HOW_TO.length);
  });
});
