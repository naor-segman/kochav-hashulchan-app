// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, act } from "../test/dom.js";
import NameTagsScreen from "./NameTagsScreen.jsx";
import { pageFitter } from "../utils/nameTagCards.js";

/* 192 r3, P-06 — switching card kinds on a 1,000-guest event laid out every
 * page to fit text nobody was looking at (350 ms of a 430–560 ms long task at
 * 4x CPU). The cards are now fitted page by page: on or near the screen at
 * once, the others as they scroll in, every one before printing. */

const guests = [...Array(30)].map((_, i) => ({ id: "g" + i, name: "אורח " + i, count: 1, rsvp: "confirmed" }));
const EV = {
  id: "e1", name: "אירוע", guests,
  tables: [{ id: "t1", name: "שולחן 1", capacity: 30 }],
  seating: Object.fromEntries(guests.map(g => [g.id, "t1"])),
};

let observed, realRect, realIO;
beforeEach(() => {
  observed = [];
  realIO = globalThis.IntersectionObserver;
  // An observer that records and never fires on its own.
  globalThis.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(el) { observed.push({ el, io: this }); }
    disconnect() {}
  };
  realRect = Element.prototype.getBoundingClientRect;
  // Page n sits n × 3000px down: only the first is near the screen.
  Element.prototype.getBoundingClientRect = function () {
    if (this.hasAttribute?.("data-page")) {
      const i = [...this.parentNode.children].indexOf(this);
      return { top: i * 3000, bottom: i * 3000 + 800, left: 0, right: 400, width: 400, height: 800 };
    }
    return realRect.call(this);
  };
});
afterEach(() => {
  globalThis.IntersectionObserver = realIO;
  Element.prototype.getBoundingClientRect = realRect;
});

const fittedPerPage = (container) => [...container.querySelectorAll("[data-page]")]
  .map(p => [...p.querySelectorAll("[data-fit]")].every(e => e.style.getPropertyValue("--fit") !== ""));

describe("place cards are fitted page by page (P-06)", () => {
  it("on switching kinds, only the page on screen is measured; one scrolled to is fitted then; all before print", () => {
    const { container, getByText } = render(<NameTagsScreen activeEvent={EV} />);
    fireEvent.click(getByText("כרטיס מקום"));          // 8 a page → 4 pages
    expect(fittedPerPage(container)).toEqual([true, false, false, false]);

    // The third page scrolls into view.
    const third = container.querySelectorAll("[data-page]")[2];
    const o = observed.filter(x => x.el === third).at(-1);
    act(() => { o.io.cb([{ target: third, isIntersecting: true }]); });
    expect(fittedPerPage(container)).toEqual([true, false, true, false]);

    // Printing — the button and Ctrl+P alike fire beforeprint first.
    act(() => { window.dispatchEvent(new Event("beforeprint")); });
    expect(fittedPerPage(container)).toEqual([true, true, true, true]);
  });
});

describe("pageFitter", () => {
  const page = (n) => ({ cards: [...Array(n)].map(() => ({})), querySelectorAll() { return this.cards; } });
  it("fits each page once, the rest on fitEvery, and refit measures only what was fitted", () => {
    const pages = [page(2), page(3), page(1)];
    const calls = [];
    const f = pageFitter(pages, (els) => calls.push(els.length));
    f.fitPages([pages[0]]);
    f.fitPages([pages[0]]);
    expect(calls).toEqual([2]);
    f.refit();
    expect(calls).toEqual([2, 2]);
    f.fitEvery();
    expect(calls).toEqual([2, 2, 4]);
    expect(pages.every(f.isFitted)).toBe(true);
  });
});
