import { describe, it, expect } from "vitest";
import {
  DETECTION_SCHEMA, FIXTURE_KINDS, TABLE_SHAPES, DETECT_MODEL,
  detectionPrompt, normalizeDetection,
} from "../functions/_shared/floorPlanDetect.js";
import { VENUE_ELEMENTS, TABLE_SHAPES as APP_SHAPES } from "../../src/data/constants.js";

/* 158 — what the model says about a venue map is turned into OUR vocabulary
 * before the app sees it (owner 9.12: "לא רוצה שכל פעם יתמציא צורות חדשות"). */

const SIZE = { width: 1000, height: 800 };
const table = (o = {}) => ({
  shape: "round", seats: 10, seats_estimated: false, label: null,
  x: 500, y: 400, length: 60, width: 60, angle: 0, confidence: "high", ...o,
});

describe("vocabulary", () => {
  it("table shapes are exactly the app's four", () => {
    expect([...TABLE_SHAPES].sort()).toEqual(APP_SHAPES.map(s => s.value).sort());
  });
  it("fixture kinds are the app's fixtures plus 'other' — nothing else", () => {
    expect([...FIXTURE_KINDS].sort()).toEqual([...VENUE_ELEMENTS.map(e => e.value), "other"].sort());
  });
  it("the model is Opus 5.5", () => {
    expect(DETECT_MODEL).toBe("claude-opus-5-5");
  });
});

describe("DETECTION_SCHEMA", () => {
  // The structured-output API rejects an object that is not closed or a field
  // that is not required; walk every object in the schema.
  const objects = [];
  const walk = (s) => {
    if (!s || typeof s !== "object") return;
    if (s.type === "object") objects.push(s);
    Object.values(s).forEach(walk);
  };
  walk(DETECTION_SCHEMA);
  it("every object is closed and requires all its properties", () => {
    expect(objects.length).toBe(3);
    for (const o of objects) {
      expect(o.additionalProperties).toBe(false);
      expect([...o.required].sort()).toEqual(Object.keys(o.properties).sort());
    }
  });
  it("uses no constraint the API does not support", () => {
    expect(JSON.stringify(DETECTION_SCHEMA)).not.toMatch(/minimum|maximum|minLength|maxLength|minItems|maxItems|multipleOf/);
  });
});

describe("detectionPrompt", () => {
  it("states the pixel size and asks for pixels when it is known", () => {
    const p = detectionPrompt(1000, 800);
    expect(p).toContain("1000 x 800 pixels");
    expect(p).not.toContain("PERCENTAGE");
  });
  it("asks for percentages when the size is missing or not a size", () => {
    for (const [w, h] of [[undefined, undefined], [0, 800], [1000.5, 800], [-1, 5]]) {
      expect(detectionPrompt(w, h)).toContain("PERCENTAGE");
    }
  });
  it("defines one reading of orientation: long side + its angle (9.12: h>w AND 90° rotated twice)", () => {
    const p = detectionPrompt(1000, 800);
    expect(p).toMatch(/length: the long side/);
    expect(p).toMatch(/90 when it runs top-bottom/);
  });
});

describe("normalizeDetection", () => {
  it("converts pixels to percent of width / height", () => {
    const d = normalizeDetection({ plan_type: "event_hall", tables: [table({ x: 250, y: 200, length: 100, width: 50 })], fixtures: [], note: null }, SIZE);
    expect(d.tables[0]).toMatchObject({ x: 25, y: 25, len: 10, wid: 5 });
    expect(d.aspect).toBe(1.25);
  });

  it("keeps percent as percent when no size was sent", () => {
    const d = normalizeDetection({ tables: [table({ x: 25, y: 40, length: 6, width: 6 })] });
    expect(d.tables[0]).toMatchObject({ x: 25, y: 40, len: 6 });
    expect(d.aspect).toBeNull();
  });

  it("keeps the fields older clients read (index, seats, x, y)", () => {
    const d = normalizeDetection({ tables: [table(), table({ x: 100 })] }, SIZE);
    expect(d.tables.map(t => t.index)).toEqual([1, 2]);
    for (const t of d.tables) for (const k of ["seats", "x", "y"]) expect(Number.isFinite(t[k])).toBe(true);
  });

  it("the long side is always len, whatever order the model gave", () => {
    const d = normalizeDetection({ tables: [table({ shape: "rect", length: 20, width: 90, angle: 90 })] }, SIZE);
    expect(d.tables[0]).toMatchObject({ len: 9, wid: 2, angle: 90 });
  });

  it("angles fold into 0..179", () => {
    const angles = [0, 90, 180, 190, -10, 359.6, 720].map(a =>
      normalizeDetection({ tables: [table({ angle: a })] }, SIZE).tables[0].angle);
    expect(angles).toEqual([0, 90, 0, 10, 170, 0, 0]);
  });

  it("an unknown shape becomes one of ours by proportion — never a new shape", () => {
    const d = normalizeDetection({ tables: [
      table({ shape: "hexagon", length: 200, width: 60 }),
      table({ shape: "star", length: 60, width: 60 }),
    ] }, SIZE);
    expect(d.tables.map(t => t.shape)).toEqual(["rect", "round"]);
  });

  it("an unknown fixture kind becomes 'other' with its label kept", () => {
    const d = normalizeDetection({ fixtures: [{ kind: "piano", label: "פסנתר", x: 10, y: 10, length: 5, width: 5, angle: 0 }] }, SIZE);
    expect(d.elements[0]).toMatchObject({ kind: "other", label: "פסנתר" });
  });

  it("missing seats take the shape's default and are marked estimated", () => {
    const d = normalizeDetection({ tables: [table({ shape: "rect", seats: 0 }), table({ seats: 999 })] }, SIZE);
    expect(d.tables[0]).toMatchObject({ seats: 12, seatsEstimated: true });
    expect(d.tables[1].seats).toBe(60);
  });

  it("keeps the printed label, trimmed; drops an empty one", () => {
    const d = normalizeDetection({ tables: [table({ label: "  (R)2 " }), table({ label: "  " })] }, SIZE);
    expect(d.tables.map(t => t.label)).toEqual(["(R)2", null]);
  });

  it("drops a table with no position instead of guessing one", () => {
    const d = normalizeDetection({ tables: [table({ x: null }), table({ y: "12" }), table()] }, SIZE);
    expect(d.tables).toHaveLength(1);
  });

  it("clamps positions into the image", () => {
    const d = normalizeDetection({ tables: [table({ x: -50, y: 5000 })] }, SIZE);
    expect(d.tables[0]).toMatchObject({ x: 0, y: 100 });
  });

  it("a symbol sheet or a non-plan yields no tables and says why (9.12: 21 'tables' off a symbol sheet)", () => {
    for (const plan_type of ["symbol_sheet", "not_a_plan"]) {
      const d = normalizeDetection({ plan_type, tables: [table(), table()], fixtures: [{ kind: "bar", x: 1, y: 1, length: 1, width: 1, angle: 0 }] }, SIZE);
      expect(d.tables).toEqual([]);
      expect(d.elements).toEqual([]);
      expect(d.note).toMatch(/לא נראית כמו מפה של אולם/);
    }
  });

  it("survives garbage without throwing", () => {
    for (const raw of [null, undefined, "x", 5, [], { tables: "no" }, { tables: [null, 3, "t"] }]) {
      const d = normalizeDetection(raw, SIZE);
      expect(d.tables).toEqual([]);
    }
  });

  it("caps the count", () => {
    const d = normalizeDetection({ tables: Array.from({ length: 400 }, () => table()) }, SIZE);
    expect(d.tables).toHaveLength(300);
  });
});
