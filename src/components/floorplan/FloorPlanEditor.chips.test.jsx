// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "../../test/dom.js";

vi.mock("../../hooks/usePlan.js", () => ({ usePlan: () => ({ plan: "free", limits: {} }) }));
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: FloorPlanEditor } = await import("./FloorPlanEditor.jsx");
const { default: VenueCanvas } = await import("./VenueCanvas.jsx");

/* 157 (owner, 7.12): "להוריד את החלק של סידור האנשים בשולחנות… גם את האנשים
   שיושבים בשולחן, ושתהיה אפשרות לשחק עם הגודל. שישאר רק המספר שולחן וכמה
   מתוך כמה". */

const guests = [
  { id: "g1", name: "דנה כהן", count: 2 },
  { id: "g2", name: "יוסי לוי", count: 1 },
  { id: "g3", name: "מיכל אברהם", count: 1 },     // not seated
];
const EV = {
  id: "e1", name: "e", guests,
  tables: [{ id: "t1", name: "שולחן 4", capacity: 10, shape: "round" },
           { id: "t2", name: "שולחן 5", capacity: 3, shape: "rect" }],
  seating: { g1: "t1", g2: "t2" },
  floorPlan: { image: "data:image/png;base64,AA", tablePositions: { t1: { x: 0.3, y: 0.4 }, t2: { x: 0.6, y: 0.4, size: 1.5 } } },
};

function Harness({ onState }) {
  const [ev, setEv] = useState(EV);
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <FloorPlanEditor ev={ev} patchEvent={patchEvent} showToast={vi.fn()} />;
}

describe("FloorPlanEditor — a table is its number and its count (157)", () => {
  it("shows 'N מתוך M' and no one's name", () => {
    const { container } = render(<Harness onState={() => {}} />);
    const chips = [...container.querySelectorAll("[data-table-chip]")];
    expect(chips.map(c => c.textContent.replace(/\s+/g, " "))).toEqual(
      expect.arrayContaining([expect.stringContaining("2 מתוך 10"), expect.stringContaining("1 מתוך 3")]));
    expect(container.textContent).not.toMatch(/דנה כהן|יוסי לוי|מיכל אברהם/);
    expect(container.textContent).not.toMatch(/\d+\/\d+/);       // never "2/10"
    expect(container.textContent).not.toContain("לא משובצים");
  });

  it("− and + resize every table on the sketch, within the limits", () => {
    let last = null;
    render(<Harness onState={s => { last = s; }} />);
    fireEvent.click(screen.getByRole("button", { name: "הגדילו את כל השולחנות" }));
    expect(last.floorPlan.tablePositions).toEqual({ t1: { x: 0.3, y: 0.4, size: 1.1 }, t2: { x: 0.6, y: 0.4, size: 1.6 } });
    for (let i = 0; i < 30; i++) fireEvent.click(screen.getByRole("button", { name: "הקטינו את כל השולחנות" }));
    expect(last.floorPlan.tablePositions.t1.size).toBe(0.6);
    expect(last.floorPlan.tablePositions.t2.size).toBe(0.6);
  });

  it("the full name is still the chip's accessible name", () => {
    render(<Harness onState={() => {}} />);
    expect(screen.getByLabelText(/^שולחן 4, 2 מתוך 10/)).toBeTruthy();
  });
});

describe("VenueCanvas — the generated hall says how full, in words (157)", () => {
  it("prints 'N מתוך M' under each table", () => {
    const { container } = render(<VenueCanvas tables={EV.tables} guests={guests} seating={EV.seating} />);
    const counts = [...container.querySelectorAll("text")].map(t => t.textContent).filter(t => t.includes("מתוך"));
    expect(counts).toEqual(["2 מתוך 10", "1 מתוך 3"]);
  });
});
