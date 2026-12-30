// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor, act, cleanup } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
vi.mock("../../hooks/usePlan.js", () => ({ usePlan: () => ({ plan: "free", limits: {} }) }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../lib/supabase.js", () => ({ supabase: { functions: { invoke } }, isSupabaseConfigured: true }));
const TableBuilderScreen = (await import("../../screens/TableBuilderScreen.jsx")).default;

/* 195.3 (owner 22.12) — "האולם" and "סקיצת אולם (רשות)" did almost the same
 * thing in two tabs, in no order. One hall tab now: (1) the map, (2) the
 * tables — read off it or chosen, (3) arranging them on the same map. */

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  // A photo of 1200×800 — what the migration reads the proportions from.
  globalThis.Image = class { constructor() { this.naturalWidth = 1200; this.naturalHeight = 800; } set src(_) { setTimeout(() => this.onload?.(), 0); } };
  HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
  HTMLCanvasElement.prototype.toDataURL = () => "data:image/jpeg;base64,AAAA";
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
});

const PHOTO = "data:image/png;base64,AAAA";
const T = (id, name, extra = {}) => ({ id, name, capacity: 10, shape: "round", type: "regular", ...extra });
const guests = (n) => [...Array(n)].map((_, i) => ({ id: "g" + i, name: "אורח " + i, count: 1, rsvp: "confirmed", side: "bride" }));

function Harness({ ev0, onState, toast }) {
  const [ev, setEv] = useState(normalizeEvent(ev0));
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <MemoryRouter><TableBuilderScreen activeEvent={ev} patchEvent={patchEvent} go={vi.fn()} showToast={toast || vi.fn()} /></MemoryRouter>;
}
const mount = (ev0, toast) => {
  let last = normalizeEvent({ id: "e1", name: "x", type: "חתונה", ...ev0 });
  render(<Harness ev0={{ id: "e1", name: "x", type: "חתונה", cloudId: "c1", ...ev0 }} onState={s => { last = s; }} toast={toast} />);
  return () => last;
};
const stepNow = () => screen.getByRole("list", { name: /בניית האולם/ }).querySelector('[aria-current="step"]');
const roomOf = () => {
  const room = screen.getByRole("group", { name: "מפת האולם" });
  room.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 });
  return room;
};

describe("one hall tab, in order (195.3)", () => {
  it("two tabs: the hall and the list — no sketch tab", () => {
    mount({ guests: guests(20), tables: [] });
    const tabs = screen.getAllByRole("button", { pressed: true }).concat(screen.getAllByRole("button", { pressed: false }))
      .filter(b => b.closest("[data-tour='tables.tabs']"));
    expect(tabs.map(b => b.textContent.trim()).sort()).toEqual(["האולם", "רשימת שולחנות"].sort());
    expect(screen.queryByText(/סקיצת אולם/)).toBeNull();
  });

  it("an empty event is on step 1: the map comes first, building in taps second", () => {
    mount({ guests: guests(20), tables: [] });
    expect(stepNow().textContent).toMatch(/מפת האולם/);
    const card = document.querySelector("[data-tour='tables.quick']");
    const map = within(card).getByRole("button", { name: /יש לכם מפה מהאולם/ });
    const build = within(card).getByRole("button", { name: /בנו לי את האולם/ });
    // The map before the build, in the page's order.
    expect(map.compareDocumentPosition(build) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a photo up and no tables is step 2: read it with the AI, or choose — and the tables chosen wait in the tray (195 d4)", async () => {
    const toast = vi.fn();
    const state = mount({ guests: guests(20), tables: [], floorPlan: { image: PHOTO, aspect: 1.5, tablePositions: {} } }, toast);
    expect(stepNow().textContent).toMatch(/השולחנות/);
    expect(screen.getByRole("button", { name: /זהו את השולחנות בצילום/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: "הצילום של מפת האולם" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /הכינו את השולחנות/ }));
    const ev = state();
    expect(ev.tables.length).toBe(2);
    // Not spread over the photo: every one waits for the host to place it.
    expect(ev.floorPlan.tablePositions).toEqual({});
    expect(ev.floorPlan.image).toBe(PHOTO);
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/2 שולחנות מחכים מתחת למפה/));
    // Step 3, on the map, the photo under it, the tray beside it.
    expect(stepNow().textContent).toMatch(/סידור על המפה/);
    expect(roomOf().querySelector("img")?.getAttribute("src")).toBe(PHOTO);
    const dock = document.querySelector("[data-tour='tables.dock']");
    expect(within(dock).getByText("עוד 2 מתוך 2")).toBeTruthy();
    expect(within(dock).getAllByRole("button", { name: /^מקמו את שולחן \d במפה$/ })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /על הצילום|הניחו במפה|פרסו/ })).toBeNull();
  });

  // The photo is kept the moment it is picked, which takes the hall from step
  // 1 to step 2 — the reading and its confirm screen must survive that.
  it("a map uploaded on step 1 is read, and its confirm screen comes up — then the hall is built from it", async () => {
    invoke.mockResolvedValueOnce({ data: { planType: "event_hall", aspect: 1.5, totalDetected: 2, note: null, remaining: 9,
      tables: [{ index: 1, seats: 10, shape: "round", label: "1", confidence: "high", x: 30, y: 40, len: 8, wid: 8, angle: 0 },
               { index: 2, seats: 10, shape: "round", label: "2", confidence: "high", x: 70, y: 40, len: 8, wid: 8, angle: 0 }],
      elements: [] }, error: null });
    const state = mount({ guests: guests(20), tables: [] });
    fireEvent.change(screen.getByTestId("hall-map-file"), { target: { files: [new File(["x"], "hall.png", { type: "image/png" })] } });
    const review = await screen.findByRole("heading", { name: "ככה זיהינו את האולם — נכון?" });
    expect(state().floorPlan.image).toBe("data:image/jpeg;base64,AAAA");
    expect(state().tables).toHaveLength(0);
    fireEvent.click(within(review.closest("dialog")).getByRole("button", { name: /נכון — בנו את האולם/ }));
    expect(state().tables.map(t => t.name)).toEqual(["שולחן 1", "שולחן 2"]);
    expect(stepNow().textContent).toMatch(/סידור על המפה/);
  });

  it("a hall built in taps stays a grid until the host asks — 'פרסו' puts every table on a map", () => {
    const state = mount({ guests: guests(20), tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2"), T("t3", "שולחן 3")] });
    expect(stepNow().textContent).toMatch(/סידור על המפה/);
    expect(screen.queryByRole("group", { name: "מפת האולם" })).toBeNull();
    expect(state().floorPlan).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "פרסו את השולחנות על מפה" }));
    const fp = state().floorPlan;
    expect(fp.aspect).toBe(1.5);
    expect(Object.keys(fp.tablePositions).sort()).toEqual(["t1", "t2", "t3"]);
    expect(screen.getByRole("group", { name: "מפת האולם" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^שולחן 1, .*גררו/ })).toBeTruthy();
  });
});

describe("a sketch from before opens in the merged tab (195.3)", () => {
  // Uploaded on the old sketch tab before 158: a photo, tables placed on it by
  // hand (no `len`), and no proportions stored.
  const legacy = () => ({
    guests: guests(4),
    tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")],
    floorPlan: { image: PHOTO, tablePositions: { t1: { x: 0.3, y: 0.4, size: 1.2 }, t2: { x: 0.7, y: 0.4 } },
      elements: [{ id: "f1", kind: "bar", x: 0.5, y: 0.8, size: 1 }] },
  });

  it("its proportions are read off the photo, and it is drawn as that map with the photo under it", async () => {
    const state = mount(legacy());
    await waitFor(() => expect(state().floorPlan.aspect).toBe(1.5));
    const room = roomOf();
    expect(room.querySelector("img").getAttribute("src")).toBe(PHOTO);
    expect(within(room).getByRole("button", { name: /^שולחן 1, / })).toBeTruthy();
    expect(within(room).getByRole("button", { name: /^בר — / })).toBeTruthy();
    // Nothing else was touched.
    expect(state().floorPlan.tablePositions).toEqual(legacy().floorPlan.tablePositions);
    expect(screen.getByRole("button", { name: /הצילום מתחת למפה/, pressed: true })).toBeTruthy();
    // Its tables were placed by hand, never read: the AI can still read the photo.
    expect(screen.getByRole("button", { name: /זהו את השולחנות בצילום/ })).toBeTruthy();
  });

  it("the photo can be taken from under the map, and put back", async () => {
    const state = mount(legacy());
    await waitFor(() => expect(state().floorPlan.aspect).toBe(1.5));
    fireEvent.click(screen.getByRole("button", { name: /הצילום מתחת למפה/ }));
    expect(roomOf().querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /הצילום מתחת למפה/ }));
    expect(roomOf().querySelector("img")).not.toBeNull();
  });

  it("a map the AI read is drawn without its photo by default — the drawing is the map", () => {
    mount({ ...legacy(), floorPlan: { ...legacy().floorPlan, aspect: 1.5,
      tablePositions: { t1: { x: 0.3, y: 0.4, len: 0.08 }, t2: { x: 0.7, y: 0.4, len: 0.08 } } } });
    expect(roomOf().querySelector("img")).toBeNull();
    expect(screen.getByRole("button", { name: /הצילום מתחת למפה/, pressed: false })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /זהו את השולחנות בצילום/ })).toBeNull();
  });
});

describe("arranging on the map (195.3)", () => {
  const mapped = () => ({
    guests: guests(4),
    tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2"), T("t3", "שולחן 3")],
    floorPlan: { aspect: 1.5, image: null,
      tablePositions: { t1: { x: 0.3, y: 0.4, len: 0.08, angle: 30 }, t2: { x: 0.7, y: 0.4, len: 0.08 } },
      elements: [{ id: "f1", kind: "stage", x: 0.5, y: 0.1 }] },
  });

  it("a mouse drags a table: it moves by the distance dragged, keeps its angle, and opens no sheet", () => {
    const state = mount(mapped());
    roomOf();
    const btn = screen.getByRole("button", { name: /^שולחן 1, / });
    fireEvent.pointerDown(btn, { pointerType: "mouse", button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 130, clientY: 120 });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 140 });
    fireEvent.pointerUp(window, { clientX: 160, clientY: 140 });
    fireEvent.click(btn);
    const p = state().floorPlan.tablePositions.t1;
    expect(p.x).toBeCloseTo(0.3 + 60 / 600, 3);
    expect(p.y).toBeCloseTo(0.4 + 40 / 400, 3);
    expect(p.angle).toBe(30);
    expect(p.len).toBe(0.08);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a press that does not move is a tap: the table opens, nothing moves", () => {
    const state = mount(mapped());
    roomOf();
    const btn = screen.getByRole("button", { name: /^שולחן 1, / });
    fireEvent.pointerDown(btn, { pointerType: "mouse", button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 103, clientY: 101 });
    fireEvent.pointerUp(window, { clientX: 103, clientY: 101 });
    fireEvent.click(btn);
    expect(state().floorPlan.tablePositions.t1.x).toBe(0.3);
    expect(screen.getByRole("dialog", { name: "שולחן 1" })).toBeTruthy();
  });

  it("the arrow keys move a table (1%, 5% with Shift), and keep its focus", () => {
    const state = mount(mapped());
    const btn = screen.getByRole("button", { name: /^שולחן 2, / });
    btn.focus();
    fireEvent.keyDown(btn, { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByRole("button", { name: /^שולחן 2, / }), { key: "ArrowDown", shiftKey: true });
    const p = state().floorPlan.tablePositions.t2;
    expect(p.x).toBeCloseTo(0.69, 3);
    expect(p.y).toBeCloseTo(0.45, 3);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^שולחן 2, / }));
  });

  it("a fixture moves too — dragged, or with the arrows", () => {
    const state = mount(mapped());
    roomOf();
    const stage = screen.getByRole("button", { name: /^במה — / });
    fireEvent.pointerDown(stage, { pointerType: "mouse", button: 0, clientX: 300, clientY: 40 });
    fireEvent.pointerMove(window, { clientX: 360, clientY: 80 });
    fireEvent.pointerUp(window, {});
    fireEvent.click(stage);
    expect(screen.queryByRole("dialog")).toBeNull();
    let f = state().floorPlan.elements[0];
    expect(f.x).toBeCloseTo(0.6, 3);
    expect(f.y).toBeCloseTo(0.2, 3);
    fireEvent.keyDown(screen.getByRole("button", { name: /^במה — / }), { key: "ArrowRight" });
    f = state().floorPlan.elements[0];
    expect(f.x).toBeCloseTo(0.61, 3);
  });

  it("'מה עוד יש באולם?' adds a dance floor to the map, where it is emptiest", () => {
    const state = mount(mapped());
    fireEvent.click(within(document.querySelector("[data-tour='tables.fixtures']")).getByRole("button", { name: /רחבת ריקודים/ }));
    const els = state().floorPlan.elements;
    expect(els).toHaveLength(2);
    expect(els[1].kind).toBe("dancefloor");
    // Not on a table.
    for (const p of [{ x: 0.3, y: 0.4 }, { x: 0.7, y: 0.4 }]) expect(Math.hypot(els[1].x - p.x, els[1].y - p.y)).toBeGreaterThan(0.1);
    expect(within(roomOf()).getByRole("button", { name: /^רחבת ריקודים — / })).toBeTruthy();
  });

  it("− / + resize every table on the map; the table's sheet resizes one, or takes it off the map", () => {
    const state = mount(mapped());
    fireEvent.click(screen.getByRole("button", { name: "הגדילו את כל השולחנות" }));
    expect(state().floorPlan.tablePositions.t1.size).toBe(1.1);
    expect(state().floorPlan.tablePositions.t2.size).toBe(1.1);
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 2, / }));
    const sheet = screen.getByRole("dialog", { name: "שולחן 2" });
    fireEvent.click(within(sheet).getByRole("button", { name: "הקטינו את השולחן במפה" }));
    expect(state().floorPlan.tablePositions.t2.size).toBe(1);
    expect(state().floorPlan.tablePositions.t1.size).toBe(1.1);
    fireEvent.click(within(sheet).getByRole("button", { name: "הורידו מהמפה" }));
    expect(state().floorPlan.tablePositions.t2).toBeUndefined();
    expect(screen.getByRole("button", { name: "מקמו את שולחן 2 במפה" })).toBeTruthy();
  });

  // 195 decision 4: no button dumps every waiting table on the map at once.
  it("no 'put them all on the map' — the tray counts what is left, and a mouse drags a chip onto the map", () => {
    const state = mount(mapped());
    expect(screen.queryByRole("button", { name: /הניחו במפה/ })).toBeNull();
    const dock = document.querySelector("[data-tour='tables.dock']");
    expect(within(dock).getByText("עוד שולחן אחד מתוך 3")).toBeTruthy();
    roomOf();
    const chip = within(dock).getByRole("button", { name: "מקמו את שולחן 3 במפה" });
    fireEvent.pointerDown(chip, { pointerType: "mouse", button: 0, clientX: 300, clientY: 700 });
    fireEvent.pointerMove(window, { clientX: 280, clientY: 500 });
    // A copy of its drawing follows the pointer, and the room says it takes it.
    expect(document.body.querySelector(":scope > div[aria-hidden='true'] svg")).toBeTruthy();
    fireEvent.pointerMove(window, { clientX: 150, clientY: 300 });
    expect(roomOf().hasAttribute("data-drop-over")).toBe(true);
    fireEvent.pointerUp(window, { clientX: 150, clientY: 300 });
    expect(state().floorPlan.tablePositions.t3).toEqual({ x: 0.25, y: 0.75 });
    expect(state().floorPlan.tablePositions.t1).toEqual(mapped().floorPlan.tablePositions.t1);
    expect(document.body.querySelector(":scope > div[aria-hidden='true'] svg")).toBeNull();
    expect(roomOf().hasAttribute("data-drop-over")).toBe(false);
    expect(within(document.querySelector("[data-tour='tables.dock']")).getByText("כל 3 השולחנות במפה ✓")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^מקמו את/ })).toBeNull();
    // The placed table has the focus, not <body>.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^שולחן 3, .*לחצו לעריכה/ }));
  });

  it("a chip dropped off the map stays in the tray; a touch never drags — its tap chooses the table, then a tap places it", async () => {
    const state = mount(mapped());
    roomOf();
    const chip = () => screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" });
    fireEvent.pointerDown(chip(), { pointerType: "mouse", button: 0, clientX: 300, clientY: 700 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 600 });
    fireEvent.pointerUp(window, { clientX: 300, clientY: 600 });
    fireEvent.click(chip(), { detail: 1 });   // the click that ends the drag is not a tap
    expect(state().floorPlan.tablePositions.t3).toBeUndefined();
    expect(screen.queryByText(/לחצו במפה איפה לשים/)).toBeNull();
    // A drag that ended off the chip fires no click on it — and does not eat
    // the next one: Enter on the chip right after still chooses it.
    fireEvent.pointerDown(chip(), { pointerType: "mouse", button: 0, clientX: 300, clientY: 700 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 600 });
    fireEvent.pointerUp(window, { clientX: 300, clientY: 600 });
    fireEvent.click(chip(), { detail: 0 });
    expect(screen.getByText(/לחצו במפה איפה לשים את "שולחן 3"/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    // Nor a tap a moment later (a finger, after the mouse).
    fireEvent.pointerDown(chip(), { pointerType: "mouse", button: 0, clientX: 300, clientY: 700 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 600 });
    fireEvent.pointerUp(window, { clientX: 300, clientY: 600 });
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    fireEvent.click(chip(), { detail: 1 });
    expect(screen.getByText(/לחצו במפה איפה לשים את "שולחן 3"/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    // A finger: nothing follows it…
    fireEvent.pointerDown(chip(), { pointerType: "touch", button: 0, clientX: 300, clientY: 700 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 300 });
    expect(document.body.querySelector(":scope > div[aria-hidden='true'] svg")).toBeNull();
    fireEvent.pointerUp(window, { clientX: 150, clientY: 300 });
    expect(state().floorPlan.tablePositions.t3).toBeUndefined();
    // …its tap chooses the table, and the next tap on the map puts it there.
    fireEvent.click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(roomOf(), { clientX: 300, clientY: 200 });
    expect(state().floorPlan.tablePositions.t3).toEqual({ x: 0.5, y: 0.5 });
  });

  // 195 decision 7: a deleted fixture comes back, exactly, for 6 seconds.
  const withFixtures = () => ({ ...mapped(), floorPlan: { ...mapped().floorPlan, elements: [
    { id: "f1", kind: "stage", label: "במה מרכזית", x: 0.42, y: 0.12, len: 0.3, wid: 0.1, angle: 15, size: 1.3 },
    { id: "f2", kind: "bar", x: 0.9, y: 0.85 },
  ] } });
  const deleteStage = () => {
    fireEvent.click(screen.getByRole("button", { name: /^במה מרכזית — / }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "במה מרכזית" })).getByRole("button", { name: "מחקו מהמפה" }));
  };

  it("deleting a fixture offers 'החזירו', which brings it back exactly — place, size, angle, name, order", () => {
    vi.useFakeTimers();
    try {
      const state = mount(withFixtures());
      deleteStage();
      expect(state().floorPlan.elements.map(e => e.id)).toEqual(["f2"]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText('מחקנו את "במה מרכזית" מהמפה')).toBeTruthy();
      const undo = screen.getByRole("button", { name: "החזירו" });
      // The fixture that opened the sheet is gone: focus is on the offer.
      expect(document.activeElement).toBe(undo);
      act(() => { vi.advanceTimersByTime(5900); });
      fireEvent.click(screen.getByRole("button", { name: "החזירו" }));
      expect(state().floorPlan.elements).toEqual(withFixtures().floorPlan.elements);
      expect(screen.queryByRole("button", { name: "החזירו" })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^במה מרכזית — / }));
    } finally { vi.useRealTimers(); }
  });

  it("after 6 seconds the offer is gone and the fixture stays deleted", () => {
    vi.useFakeTimers();
    try {
      const state = mount(withFixtures());
      deleteStage();
      act(() => { vi.advanceTimersByTime(6000); });
      expect(screen.queryByRole("button", { name: "החזירו" })).toBeNull();
      expect(screen.queryByText(/מחקנו את/)).toBeNull();
      expect(state().floorPlan.elements.map(e => e.id)).toEqual(["f2"]);
      // Focus does not fall to <body> with the offer.
      expect(document.activeElement?.closest("[data-tour='tables.fixtures']")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it("'הורידו מהמפה' puts a table back in the tray, and it can be placed again", () => {
    const toast = vi.fn();
    const state = mount(mapped(), toast);
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, / }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "שולחן 1" })).getByRole("button", { name: "הורידו מהמפה" }));
    expect(state().floorPlan.tablePositions.t1).toBeUndefined();
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/"שולחן 1" חזר לשולחנות שמחכים/));
    const dock = document.querySelector("[data-tour='tables.dock']");
    expect(within(dock).getByText("עוד 2 מתוך 3")).toBeTruthy();
    expect(within(dock).getByRole("button", { name: "מקמו את שולחן 1 במפה" })).toBeTruthy();
    // Every table off the map: still the map, all of them in the tray.
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 2, / }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "שולחן 2" })).getByRole("button", { name: "הורידו מהמפה" }));
    expect(screen.getByRole("group", { name: "מפת האולם" })).toBeTruthy();
    expect(within(document.querySelector("[data-tour='tables.dock']")).getByText("עוד 3 מתוך 3")).toBeTruthy();
  });

  it("the whole-hall window does not move tables — a tap there still goes back to editing", async () => {
    mount(mapped());
    fireEvent.click(screen.getByRole("button", { name: "לראות את כל האולם" }));
    const whole = screen.getByRole("dialog", { name: "האולם כולו" });
    await act(async () => {});
    for (const b of within(whole).queryAllByRole("button", { name: /^שולחן / })) expect(b.getAttribute("aria-label")).not.toMatch(/גררו/);
  });
});

// 195 round 3 (owner 30.12): the tray opens and closes — closed, a thin bar
// with the count; the choice is kept on this device.
describe("the tray opens and closes (195 round 3)", () => {
  const three = (positions) => ({
    guests: guests(4),
    tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2"), T("t3", "שולחן 3")],
    floorPlan: { aspect: 1.5, image: null, tablePositions: positions, elements: [] },
  });
  const toggle = () => within(document.querySelector("[data-tour='tables.dock']")).getByRole("button", { name: /במגש|הסתרת המגש/ });
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("open by default; closed it is a bar with the count, the chips hidden — and closed again after a remount", () => {
    mount(three({ t1: { x: 0.3, y: 0.4 }, t2: { x: 0.7, y: 0.4 } }));
    const btn = toggle();
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(btn.tagName).toBe("BUTTON");
    expect(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" })).toBeTruthy();
    fireEvent.click(btn);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().textContent).toBe("שולחן אחד במגש");
    expect(document.querySelector("[data-tour='tables.dock']").getAttribute("data-tray")).toBe("closed");
    expect(screen.queryByRole("button", { name: "מקמו את שולחן 3 במפה" })).toBeNull();
    expect(document.getElementById(toggle().getAttribute("aria-controls")).hidden).toBe(true);
    expect(localStorage.getItem("unica_hall_tray_v1")).toBe("closed");
    cleanup();
    mount(three({ t1: { x: 0.3, y: 0.4 } }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().textContent).toBe("2 שולחנות במגש");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "מקמו את שולחן 2 במפה" })).toBeTruthy();
    expect(localStorage.getItem("unica_hall_tray_v1")).toBe("open");
  });

  it("the map empty of tables: open even if it was closed last time; a click still closes it", () => {
    localStorage.setItem("unica_hall_tray_v1", "closed");
    mount(three({}));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("button", { name: /^מקמו את שולחן \d במפה$/ })).toHaveLength(3);
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().textContent).toBe("3 שולחנות במגש");
  });

  it("nothing waiting: no toggle", () => {
    localStorage.setItem("unica_hall_tray_v1", "closed");
    mount(three({ t1: { x: 0.3, y: 0.4 }, t2: { x: 0.7, y: 0.4 }, t3: { x: 0.5, y: 0.7 } }));
    const dock = document.querySelector("[data-tour='tables.dock']");
    expect(within(dock).queryByRole("button", { name: /במגש|הסתרת המגש/ })).toBeNull();
    expect(within(dock).getByText("כל 3 השולחנות במפה ✓")).toBeTruthy();
  });
});
