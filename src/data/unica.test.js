import { describe, it, expect } from "vitest";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { UNICA, UNICA_MOMENTS, UNICA_LINK_LABEL, unicaHref } from "./unica.js";
import { COMPANY } from "./company.js";

/* 175 — the data behind the Unica cards. */

const allText = JSON.stringify({ UNICA, UNICA_MOMENTS, UNICA_LINK_LABEL });

describe("Unica content (175)", () => {
  it("every photo a moment names is in public/, as a small webp", () => {
    for (const m of Object.values(UNICA_MOMENTS)) {
      const p = UNICA.photos[m.photo];
      expect(p, m.photo).toBeTruthy();
      expect(p.src).toMatch(/^\/unica\/[a-z]+\.webp$/);
      expect(p.alt.length).toBeGreaterThan(5);
      const file = join(process.cwd(), "public", p.src);
      expect(existsSync(file), file).toBe(true);
      expect(statSync(file).size).toBeLessThan(40_000);
    }
  });

  it("at most two links on a card, each with a label and an href", () => {
    for (const [k, m] of Object.entries(UNICA_MOMENTS)) {
      expect(m.links.length, k).toBeGreaterThan(0);
      expect(m.links.length, k).toBeLessThanOrEqual(2);
      for (const l of m.links) { expect(UNICA_LINK_LABEL[l]).toBeTruthy(); expect(unicaHref(l)).toMatch(/^https:\/\//); }
    }
  });

  it("the name is never transliterated, and no figure is claimed", () => {
    expect(allText).not.toMatch(/יוניקה/);
    // "600+ אירועים" is the other site's claim; this product repeats none.
    expect(allText).not.toMatch(/\d+\s*\+|\d+%|\d{3,}\s*(אירועים|לקוחות)/);
  });

  it("WhatsApp: the published number, the first line written, with or without a date", () => {
    const plain = new URL(unicaHref("whatsapp"));
    expect(plain.pathname).toBe("/972503979268");
    expect(plain.searchParams.get("text")).toMatch(new RegExp(`^היי, הגעתי מ-${COMPANY.name}`));
    const dated = new URL(unicaHref("whatsapp", { dateText: "1 ביוני 2027" }));
    expect(dated.searchParams.get("text")).toContain("אירוע ב-1 ביוני 2027");
  });
});
