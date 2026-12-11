import { describe, it, expect } from "vitest";
import { placeFixtures, labelBox } from "./fixtureLayout.js";

/* 158 — found on the first real map (9.12): a fixture's name sat on a table
 * and another ran off the wall. */

const W = 800, H = 600;
const inside = (b) => b.left >= 0 && b.top >= 0 && b.left + b.w <= W && b.top + b.h <= H;
const hits = (a, b) => a.left < b.left + b.w && b.left < a.left + a.w && a.top < b.top + b.h && b.top < a.top + a.h;

describe("placeFixtures", () => {
  it("a marker at the right-hand wall is pulled inside the room", () => {
    const [p] = placeFixtures([{ x: 0.99, y: 0.5, label: "בר לאונג' ובר קבלה" }], [], W, H);
    expect(p.compact).toBe(false);
    expect(inside(p.box)).toBe(true);
  });

  it("a marker that would cover a table becomes a small mark", () => {
    const table = { left: 380, top: 280, w: 60, h: 60 };
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "ספסלי ישיבה" }], [table], W, H);
    expect(p.compact).toBe(true);
    expect(p.box.w).toBeLessThan(labelBox("ספסלי ישיבה").w);
  });

  it("(control) the same marker with no table near keeps its name", () => {
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "ספסלי ישיבה" }], [{ left: 0, top: 0, w: 40, h: 40 }], W, H);
    expect(p.compact).toBe(false);
  });

  it("an area's name moves off a table to a free edge of the area", () => {
    // A dance floor 240×180 at the centre, a table over its middle.
    const table = { left: 370, top: 270, w: 60, h: 60 };
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, len: 0.3, wid: 0.225, label: "רחבת ריקודים", icon: "note" }], [table], W, H);
    expect(p.area).toBe(true);
    expect(p.labelAt).not.toBe("center");
  });

  it("an upright area is kept inside the walls", () => {
    const [p] = placeFixtures([{ x: 0.98, y: 0.02, len: 0.3, wid: 0.1, label: "במה" }], [], W, H);
    expect(p.area).toBe(true);
    expect(inside(p.box)).toBe(true);
  });

  it("no marker's box ever lands on a table when it is compact", () => {
    const tables = [{ left: 100, top: 100, w: 50, h: 50 }];
    const [p] = placeFixtures([{ x: 0.16, y: 0.2, label: "מזנון" }], tables, W, H);
    if (!p.compact) expect(hits(p.box, tables[0])).toBe(false);
  });

  // 192 T-13: the compact mark sat under a table's count and a tap opened the
  // table. It moves to the nearest spot no table covers.
  it("a compact mark is moved off the table it would sit under, as near as it can", () => {
    const table = { left: 380, top: 270, w: 60, h: 80 };
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "בר", icon: "glass" }], [table], W, H);
    expect(p.compact).toBe(true);
    expect(hits(p.box, table)).toBe(false);
    const d = Math.hypot(p.box.left + p.box.w / 2 - 400, p.box.top + p.box.h / 2 - 300);
    expect(d).toBeLessThan(60);
  });
  it("with nowhere free nearby it stays where the map put it", () => {
    const wall = { left: 0, top: 0, w: W, h: H };
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "בר" }], [wall], W, H);
    expect(p.compact).toBe(true);
    expect(p.box.left + p.box.w / 2).toBeCloseTo(400, 0);
  });
});
