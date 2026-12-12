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

  // 192 AV-22: a marker on a table was made a nameless 22px mark even when
  // its name fitted a few px away — on a phone, whose finger sees no tooltip,
  // the bar beside table 28 had no name at all.
  it("a marker that would cover a table keeps its name, moved just off the table", () => {
    // The table starts at the marker's centre line: the name overlaps its top.
    const table = { left: 380, top: 300, w: 60, h: 60 };
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "ספסלי ישיבה" }], [table], W, H);
    expect(p.compact).toBe(false);
    expect(p.box.w).toBe(labelBox("ספסלי ישיבה").w);
    // Its whole 44px reach (a finger's, on a touch screen) is off the table.
    const reach = { left: p.box.left, top: p.box.top + p.box.h / 2 - 22, w: p.box.w, h: 44 };
    expect(hits(reach, table)).toBe(false);
    const d = Math.hypot(p.box.left + p.box.w / 2 - 400, p.box.top + p.box.h / 2 - 300);
    expect(d).toBeLessThan(36.5);
  });
  it("a marker hemmed in by tables becomes a small mark — its name would land far from it", () => {
    const tables = [{ left: 340, top: 250, w: 120, h: 100 }, { left: 340, top: 190, w: 120, h: 58 }, { left: 340, top: 352, w: 120, h: 58 }];
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "ספסלי ישיבה" }], tables, W, H);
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

/* 192 r3: in a dense hall the compact "בר" stayed beside table 64 with a
 * full 44px reach, which took 36 of 121 points of the table's drawing on a
 * phone — a tap on the table opened the bar. */
describe("a compact mark's finger reach never covers a table (192 r3)", () => {
  const grow = (b, d) => ({ left: b.left - d, top: b.top - d, w: b.w + 2 * d, h: b.h + 2 * d });
  it("in the open it is the full 11px each side (44 in all)", () => {
    const hemmed = [{ left: 340, top: 250, w: 120, h: 100 }, { left: 340, top: 190, w: 120, h: 58 }, { left: 340, top: 352, w: 120, h: 58 }];
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "ספסלי ישיבה" }], hemmed, W, H);
    expect(p.compact).toBe(true);
    expect(hemmed.some(t => hits(grow(p.box, p.reach), t))).toBe(false);
    const [q] = placeFixtures([{ x: 0.5, y: 0.5, label: "בר", icon: "glass" }], [{ left: 380, top: 270, w: 60, h: 80 }], W, H);
    expect(q.compact).toBe(true);
    expect(q.box.w + 2 * q.reach).toBeLessThanOrEqual(44);
  });
  it("beside a table it stops at the table's edge", () => {
    const table = { left: 380, top: 270, w: 60, h: 80 };
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "בר", icon: "glass" }], [table], W, H);
    expect(hits(p.box, table)).toBe(false);
    expect(hits(grow(p.box, p.reach), table)).toBe(false);
    expect(p.reach).toBeLessThan(11);
  });
  it("in a hall with nowhere free it is the mark alone — no reach over the table", () => {
    const wall = { left: 0, top: 0, w: W, h: H };
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "בר" }], [wall], W, H);
    expect(p.reach).toBe(0);
  });
  it("(control) in a 60px aisle — too narrow for its name, wide enough for a finger — the full reach", () => {
    const aisle = [{ left: 0, top: 0, w: 370, h: H }, { left: 430, top: 0, w: 370, h: H }];
    const [p] = placeFixtures([{ x: 0.5, y: 0.5, label: "ספסלי ישיבה" }], aisle, W, H);
    expect(p.compact).toBe(true);
    expect(p.reach).toBe(11);
  });
});
