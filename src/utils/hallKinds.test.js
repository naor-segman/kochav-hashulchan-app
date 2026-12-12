import { describe, it, expect } from "vitest";
import { trayKinds, tablesFor, tableToRemove, kindLabel, TABLE_KINDS } from "./hallKinds.js";

const T = (id, shape, capacity) => ({ id, name: id, shape, capacity });

describe("hallKinds (159)", () => {
  it("groups the hall's tables by shape and size, then offers the standard kinds at 0", () => {
    const tray = trayKinds([T("a", "round", 12), T("b", "rect", 20), T("c", "round", 12), T("d", "round", 11)]);
    expect(tray.slice(0, 3).map(k => [k.label, k.ids])).toEqual([["עגול ל-12", ["a", "c"]], ["מלבן ל-20", ["b"]], ["עגול ל-11", ["d"]]]);
    expect(tray.slice(3).map(k => k.key)).toEqual(["round-10", "square-8"]);
    expect(tray.slice(3).every(k => k.ids.length === 0)).toBe(true);
  });
  it("an empty hall shows exactly the standard kinds", () => {
    expect(trayKinds([]).map(k => k.key)).toEqual(TABLE_KINDS.map(k => k.key));
  });
  it("tablesFor rounds up, and is never 0", () => {
    expect(tablesFor(86, 12)).toBe(8);
    expect(tablesFor(96, 12)).toBe(8);
    expect(tablesFor(97, 12)).toBe(9);
    expect(tablesFor(0, 10)).toBe(1);
  });
  it("'−' removes the newest empty table, never a locked one", () => {
    const tables = [T("a", "round", 12), T("b", "round", 12), T("c", "round", 12)];
    const kind = trayKinds(tables)[0];
    const seated = { a: 0, b: 5, c: 3 };
    expect(tableToRemove(kind, tables, id => seated[id])).toEqual({ id: "a", seated: 0 });
    expect(tableToRemove(kind, tables, () => 2)).toEqual({ id: "c", seated: 2 });
    expect(tableToRemove(kind, tables, () => 0, ["c"])).toEqual({ id: "b", seated: 0 });
    expect(tableToRemove(kind, tables, () => 0, ["a", "b", "c"])).toBeNull();
  });
  it("'−' takes an ordinary table before the venue's reserve, and says when only a reserve is left (192 T-07)", () => {
    const tables = [T("a", "round", 10), { ...T("r", "round", 10), name: "רזרבה 1", reserve: true }];
    const kind = trayKinds(tables)[0];
    expect(tableToRemove(kind, tables, () => 0)).toEqual({ id: "a", seated: 0 });
    // A seated ordinary table still goes before an empty reserve — and asks.
    expect(tableToRemove(kind, tables, id => (id === "a" ? 4 : 0))).toEqual({ id: "a", seated: 4 });
    const onlyReserve = [tables[1]];
    expect(tableToRemove(trayKinds(onlyReserve)[0], onlyReserve, () => 0)).toEqual({ id: "r", seated: 0, reserve: true });
  });
  it("the tray calls a shape what the table's sheet calls it (192 T-16)", () => {
    expect(kindLabel({ shape: "rect", capacity: 12 })).toBe("מלבן ל-12");
    expect(TABLE_KINDS.find(k => k.shape === "rect").label).toBe("מלבן ל-20");
  });
  it("kindLabel names any size", () => {
    expect(kindLabel({ shape: "square", capacity: 6 })).toBe("ריבוע ל-6");
  });
});
