import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SEO_PAGES } from "../data/seo.js";

/* 192 MP-14 — the help page described a start flow that no longer exists
 * ("בחרו את סוג האירוע … והזינו שם"); the form asks for the names and builds
 * the event's name itself. And the tab said "שאלות נפוצות" over a page whose
 * h1 is "מרכז עזרה". */
const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
const start = readFileSync("src/screens/StartScreen.jsx", "utf8");

describe("the help page matches the start form (192 MP-14)", () => {
  it("the first answer is about the names, and does not ask to type a name or pick the type first", () => {
    const a = help.match(/q: "איך יוצרים אירוע חדש\?",\s*(?:\/\/.*\n\s*)*a: "((?:[^"\\\n]|\\.)*)"/)?.[1] ?? "";
    expect(a).toMatch(/השמות/);
    expect(a).toMatch(/נבנה לבד/);
    expect(a).not.toMatch(/בחרו את סוג האירוע|והזינו שם/);
  });
  it("…which is what the form really does: names, a type that can change later", () => {
    expect(start).toMatch(/שם ראשון/);
    expect(start).toMatch(/אפשר לשנות בכל רגע/);
  });
  it("the tab's title is the page's h1", () => {
    const h1 = help.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1];
    const entry = (Array.isArray(SEO_PAGES) ? SEO_PAGES : Object.values(SEO_PAGES)).find(p => p.path === "/help");
    expect(h1).toBeTruthy();
    expect(entry?.title).toBe(h1);
  });
});
