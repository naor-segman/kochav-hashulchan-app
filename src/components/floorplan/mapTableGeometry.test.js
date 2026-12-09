import { describe, it, expect } from "vitest";
import { chairs, fullness, topSize, bounds, VB } from "./mapTableGeometry.js";

describe("mapTableGeometry (157)", () => {
  it("one chair per place, all outside the tabletop", () => {
    for (const shape of ["round", "rect", "square", "ellipse"]) {
      const top = topSize(shape);
      const list = chairs(shape, 10);
      expect(list, shape).toHaveLength(10);
      for (const ch of list) {
        const dx = Math.abs(ch.x - VB / 2), dy = Math.abs(ch.y - VB / 2);
        const inside = top.kind === "rect"
          ? dx < top.hw && dy < top.hh
          : (dx / top.hw) ** 2 + (dy / top.hh) ** 2 < 1;
        expect(inside, `${shape} chair at ${ch.x},${ch.y}`).toBe(false);
      }
    }
  });
  it("a chair faces the table: on a round table the one at the top is level, at the side upright", () => {
    const list = chairs("round", 4);
    expect(Math.round(list[0].rot) % 180).toBe(0);
    expect(Math.abs(Math.round(list[1].rot)) % 180).toBe(90);
  });
  it("a banquet table seats most places on its long sides", () => {
    const list = chairs("rect", 12);
    const longSide = list.filter(c => c.rot === 0).length;
    expect(longSide).toBeGreaterThan(list.length / 2);
  });
  it("fullness: open, full exactly at capacity, over past it", () => {
    expect([fullness(7, 10), fullness(10, 10), fullness(11, 10)]).toEqual(["open", "full", "over"]);
  });
});

describe("banquet tables and the drawing box (157)", () => {
  it("a 10-seat long table: 4 on each long side and one at each end — none on a corner", () => {
    const list = chairs("rect", 10);
    expect(list.filter(c => c.rot === 0)).toHaveLength(8);
    expect(list.filter(c => c.rot === 90)).toHaveLength(2);
    const top = topSize("rect");
    for (const c of list.filter(c => c.rot === 0)) expect(Math.abs(c.x - VB / 2)).toBeLessThan(top.hw);
  });
  it("a square table shares its places between four sides", () => {
    const list = chairs("square", 8);
    expect(list.filter(c => c.rot === 0)).toHaveLength(4);
    expect(list.filter(c => c.rot === 90)).toHaveLength(4);
  });
  it("the box hugs the drawing: a long table is wider than tall, a round one square", () => {
    const r = bounds("rect", 10), o = bounds("round", 10);
    expect(r.w).toBeGreaterThan(r.h * 1.4);
    // Ten chairs leave none exactly at 3 and 9 o’clock, so not perfectly square.
    expect(Math.abs(o.w - o.h)).toBeLessThan(6);
    expect(o.w).toBeLessThan(VB * 0.8);
  });
});

describe("bounds with an angle (158)", () => {
  it("angle 0 is the box it always was", () => {
    for (const s of ["round", "rect", "square", "ellipse"]) expect(bounds(s, 10, 0)).toEqual(bounds(s, 10));
  });
  it("a banquet table turned 90° is as tall as it was wide", () => {
    const flat = bounds("rect", 12), up = bounds("rect", 12, 90);
    expect(up.w).toBeCloseTo(flat.h, 6);
    expect(up.h).toBeCloseTo(flat.w, 6);
  });
  it("turned 30°, the box holds every turned chair", () => {
    const b = bounds("rect", 12, 30);
    const a = Math.PI / 6, C = 60;
    for (const ch of chairs("rect", 12)) {
      const x = C + (ch.x - C) * Math.cos(a) - (ch.y - C) * Math.sin(a);
      const y = C + (ch.x - C) * Math.sin(a) + (ch.y - C) * Math.cos(a);
      expect(x).toBeGreaterThanOrEqual(b.x); expect(x).toBeLessThanOrEqual(b.x + b.w);
      expect(y).toBeGreaterThanOrEqual(b.y); expect(y).toBeLessThanOrEqual(b.y + b.h);
    }
  });
  it("a round tabletop turned is still its own width, not its bounding square's diagonal", () => {
    // Two chairs (top and bottom), so the WIDTH is the tabletop's alone: 62.
    // Turning the corners of its bounding square gave 87.7 at 45°.
    expect(bounds("round", 2).w).toBeCloseTo(62, 6);
    expect(bounds("round", 2, 45).w).toBeLessThan(70);
  });
});
