import { describe, it, expect, vi } from "vitest";
import { applyDetection, requestDetection, detectionSummary } from "./venueDetection.js";

/* 158 — one way to turn a venue map's detection into tables, shared by the
 * hall's upload and the sketch editor. */

const DET = {
  aspect: 1.25,
  tables: [
    { seats: 12, shape: "rect", label: "7", x: 25, y: 25, len: 10, wid: 4, angle: 90, confidence: "high" },
    { seats: 10, shape: "round", label: null, x: 50, y: 50, len: 6, wid: 6, angle: 0, confidence: "low", seatsEstimated: true },
  ],
  elements: [{ kind: "dancefloor", label: "רחבת ריקודים", x: 50, y: 80, len: 30, wid: 20, angle: 0 }],
};
let n = 0;
const newId = () => `n${++n}`;
const base = () => ({
  id: "e1",
  tables: [{ id: "old1", name: "שולחן 7", capacity: 10 }, { id: "old2", name: "שולחן 8", capacity: 10 }],
  guests: [{ id: "g1", count: 2 }, { id: "g2", count: 1 }],
  seating: { g1: "old1", g2: "old2" },
  lockedTables: ["old1"],
  floorPlan: { image: "data:x", tablePositions: { old1: { x: 0.1, y: 0.1 } },
               elements: [{ id: "m1", kind: "chuppah", x: 0.5, y: 0.1, size: 1 }] },
});

describe("applyDetection — added next to the hall's tables", () => {
  it("adds, names by the venue's numbering without duplicating, keeps the rest", () => {
    n = 0;
    const out = applyDetection(base(), DET, { newId });
    expect(out.tables.map(t => t.name)).toEqual(["שולחן 7", "שולחן 8", "שולחן 9", "שולחן 10"]);
    expect(out.tables[2]).toMatchObject({ shape: "rect", type: "knight", capacity: 12 });
    expect(out.seating).toEqual({ g1: "old1", g2: "old2" });
    expect(out.floorPlan.tablePositions.old1).toEqual({ x: 0.1, y: 0.1 });
    expect(out.floorPlan.tablePositions.n1).toEqual({ x: 0.25, y: 0.25, len: 0.1, wid: 0.04, angle: 90 });
    expect(out.floorPlan.elements.map(e => e.kind)).toEqual(["chuppah", "dancefloor"]);
    expect(out.floorPlan.aspect).toBe(1.25);
    expect(out.floorPlan.image).toBe("data:x");
  });
});

describe("applyDetection — the map IS the hall (replace)", () => {
  it("the old tables, their seats, locks, positions and fixtures go; the guests stay", () => {
    n = 0;
    const out = applyDetection(base(), DET, { replace: true, newId });
    expect(out.tables.map(t => t.name)).toEqual(["שולחן 7", "שולחן 8"]);
    expect(out.tables.every(t => t.id.startsWith("n"))).toBe(true);
    expect(out.seating).toEqual({});              // back to the waiting list
    expect(out.lockedTables).toEqual([]);
    expect(Object.keys(out.floorPlan.tablePositions)).toEqual(["n1", "n2"]);
    expect(out.floorPlan.elements.map(e => e.kind)).toEqual(["dancefloor"]);
    expect(out.guests).toHaveLength(2);
  });

  it("does not touch the event it was given", () => {
    const e = base();
    const before = JSON.stringify(e);
    applyDetection(e, DET, { replace: true, newId });
    expect(JSON.stringify(e)).toBe(before);
  });

  it("keeps the ids the detection carries (the confirm screen's preview and its write agree)", () => {
    const det = { ...DET, tables: DET.tables.map((t, i) => ({ ...t, id: `k${i}` })), elements: [{ ...DET.elements[0], id: "f0" }] };
    const out = applyDetection(base(), det, { replace: true, newId });
    expect(out.tables.map(t => t.id)).toEqual(["k0", "k1"]);
    expect(out.floorPlan.elements[0].id).toBe("f0");
  });

  it("an event with no floor plan yet gets one", () => {
    const out = applyDetection({ id: "e", tables: [], seating: {} }, DET, { newId });
    expect(out.floorPlan.image).toBeNull();
    expect(Object.keys(out.floorPlan.tablePositions)).toHaveLength(2);
  });
});

describe("detectionSummary", () => {
  it("counts tables, seats, and the ones to check", () => {
    expect(detectionSummary(DET)).toEqual({ tables: 2, seats: 22, unsure: 1 });
    expect(detectionSummary(null)).toEqual({ tables: 0, seats: 0, unsure: 0 });
  });
});

describe("requestDetection", () => {
  const sb = (result) => ({ functions: { invoke: vi.fn(async () => result) } });
  const IMG = "data:image/png;base64,AAAA";
  const EV = "33333333-3333-4333-8333-333333333333";

  it("sends the bare base64, the real type and the size", async () => {
    const client = sb({ data: { tables: [{}] }, error: null });
    await requestDetection(client, IMG, { width: 10, height: 20 }, EV);
    expect(client.functions.invoke).toHaveBeenCalledWith("detect-floor-plan",
      { body: { imageBase64: "AAAA", mimeType: "image/png", width: 10, height: 20, eventId: EV } });
  });

  it("no tables: a warning with the server's own sentence when it sent one", async () => {
    const r = await requestDetection(sb({ data: { tables: [], note: "זו לא נראית כמו מפה של אולם." }, error: null }), IMG, null, EV);
    expect(r).toEqual({ ok: false, level: "warn", message: "זו לא נראית כמו מפה של אולם." });
  });

  it("the rate limit is a warning, read from the body of a 429", async () => {
    const error = { message: "non-2xx", context: { status: 429, json: async () => ({ error: "rate_limited", note: "יותר מדי" }) } };
    expect(await requestDetection(sb({ data: null, error }), IMG, null, EV)).toMatchObject({ ok: false, level: "warn", message: "יותר מדי" });
  });

  it("a thrown transport error becomes a message, not an exception", async () => {
    const client = { functions: { invoke: vi.fn(async () => { throw new Error("offline"); }) } };
    expect(await requestDetection(client, IMG, null, EV)).toMatchObject({ ok: false, level: "err" });
  });

  // 164 — AI use is counted per event; without the event's cloud id there is
  // nothing to count against, so nothing goes out.
  it("no cloud id: a warning, and no request", async () => {
    const client = sb({ data: { tables: [] }, error: null });
    const r = await requestDetection(client, IMG, null, undefined);
    expect(r).toMatchObject({ ok: false, level: "warn" });
    expect(r.message).toMatch(/לא נשמר/);
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });

  it("the event's cap: the function's note, as a warning — never a payment", async () => {
    const error = { context: { status: 429, json: async () => ({ error: "event_limit", note: "הגעתם למספר הזיהויים לאירוע הזה. כתבו לנו ונפתח לכם עוד." }) } };
    const r = await requestDetection(sb({ data: null, error }), IMG, null, EV);
    expect(r).toEqual({ ok: false, level: "warn", message: "הגעתם למספר הזיהויים לאירוע הזה. כתבו לנו ונפתח לכם עוד." });
  });

  it("an event the server does not know: a warning, not an error", async () => {
    const error = { context: { status: 404, json: async () => ({ error: "event_not_found", note: "" }) } };
    expect(await requestDetection(sb({ data: null, error }), IMG, null, EV)).toMatchObject({ ok: false, level: "warn", message: expect.stringMatching(/לא נשמר/) });
  });

  it("no image: refused without a request", async () => {
    const client = sb({});
    expect((await requestDetection(client, "")).ok).toBe(false);
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });
});

// Owner 11.12 — tables in number order, reserve tables flagged (187a).
describe("applyDetection — order and reserve", () => {
  it("the new tables come out in number order, the venue's (R) flagged as reserve", () => {
    const det = { tables: ["7", "6", "(R)2", "(R)1", "3", "10", "28(R)"].map((label, i) => ({ label, seats: 12, shape: "rect", x: 10 + i, y: 10 })) };
    const out = applyDetection({ tables: [], floorPlan: {} }, det, { replace: true });
    expect(out.tables.map(t => t.name)).toEqual(["רזרבה 1", "רזרבה 2", "שולחן 3", "שולחן 6", "שולחן 7", "שולחן 10", "רזרבה 28"]);
    expect(out.tables.filter(t => t.reserve).map(t => t.name)).toEqual(["רזרבה 1", "רזרבה 2", "רזרבה 28"]);
  });
  it("the host's switch wins over the label", () => {
    const det = { tables: [{ label: "(R)1", reserve: false, seats: 8, x: 1, y: 1 }, { label: "5", reserve: true, seats: 8, x: 2, y: 2 }] };
    const out = applyDetection({ tables: [], floorPlan: {} }, det, { replace: true });
    expect(out.tables.map(t => [t.name, !!t.reserve])).toEqual([["רזרבה 1", false], ["שולחן 5", true]]);
  });
});
