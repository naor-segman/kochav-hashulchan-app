// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "../../test/dom.js";

// A build with no cloud (dist-local), whatever the environment says.
vi.mock("../../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: false }));
vi.mock("../../hooks/usePlan.js", () => ({ usePlan: () => ({ plan: "free", limits: {} }) }));
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: FloorPlanEditor } = await import("./FloorPlanEditor.jsx");

/* 192 — the sketch editor, the audit's findings pinned. */

const IMG = "data:image/png;base64,AA";
const tables = [{ id: "t1", name: "שולחן 1", capacity: 10, shape: "round" },
                { id: "t2", name: "שולחן 2", capacity: 10, shape: "round" }];

function Harness({ ev0, onState }) {
  const [ev, setEv] = useState({ id: "e1", name: "e", guests: [], seating: {}, tables, ...ev0 });
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState?.(next); return next; });
  return <FloorPlanEditor ev={ev} patchEvent={patchEvent} showToast={vi.fn()} />;
}
const mount = (ev0) => {
  let last = null;
  const r = render(<Harness ev0={ev0} onState={s => { last = s; }} />);
  return { ...r, state: () => last };
};

describe("a fixture of a kind the list does not know (192 T-10)", () => {
  it("is drawn on the sketch under its own name, and can be removed there", () => {
    const { state } = mount({ floorPlan: { image: IMG, tablePositions: {}, elements: [
      { id: "f1", kind: "dancefloor", x: 0.5, y: 0.5 },
      { id: "f2", kind: "other", label: "פסנתר", x: 0.2, y: 0.2 },
      { id: "f3", kind: "other", x: 0.8, y: 0.8 },
    ] } });
    expect(screen.getByText("פסנתר")).toBeTruthy();
    expect(screen.getByText("אחר")).toBeTruthy();
    fireEvent.click(screen.getByText("פסנתר"));
    fireEvent.click(screen.getByRole("button", { name: "הסירו פסנתר" }));
    expect(state().floorPlan.elements.map(e => e.id)).toEqual(["f1", "f3"]);
  });
});

describe("no cloud, no AI button (192 T-17)", () => {
  it("the sketch toolbar has no disabled 'זיהוי' and no note about Anthropic", () => {
    mount({ floorPlan: { image: IMG, tablePositions: {} } });
    expect(screen.getByRole("button", { name: /סדרו את השולחנות/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /זיהוי שולחנות אוטומטי/ })).toBeNull();
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });
});

describe("a landmark on the sketch answers the keyboard (192 AV-17)", () => {
  it("is focusable; the arrows move it, Shift moves it further, Delete removes it", () => {
    const { state } = mount({ floorPlan: { image: IMG, tablePositions: {}, elements: [{ id: "f1", kind: "stage", x: 0.5, y: 0.5 }] } });
    const m = screen.getByRole("group", { name: "במה — הזיזו עם החצים" });
    expect(m.tabIndex).toBe(0);
    fireEvent.keyDown(m, { key: "ArrowRight" });
    expect(state().floorPlan.elements[0]).toMatchObject({ x: 0.51, y: 0.5 });
    fireEvent.keyDown(m, { key: "ArrowUp", shiftKey: true });
    expect(state().floorPlan.elements[0]).toMatchObject({ x: 0.51, y: 0.45 });
    fireEvent.keyDown(m, { key: "Delete" });
    expect(state().floorPlan.elements).toEqual([]);
  });
});

describe("a landmark removed from the keyboard hands focus on (192 AV-17, verifier)", () => {
  const els = [{ id: "f1", kind: "stage", x: 0.3, y: 0.5 }, { id: "f2", kind: "bar", x: 0.7, y: 0.5 }];
  it("Delete on one moves focus to the next landmark, not to <body>", () => {
    mount({ floorPlan: { image: IMG, tablePositions: {}, elements: els } });
    const m = screen.getByRole("group", { name: "במה — הזיזו עם החצים" });
    m.focus();
    fireEvent.keyDown(m, { key: "Delete" });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "בר — הזיזו עם החצים" }));
  });
  it("the last one gone, focus goes to the landmark palette", () => {
    mount({ floorPlan: { image: IMG, tablePositions: {}, elements: [els[1]] } });
    fireEvent.click(screen.getByRole("group", { name: "בר — הזיזו עם החצים" }));
    const x = screen.getByRole("button", { name: "הסירו בר" });
    x.focus();
    fireEvent.click(x);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement.closest('[data-tour="tables.fixtures"]')).toBeTruthy();
  });
});

/* 192 T-04 / T-05 were guarded only by the browser harness (verifier). */
describe("on a touch screen a swipe over a table does not drag it (192 T-04)", () => {
  const chip = (name) => screen.getByLabelText(new RegExp("^" + name + ", .*גררו כדי להזיז"));
  const dragging = (name) => /chipDragging/.test(chip(name).closest("[data-table-chip]").className);
  const ev0 = { floorPlan: { image: IMG, tablePositions: { t1: { x: 0.3, y: 0.3 }, t2: { x: 0.7, y: 0.3 } } } };

  it("(control) a mouse that presses and moves 10px picks the table up", async () => {
    mount(ev0);
    fireEvent.mouseDown(chip("שולחן 1"), { button: 0, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(document, { clientX: 110, clientY: 100 });
    expect(dragging("שולחן 1")).toBe(true);
    fireEvent.mouseUp(document, { clientX: 110, clientY: 100 });
    // dnd-kit swallows clicks on the document for 50ms after a drag ends;
    // left armed, it ate the first click of the next test.
    await new Promise(r => setTimeout(r, 80));
  });
  it("a finger's pointer events — a quick swipe — do not: touch is the TouchSensor's alone", () => {
    mount(ev0);
    fireEvent.pointerDown(chip("שולחן 1"), { pointerType: "touch", isPrimary: true, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(document, { pointerType: "touch", isPrimary: true, clientX: 100, clientY: 60 });
    expect(dragging("שולחן 1")).toBe(false);
    fireEvent.pointerUp(document, { pointerType: "touch", isPrimary: true, clientX: 100, clientY: 60 });
  });
});

describe("tables the venue map measured are drawn at the map's sizes (192 T-05)", () => {
  const svgW = (name) => Number(screen.getByLabelText(new RegExp("^" + name + ", .*גררו כדי להזיז")).querySelector("svg").getAttribute("width"));
  it("a table the map measured twice as long is drawn about twice as wide, not one size for all", () => {
    mount({ floorPlan: { image: IMG, tablePositions: { t1: { x: 0.3, y: 0.3, len: 0.05 }, t2: { x: 0.7, y: 0.3, len: 0.1 } } } });
    const a = svgW("שולחן 1"), b = svgW("שולחן 2");
    expect(b / a).toBeGreaterThan(1.8);
    expect(b / a).toBeLessThan(2.2);
  });
});

/* 192 r3 (T-13 regression): the bar's ✕ — always there on a touch screen,
   with a finger's reach drawn over table 28 — took that table's taps, and one
   tap removed the bar with no word and no way back. */
describe("a landmark's ✕ is there only once the landmark is picked, and a removal can be taken back (192 r3 T-13)", () => {
  const els = [{ id: "f1", kind: "stage", x: 0.3, y: 0.5 }, { id: "f2", kind: "bar", x: 0.7, y: 0.5 }, { id: "f3", kind: "dancefloor", x: 0.5, y: 0.2 }];
  const mark = (name) => screen.getByRole("group", { name: name + " — הזיזו עם החצים" });
  const ev0 = { floorPlan: { image: IMG, tablePositions: { t1: { x: 0.7, y: 0.45 } }, elements: els } };

  it("no landmark offers a ✕ until it is tapped; a tap on it brings its own ✕ only", () => {
    mount(ev0);
    expect(screen.queryAllByRole("button", { name: /^הסירו (במה|בר|רחבת ריקודים)$/ })).toHaveLength(0);
    fireEvent.click(mark("בר"));
    expect(screen.getAllByRole("button", { name: /^הסירו (במה|בר|רחבת ריקודים)$/ }).map(b => b.getAttribute("aria-label"))).toEqual(["הסירו בר"]);
  });

  it("picking a table, or the bare sketch, puts the ✕ away again", () => {
    mount(ev0);
    fireEvent.click(mark("בר"));
    fireEvent.click(screen.getByLabelText(/^שולחן 1, .*גררו כדי להזיז/));
    expect(screen.queryByRole("button", { name: "הסירו בר" })).toBeNull();
    fireEvent.click(mark("בר"));
    fireEvent.click(screen.getByAltText("מפת אולם"));
    expect(screen.queryByRole("button", { name: "הסירו בר" })).toBeNull();
  });

  it("removed, it says so and offers \"החזירו\", which puts it back in its place in the list", () => {
    const { state } = mount(ev0);
    fireEvent.click(mark("בר"));
    fireEvent.click(screen.getByRole("button", { name: "הסירו בר" }));
    expect(state().floorPlan.elements.map(e => e.id)).toEqual(["f1", "f3"]);
    expect(screen.getByText(/הוסר מהסקיצה/).textContent).toContain("בר");
    fireEvent.click(screen.getByRole("button", { name: "החזירו" }));
    expect(state().floorPlan.elements).toEqual(els);
    expect(screen.queryByRole("button", { name: "החזירו" })).toBeNull();
  });

  it("removed by the keyboard, focus moves to the next landmark without a ✕ on it", () => {
    mount(ev0);
    const m = screen.getByRole("group", { name: "במה — הזיזו עם החצים" });
    m.focus();
    fireEvent.keyDown(m, { key: "Delete" });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "בר — הזיזו עם החצים" }));
    expect(screen.queryByRole("button", { name: "הסירו בר" })).toBeNull();
    expect(screen.getByRole("button", { name: "החזירו" })).toBeTruthy();
  });
});
