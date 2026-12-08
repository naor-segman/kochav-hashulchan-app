// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, act } from "../../test/dom.js";
import PackageCards from "./PackageCards.jsx";
import { COMPARE, priceFor, formatShekel } from "../../data/pricingCurve.js";

/* 143 (owner, 8.12): three cards side by side, the same on the home page and
 * /pricing; the main differences as ✓/✕ rows in the same place on every card;
 * the full list in a window instead of a long fold. */
const cards = () => [...document.querySelectorAll("article")];

describe("the three package cards (143)", () => {
  it("free first, then the two paid packages, each with the same rows", () => {
    render(<MemoryRouter><PackageCards count={300} /></MemoryRouter>);
    expect(cards().length).toBe(3);
    expect(cards()[0].textContent).toContain("₪0");
    for (const c of cards()) expect(c.querySelectorAll("li").length).toBe(COMPARE.length);
  });

  it("the differences show: free misses the most, the calls package misses nothing", () => {
    render(<MemoryRouter><PackageCards count={300} /></MemoryRouter>);
    const missing = cards().map(c => c.querySelectorAll("li .sr-only").length);
    expect(missing[0]).toBeGreaterThan(missing[1]);
    expect(missing[1]).toBeGreaterThan(missing[2]);
    expect(missing[2]).toBe(0);
  });

  it("with a count: the exact price per record; without: 'החל מ-' and the way to the stepper", () => {
    const { unmount } = render(<MemoryRouter><PackageCards count={500} /></MemoryRouter>);
    expect(cards()[1].textContent).toContain(formatShekel(priceFor("auto", 500)));
    expect(cards()[1].textContent).toContain("עד 500 רשומות");
    unmount();
    render(<MemoryRouter><PackageCards /></MemoryRouter>);
    expect(cards()[1].textContent).toContain("החל מ-");
    expect(screen.getAllByRole("link", { name: /חשבו את המחיר שלכם/ })[0].getAttribute("href")).toBe("/pricing");
  });

  it("'מה בדיוק כלול' opens the full list of that package in a window", async () => {
    render(<MemoryRouter><PackageCards count={300} /></MemoryRouter>);
    const btn = screen.getAllByRole("button", { name: /מה בדיוק כלול/ })[1];
    await act(async () => { fireEvent.click(btn); await new Promise(r => requestAnimationFrame(r)); });
    const dlg = document.querySelector("dialog");
    expect(dlg.hasAttribute("open")).toBe(true);
    expect(dlg.textContent).toContain("כל מה שבחינם, ועוד:");
    expect(dlg.querySelectorAll("li").length).toBeGreaterThan(10);
  });
});
