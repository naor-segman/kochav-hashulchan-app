import { describe, it, expect } from "vitest";
import { clampView, fitView, zoomAt, wheelFactor, ZOOM_MIN } from "./zoomPan.js";

// 192 T-12 — the whole-hall window's zoom and pan. A phone-shaped window
// (358×560) holding a room fitted to its width (358×224).
const dims = { cw: 358, ch: 224, vw: 358, vh: 560 };
const MAX = 5;

describe("zoom and pan in the whole-hall window (192 T-12)", () => {
  it("opens fitted: scale 1, the room across the window, centred top to bottom", () => {
    expect(fitView(dims, MAX)).toEqual({ s: 1, x: 0, y: (560 - 224) / 2 });
  });

  it("never zooms out past the fit or in past the most", () => {
    expect(clampView({ s: 0.3, x: 0, y: 0 }, dims, MAX).s).toBe(ZOOM_MIN);
    expect(clampView({ s: 40, x: 0, y: 0 }, dims, MAX).s).toBe(MAX);
  });

  it("zooms about the fingers: the spot under them stays under them", () => {
    const v0 = fitView(dims, MAX);
    const px = 100, py = 300;
    const before = { x: (px - v0.x) / v0.s, y: (py - v0.y) / v0.s };
    const v1 = zoomAt(v0, px, py, 3, dims, MAX);
    expect(v1.s).toBe(3);
    expect((px - v1.x) / v1.s).toBeCloseTo(before.x, 6);
    expect((py - v1.y) / v1.s).toBeCloseTo(before.y, 6);
  });

  it("panned, the room's edges never come inside the window — no empty band", () => {
    const v = clampView({ s: 3, x: 500, y: -5000 }, dims, MAX);
    expect(v.x).toBe(0);                      // its right/left edge stops at the window's
    expect(v.y).toBe(560 - 224 * 3);          // its bottom stops at the window's bottom
    const w = clampView({ s: 3, x: -5000, y: 500 }, dims, MAX);
    expect(w.x).toBe(358 - 358 * 3);
    expect(w.y).toBe(0);
  });

  it("an axis where the zoomed room is still smaller than the window stays centred", () => {
    // 224 × 2 = 448 < 560: up and down it cannot move.
    expect(clampView({ s: 2, x: -100, y: -999 }, dims, MAX).y).toBe((560 - 448) / 2);
  });

  it("a wheel turned up zooms in, down zooms out; a trackpad pinch (ctrlKey) has more gain", () => {
    expect(wheelFactor({ deltaY: -100 })).toBeGreaterThan(1);
    expect(wheelFactor({ deltaY: 100 })).toBeLessThan(1);
    expect(wheelFactor({ deltaY: -3, deltaMode: 1 })).toBeCloseTo(wheelFactor({ deltaY: -48 }), 6);
    expect(wheelFactor({ deltaY: -10, ctrlKey: true })).toBeGreaterThan(wheelFactor({ deltaY: -10 }));
  });
});
