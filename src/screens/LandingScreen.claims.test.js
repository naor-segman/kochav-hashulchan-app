import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/* 192 MP-04 — the home page's RSVP part promised answering by a button inside
 * WhatsApp, and an automatic second round, with no "בחבילות": a free host
 * expected buttons in WhatsApp. Both are sold in the packages and not built
 * (WORKPLAN 29, 47–51); the free tier is a link. Whatever mentions them on the
 * home page says "בחבילות" first. */
const src = readFileSync("src/screens/LandingScreen.jsx", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const strings = [...src.matchAll(/"([^"\n]*[֐-׿][^"\n]*)"/g)].map(m => m[1]);
const PACKAGED = /כפתור בתוך הוואטסאפ|בלחיצה על כפתור|בלי לצאת מהוואטסאפ|סבב נוסף/;

describe("the home page sells only what each tier does (192 MP-04)", () => {
  it("finds the RSVP part's copy (the scan works)", () => {
    expect(strings.some(s => s.includes("מי אישר, מי סירב"))).toBe(true);
  });
  it("a WhatsApp button or a second round is said only with 'בחבילות'", () => {
    const bare = strings.filter(s => PACKAGED.test(s) && !/^בחבילות/.test(s));
    expect(bare).toEqual([]);
  });
});
