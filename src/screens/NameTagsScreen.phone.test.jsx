// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen, fireEvent } from "../test/dom.js";

vi.mock("../utils/sitePhotos.js", () => ({ uploadSitePhoto: vi.fn(), deleteSitePhoto: vi.fn() }));
import NameTagsScreen from "./NameTagsScreen.jsx";

/* 192 — name tags on a phone. */
const seated = [...Array(6)].map((_, i) => ({ id: "s" + i, name: "משובץ " + i, count: 1, rsvp: "confirmed" }));
const pending = [...Array(4)].map((_, i) => ({ id: "p" + i, name: "ממתין " + i, count: 1, rsvp: "pending" }));
const EV = {
  id: "e1", name: "החתונה",
  guests: [...seated, ...pending],
  tables: [
    { id: "t1", name: "שולחן 1", capacity: 10 },
    { id: "t2", name: "שולחן 2", capacity: 10 },
    { id: "tr", name: "רזרבה 1", capacity: 10, reserve: true },
  ],
  seating: Object.fromEntries(seated.map(g => [g.id, "t1"])),
};
const show = () => render(<NameTagsScreen activeEvent={EV} patchEvent={vi.fn()} showToast={vi.fn()} />);
const pressed = (name) => screen.getByRole("button", { name: new RegExp(name) }).getAttribute("aria-pressed");
const printBtn = () => screen.getByRole("button", { name: /הדפיסו/ });

describe("SI-16 — each kind of card keeps its own audience", () => {
  it("'רק שאישרו' on place cards does not leave table cards with nothing chosen", () => {
    show();
    fireEvent.click(screen.getByText("כרטיס מקום"));
    fireEvent.click(screen.getByRole("button", { name: /רק שאישרו/ }));
    fireEvent.click(screen.getByText("כרטיס שולחן"));
    expect(pressed("שולחנות מאוישים")).toBe("true");
  });
  it("'כל השולחנות' does not turn place cards into every guest", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /כל השולחנות/ }));
    fireEvent.click(screen.getByText("כרטיס מקום"));
    expect(pressed("רק משובצים")).toBe("true");
    expect(printBtn().textContent).toContain("הדפיסו 6 כרטיסים");
  });
});

describe("SI-24 — a reserve table's card", () => {
  it("reads 'רזרבה 1', not 'שולחן רזרבה 1' or a bare big '1'", () => {
    const { container } = show();
    fireEvent.click(screen.getByRole("button", { name: /כל השולחנות/ }));
    const text = container.querySelector("[data-print-preview]").textContent;
    expect(text).not.toContain("שולחן רזרבה");
    expect(text).toContain("רזרבה 1");
  });
});

describe("M-22 — print comes after the design", () => {
  it("the print button follows the 'עיצוב' card in the page", () => {
    show();
    const design = screen.getByText("עיצוב");
    expect(design.compareDocumentPosition(printBtn()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  // Layout is measured by qa/site192.mjs (on screen at the top, middle and
  // bottom of the page, iPhone and 1440). This pins the structure it needs:
  // a bottom-sticky box stays in view only at the END of a box as tall as the
  // pages. The first pass put it after the design card and spanned the pages
  // over two grid rows: 10–20 screens down at 1440, scrolled off on a phone.
  it("the bar shares the controls' column, which stretches to the pages' height", () => {
    const { container } = show();
    const bar = container.querySelector('[data-tour="nametags.print"]');
    const controls = container.querySelector('[data-tour="nametags.design"]');
    expect(bar.parentElement.contains(controls)).toBe(true);
    expect(bar.parentElement.lastElementChild).toBe(bar);
    const css = readFileSync("src/screens/NameTagsScreen.module.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/grid-row:\s*1\s*\/\s*span/);
    expect(css).toMatch(/\.side\s*\{[^}]*align-self:\s*stretch/);
    expect(css).toMatch(/\.printBar\s*\{[^}]*position:\s*sticky[^}]*inset-block-end:\s*0/);
    expect(css).toMatch(/\.printBar\s*\{[^}]*order:\s*1/);
  });
});

describe("AV-08 — a focused colour swatch shows it", () => {
  it("the stylesheet gives .ink a focus-visible ring", () => {
    const css = readFileSync("src/screens/NameTagsScreen.module.css", "utf8");
    expect(css).toMatch(/\.ink:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--focus-ring\)/);
  });
});
