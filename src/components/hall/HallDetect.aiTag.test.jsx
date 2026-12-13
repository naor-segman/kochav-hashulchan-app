// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test/dom.js";

/* 174 — the owner said "כן" (13.12) to the "✦ AI" tag on "העלו את מפת האולם".
   164: a button that runs AI for the host carries the tag. Both forms of the
   button — the big one on an empty hall and the quiet one beside the hall —
   and the sketch editor's own "זיהוי שולחנות אוטומטי", which runs the same
   reading. */

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
vi.mock("../../hooks/usePlan.js", () => ({ usePlan: () => ({ plan: "free", limits: {} }) }));
vi.mock("../../lib/supabase.js", () => ({ supabase: { functions: { invoke: vi.fn() } }, isSupabaseConfigured: true }));
const { default: HallDetect } = await import("./HallDetect.jsx");
const { default: FloorPlanEditor } = await import("../floorplan/FloorPlanEditor.jsx");

const EV = { id: "e1", name: "e", guests: [], tables: [], seating: {}, cloudId: "c1" };
const tagIn = (el) => el.querySelector("[data-ai-tag]");

describe("✦ AI on the venue-map buttons (174)", () => {
  it("the big button on an empty hall carries the tag", () => {
    render(<MemoryRouter><HallDetect ev={EV} patchEvent={vi.fn()} showToast={vi.fn()} prominent /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /יש לכם מפה מהאולם/ });
    expect(tagIn(btn)?.textContent).toBe("✦ AI");
    // The star is decoration; the accessible name ends in "AI".
    expect(btn.textContent).toMatch(/✦ AI/);
  });

  it("the quiet 'העלו את מפת האולם' carries it", () => {
    render(<MemoryRouter><HallDetect ev={{ ...EV, tables: [{ id: "t1", capacity: 10 }] }} patchEvent={vi.fn()} showToast={vi.fn()} /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /העלו את מפת האולם/ });
    expect(tagIn(btn)?.textContent).toBe("✦ AI");
  });

  it("the sketch editor's automatic detection carries it", () => {
    render(<MemoryRouter><FloorPlanEditor ev={{ ...EV, floorPlan: { image: "data:image/png;base64,AA", tablePositions: {} } }}
      patchEvent={vi.fn()} showToast={vi.fn()} /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /זיהוי שולחנות אוטומטי/ });
    expect(tagIn(btn)?.textContent).toBe("✦ AI");
  });
});
