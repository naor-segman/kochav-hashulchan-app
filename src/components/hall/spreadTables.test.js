import { describe, it, expect } from "vitest";
import { spreadTables, DEFAULT_ASPECT } from "./spreadTables.js";

const T = (n) => ({ id: "t" + n, name: "שולחן " + n, capacity: 10, shape: "round" });
const ev = (tables, floorPlan) => ({ id: "e", tables, guests: [], seating: {}, floorPlan });

describe("spreadTables — 'פרסו על המפה' (195.3)", () => {
  it("a hall built in taps gets a room and every table a place, table 1 top-right", () => {
    const { ev: out, added } = spreadTables(ev([1, 2, 3, 4].map(T), null));
    expect(added).toBe(4);
    expect(out.floorPlan.aspect).toBe(DEFAULT_ASPECT);
    const p = out.floorPlan.tablePositions;
    for (const t of out.tables) expect(Number.isFinite(p[t.id].x) && Number.isFinite(p[t.id].y)).toBe(true);
    expect(p.t1.x).toBeGreaterThan(p.t2.x);   // RTL reading order
    expect(out.floorPlan.elements).toEqual([]);
  });

  it("keeps a map's own proportions, its fixtures and its photo", () => {
    const fp = { image: "data:x", aspect: 0.8, elements: [{ id: "f", kind: "bar", x: 0.5, y: 0.5 }], tablePositions: {} };
    const { ev: out } = spreadTables(ev([T(1)], fp));
    expect(out.floorPlan.aspect).toBe(0.8);
    expect(out.floorPlan.image).toBe("data:x");
    expect(out.floorPlan.elements).toBe(fp.elements);
  });

  it("never puts a table on top of one already placed — arrange, add one, arrange again", () => {
    const first = spreadTables(ev([1, 2, 3, 4, 5, 6].map(T), null)).ev;
    const withNew = { ...first, tables: [...first.tables, T(7)] };
    const { ev: out, added } = spreadTables(withNew);
    expect(added).toBe(1);
    const p = out.floorPlan.tablePositions;
    for (const t of first.tables) {
      expect(p[t.id]).toEqual(first.floorPlan.tablePositions[t.id]);
      expect(Math.hypot(p.t7.x - p[t.id].x, p.t7.y - p[t.id].y)).toBeGreaterThan(0.02);
    }
  });

  it("a table's size and angle survive; only a broken x/y is replaced", () => {
    const fp = { aspect: 1.5, tablePositions: { t1: { x: 0.3, y: 0.3, size: 1.4 }, t2: { x: "no", y: 0.5, size: 1.2 } } };
    const { ev: out, added } = spreadTables(ev([T(1), T(2)], fp));
    expect(added).toBe(1);
    expect(out.floorPlan.tablePositions.t1).toEqual({ x: 0.3, y: 0.3, size: 1.4 });
    expect(out.floorPlan.tablePositions.t2.size).toBe(1.2);
    expect(Number.isFinite(out.floorPlan.tablePositions.t2.x)).toBe(true);
  });

  it("nothing to place — the same event back, untouched", () => {
    const e = ev([T(1)], { aspect: 1.5, tablePositions: { t1: { x: 0.5, y: 0.5 } } });
    expect(spreadTables(e).ev).toBe(e);
  });
});
