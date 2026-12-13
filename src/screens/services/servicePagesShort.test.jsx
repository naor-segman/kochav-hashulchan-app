// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { render } from "../../test/dom.js";

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));

/* 173 (owner 7.12): "יותר נגיש, פחות מלל, יותר תמונות" — and 174: "להבליט
 * את היתרונות שלנו: סידורי הושבה אוטומטיים, רשימות אורחים מהטלפון, ולציין
 * איפה ה-AI עובד".
 *
 * Before 173 the six pages carried 450–613 words and one to five pictures
 * (qa/servicePagesCopy.mjs, in a browser). The budget below is what keeps them
 * short: a page that grows back past it fails here, not in a review. The
 * browser harness measures the same thing as a reader sees it; this is the
 * fast guard. */
const WORD_BUDGET = 300;
const MIN_PICTURES = 3;

const PAGES = {
  seating:     "./SeatingServiceScreen.jsx",
  "event-site": "./EventSiteServiceScreen.jsx",
  planning:    "./PlanningServiceScreen.jsx",
  rsvp:        "./RsvpServiceScreen.jsx",
  "event-day": "./EventDayServiceScreen.jsx",
  gifts:       "./GiftsServiceScreen.jsx",
};
const words = (t) => t.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
/* Each rendered <img src> must be a file the site actually serves. */
const served = (src) => existsSync(`public${src}`);   // run from the repo root, like ProductShot.test

describe("service pages: short, and shown rather than told (173)", () => {
  for (const [name, file] of Object.entries(PAGES)) {
    it(`${name}: ≤ ${WORD_BUDGET} words, ≥ ${MIN_PICTURES} product pictures, every picture served`, async () => {
      const { default: Page } = await import(file);
      const { container } = render(<MemoryRouter><Page /></MemoryRouter>);
      const main = container.querySelector("main");
      expect(words(main.textContent), "words").toBeLessThanOrEqual(WORD_BUDGET);
      const pics = [...main.querySelectorAll("img, video")];
      expect(pics.length, "pictures").toBeGreaterThanOrEqual(MIN_PICTURES);
      for (const img of main.querySelectorAll("img")) {
        expect(served(img.getAttribute("src")), img.getAttribute("src")).toBe(true);
        expect((img.getAttribute("alt") || "").length, img.getAttribute("src")).toBeGreaterThan(10);
      }
    });
  }

  /* Owner 13.12: "להחזיר שורה הומוריסטית אחת לכל דף?" — yes. One per page,
     the setup right above the steps heading; not zero (the night cut them
     all), not the old four-line lists (the budget above). */
  for (const [name, file] of Object.entries(PAGES)) {
    it(`${name}: exactly one humorous line, right above the steps heading`, async () => {
      const { default: Page } = await import(file);
      const { container } = render(<MemoryRouter><Page /></MemoryRouter>);
      const quips = [...container.querySelectorAll("main .quip")];   // CSS modules are non-scoped in tests
      expect(quips, "quips").toHaveLength(1);
      expect(quips[0].nextElementSibling?.tagName).toBe("H2");
      expect(quips[0].closest("section").querySelector("ol"), "it leads the steps").not.toBeNull();
      expect(words(quips[0].textContent)).toBeLessThanOrEqual(12);
    });
  }

  it("the AI tag sits where AI does the work (164): the map reading on the seating page", async () => {
    const { default: Page } = await import(PAGES.seating);
    const { container } = render(<MemoryRouter><Page /></MemoryRouter>);
    const tagged = [...container.querySelectorAll("h3")].filter(h => /✦ AI/.test(h.textContent));
    expect(tagged.map(h => h.textContent)).toEqual([expect.stringMatching(/^בונים את האולם/)]);
  });
});

describe("the home page leads with the three advantages (174)", () => {
  it("right after the hero: automatic seating, guests from the contacts, AI — each with a served picture", async () => {
    const { default: LandingScreen } = await import("../LandingScreen.jsx");
    const { container } = render(<MemoryRouter><LandingScreen /></MemoryRouter>);
    const sections = [...container.querySelectorAll("main > section")];
    const adv = container.querySelector("#advantages");
    expect(adv).not.toBeNull();
    expect(sections.indexOf(adv)).toBe(1);
    const cards = [...adv.querySelectorAll("li")];
    expect(cards).toHaveLength(3);
    expect(cards[0].textContent).toMatch(/הושבה אוטומטית/);
    expect(cards[1].textContent).toMatch(/אנשי הקשר/);
    expect(cards[2].textContent).toMatch(/✦ AI/);
    for (const c of cards) {
      const img = c.querySelector("img");
      expect(served(img.getAttribute("src")), img.getAttribute("src")).toBe(true);
    }
  });

  it("the contacts card does not promise a one-tap picker on every phone", () => {
    // The direct picker is Chrome on Android only; elsewhere it is the export
    // file (ContactsPicker.jsx). "בלחיצה" / "מכל טלפון" would promise more.
    const src = readFileSync("src/screens/LandingScreen.jsx", "utf8");
    const card = src.slice(src.indexOf("const ADVANTAGES"), src.indexOf("const FEELINGS"));
    expect(card).not.toMatch(/בלחיצה אחת מאנשי|מכל טלפון/);
  });
});
