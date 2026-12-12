// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { stuckBarsBottom, revealBelowBars } from "./revealBelowBars.js";

/* jsdom lays nothing out, so the rects and the computed positions are given.
   The browser check is qa/guestsBars.mjs (editor). */
const rect = (top, height) => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100 });
function bar({ position, top, at, height }) {
  const el = document.createElement("div");
  el.setAttribute("data-sticky-bar", "");
  el.style.position = position;
  el.style.top = `${top}px`;
  el.getBoundingClientRect = () => rect(at, height);
  document.body.appendChild(el);
  return el;
}
const box = (getTop, height) => {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => rect(getTop(), height);
  document.body.appendChild(el);
  return el;
};

describe("stuckBarsBottom", () => {
  beforeEach(() => { document.body.innerHTML = ""; });
  it("counts only the bars stuck at their top", () => {
    bar({ position: "sticky", top: 0, at: 0, height: 52 });          // the top bar
    bar({ position: "sticky", top: 52, at: 52, height: 64 });        // the search bar, stuck
    expect(stuckBarsBottom()).toBe(116);
  });
  it("a sticky bar still in its place further down covers nothing", () => {
    bar({ position: "sticky", top: 0, at: 0, height: 52 });
    bar({ position: "sticky", top: 52, at: 400, height: 64 });
    expect(stuckBarsBottom()).toBe(52);
  });
  it("a bar that is static here (the area tabs on a phone) covers nothing", () => {
    bar({ position: "sticky", top: 0, at: 0, height: 62 });
    bar({ position: "static", top: 62, at: 62, height: 46 });
    expect(stuckBarsBottom()).toBe(62);
  });
});

describe("revealBelowBars", () => {
  let y;
  beforeEach(() => {
    document.body.innerHTML = "";
    y = 0;
    window.scrollBy = vi.fn(({ top }) => { y += top; });
    bar({ position: "sticky", top: 0, at: 0, height: 52 });
    bar({ position: "sticky", top: 52, at: 52, height: 64 });
  });
  it("brings a row that is inside the viewport but behind a bar out from under it", () => {
    const row = box(() => 60 - y, 70);   // 60..130, under the 52..116 search bar
    expect(revealBelowBars(row)).toBe(true);
    expect(row.getBoundingClientRect().top).toBe(116 + 8);
  });
  it("leaves alone what is already clear of the bars", () => {
    const row = box(() => 300 - y, 70);
    expect(revealBelowBars(row)).toBe(false);
    expect(window.scrollBy).not.toHaveBeenCalled();
  });
  it("brings the bottom of a block above the foot of the screen without pushing its top under the bars", () => {
    const vh = window.innerHeight;
    const top = box(() => vh - 100 - y, 60);
    const bottom = box(() => vh + 200 - y, 40);
    revealBelowBars(top, bottom);
    expect(bottom.getBoundingClientRect().bottom).toBeLessThanOrEqual(vh);
    expect(top.getBoundingClientRect().top).toBeGreaterThanOrEqual(124);
  });
});
