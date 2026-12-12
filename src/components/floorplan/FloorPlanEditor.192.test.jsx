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
    const x = screen.getByRole("button", { name: "הסירו בר" });
    x.focus();
    fireEvent.click(x);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement.closest('[data-tour="tables.fixtures"]')).toBeTruthy();
  });
});
