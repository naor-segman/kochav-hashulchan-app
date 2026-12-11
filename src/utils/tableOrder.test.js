import { describe, it, expect } from "vitest";
import { tablesInOrder, isReserve, isReserveLabel, tableNumber } from "./tableOrder.js";

/* Owner 11.12: a hall read off a venue map listed its tables 7, 6, 5, 4, 3,
 * 2(R)… — "למה הם לא מסודרים לפי מספרים ברצף? זה מוזר". */
describe("tablesInOrder", () => {
  it("by number, whatever order they were made in; reserve after a regular one of the same number; named last", () => {
    const names = ["שולחן 7", "שולחן 6", "(R)2", "(R)1", "שולחן 10", "שולחן 9", "28(R)", "שולחן הורים", "בר", "שולחן 2"];
    expect(tablesInOrder(names.map(name => ({ name }))).map(t => t.name))
      .toEqual(["(R)1", "שולחן 2", "(R)2", "שולחן 6", "שולחן 7", "שולחן 9", "שולחן 10", "28(R)", "בר", "שולחן הורים"]);
  });
  it("does not change the event's own array", () => {
    const tables = [{ name: "שולחן 2" }, { name: "שולחן 1" }];
    tablesInOrder(tables);
    expect(tables.map(t => t.name)).toEqual(["שולחן 2", "שולחן 1"]);
  });
});

describe("reserve", () => {
  it("reads the venue's marks, and not an R inside a word", () => {
    expect(["(R)1", "1(R)", "R1", "R 1", "1R", "רזרבה 2"].every(isReserveLabel)).toBe(true);
    expect(["שולחן 1", "BAR", "Rachel", "VIP"].some(isReserveLabel)).toBe(false);
  });
  it("the table's own flag wins over its name", () => {
    expect(isReserve({ name: "(R)1" })).toBe(true);
    expect(isReserve({ name: "(R)1", reserve: false })).toBe(false);
    expect(isReserve({ name: "שולחן 5", reserve: true })).toBe(true);
  });
  it("a table's number is the last number in its name", () => {
    expect(["שולחן 12", "(R)28", "28(R)", "שולחן הורים"].map(tableNumber)).toEqual([12, 28, 28, null]);
  });
});
