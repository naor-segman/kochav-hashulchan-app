import { describe, it, expect } from "vitest";
import { hallLayout } from "./hallLayout.js";
import { bounds } from "../floorplan/mapTableGeometry.js";

const T = (id, shape = "round", capacity = 10) => ({ id, name: id, shape, capacity });

describe("hallLayout (158)", () => {
  it("splits tables the map places from those it does not, keeping their order", () => {
    const { placed, unplaced } = hallLayout([T("a"), T("b"), T("c")], { a: { x: 0.1, y: 0.2 }, c: { x: 0.5, y: NaN } }, 800, 40);
    expect(placed.map(p => p.t.id)).toEqual(["a"]);
    expect(unplaced.map(p => [p.t.id, p.i])).toEqual([["b", 1], ["c", 2]]);
  });

  it("a table is drawn as wide as the map says, as a share of the room", () => {
    const t = T("a", "rect", 12);
    const { roomW, sizeOf } = hallLayout([t], { a: { x: 0.5, y: 0.5, len: 0.1 } }, 1000, 10);
    const drawnPx = (bounds("rect", 12).w * sizeOf(t, { len: 0.1 })) / 100;
    expect(roomW).toBe(1000);
    expect(Math.abs(drawnPx - 100)).toBeLessThan(2);   // 10% of 1000px
  });

  it("on a narrow screen the room widens (and scrolls) instead of shrinking tables to nothing", () => {
    const pos = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`t${i}`, { x: 0.5, y: 0.5, len: 0.05 }]));
    const tables = Object.keys(pos).map(id => T(id));
    const { roomW, sizeOf } = hallLayout(tables, pos, 360, 46);
    expect(roomW).toBeGreaterThan(360);
    expect(sizeOf(tables[0], pos.t0)).toBeGreaterThanOrEqual(45);
  });

  it("a hand-placed table with no length takes the hall's typical size", () => {
    const pos = { a: { x: 0.1, y: 0.1, len: 0.08 }, b: { x: 0.2, y: 0.2, len: 0.08 }, c: { x: 0.3, y: 0.3 } };
    const tables = [T("a"), T("b"), T("c")];
    const { sizeOf } = hallLayout(tables, pos, 1000, 10);
    expect(sizeOf(tables[2], pos.c)).toBe(sizeOf(tables[0], pos.a));
  });

  it("never wider than the cap, whatever a broken length says", () => {
    const { roomW } = hallLayout([T("a")], { a: { x: 0.5, y: 0.5, len: 0.0001 } }, 360, 46);
    expect(roomW).toBeLessThanOrEqual(2400);
  });

  it("fit: the whole room in a given height and in the frame, whatever minPx asks", () => {
    const pos = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`t${i}`, { x: 0.5, y: 0.5, len: 0.05 }]));
    const tables = Object.keys(pos).map(id => T(id));
    expect(hallLayout(tables, pos, 1000, 46, { maxH: 500, aspect: 1.25 }).roomW).toBe(625);
    expect(hallLayout(tables, pos, 360, 46, { maxH: 500, aspect: 1.25 }).roomW).toBe(360);
  });

  it("no table is drawn under 30 — where its number can still be 11px", () => {
    const { sizeOf } = hallLayout([T("a")], { a: { x: 0.5, y: 0.5, len: 0.001 } }, 360, 10, { maxH: 100, aspect: 1 });
    expect(sizeOf(T("a"), { len: 0.001 })).toBe(30);
  });
});

describe("hallLayout — the host's own size for a table (195.3)", () => {
  it("a table's `size` scales it on the hall map; without one it is the map's size", () => {
    const pos = { a: { x: 0.2, y: 0.5, len: 0.08 }, b: { x: 0.6, y: 0.5, len: 0.08, size: 1.5 } };
    const tables = [T("a"), T("b")];
    const { sizeOf } = hallLayout(tables, pos, 1000, 10);
    expect(sizeOf(tables[1], pos.b) / sizeOf(tables[0], pos.a)).toBeCloseTo(1.5, 1);
    expect(sizeOf(tables[0], { ...pos.a, size: "x" })).toBe(sizeOf(tables[0], pos.a));
  });
});
