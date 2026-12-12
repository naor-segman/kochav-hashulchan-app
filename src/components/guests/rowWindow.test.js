import { describe, it, expect } from "vitest";
import { rowWindow } from "./rowWindow.js";

const list = (n) => Array.from({ length: n }, (_, i) => ({ id: "g" + i }));

describe("rowWindow (192 r3, P-05)", () => {
  it("draws the first `limit` rows of a long list", () => {
    const { head, tail } = rowWindow(list(1000), 200, []);
    expect(head).toHaveLength(200);
    expect(tail).toEqual([]);
  });
  it("a guest revealed far down is drawn on their own — not every row up to them", () => {
    const v = list(1001);
    const { head, tail } = rowWindow(v, 200, ["g1000"]);
    expect(head.length + tail.length).toBe(201);
    expect(tail).toEqual([{ g: v[1000], skipped: 800 }]);
  });
  it("the revealed and the edited guest, in list order, each with the rows passed over", () => {
    const v = list(1000);
    const { tail } = rowWindow(v, 200, ["g900", "g300", null]);
    expect(tail.map(t => [t.g.id, t.skipped])).toEqual([["g300", 100], ["g900", 599]]);
  });
  it("a guest already among the first rows adds nothing, and one id twice is drawn once", () => {
    const { head, tail } = rowWindow(list(1000), 200, ["g5", "g700", "g700"]);
    expect(head).toHaveLength(200);
    expect(tail).toHaveLength(1);
  });
  it("a short list is drawn whole", () => {
    const v = list(30);
    expect(rowWindow(v, 200, ["g29"])).toEqual({ head: v, tail: [] });
  });
});
