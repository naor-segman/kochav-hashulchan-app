// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within } from "../../test/dom.js";

/* 192 T-03 — a signed-out host's venue map. The reading runs on our server and
   is counted against the event's cloud row, so without an account it can never
   work; the host was told "חכו רגע ונסו שוב" and the photo was written into the
   event anyway. Now the account comes first, before any file is picked. */

const auth = { user: null };
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: auth.user, loading: false }),
  AuthProvider: ({ children }) => children,
}));
vi.mock("../../hooks/usePlan.js", () => ({ usePlan: () => ({ plan: "free", limits: {} }) }));
const invoke = vi.fn();
vi.mock("../../lib/supabase.js", () => ({ supabase: { functions: { invoke: (...a) => invoke(...a) } }, isSupabaseConfigured: true }));
const { default: HallDetect } = await import("./HallDetect.jsx");

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
beforeEach(() => { invoke.mockReset(); auth.user = null; });

const EV = { id: "e2", name: "e", guests: [], tables: [], seating: {}, cloudId: null };

describe("reading a venue map signed out (192 T-03)", () => {
  it("the map button explains that an account is needed, and opens no file picker", () => {
    const patchEvent = vi.fn();
    render(<MemoryRouter><HallDetect ev={EV} patchEvent={patchEvent} showToast={vi.fn()} prominent /></MemoryRouter>);
    const picker = screen.getByTestId("hall-map-file");
    const clicked = vi.fn();
    picker.addEventListener("click", clicked);
    fireEvent.click(screen.getByRole("button", { name: /יש לכם מפה מהאולם/ }));
    expect(clicked).not.toHaveBeenCalled();
    const gate = screen.getByRole("dialog", { name: "כדי לקרוא את המפה צריך חשבון" });
    expect(within(gate).getByRole("link", { name: /פתחו חשבון חינם/ }).getAttribute("href")).toBe("/signup");
    expect(within(gate).getByRole("link", { name: "כבר יש לי חשבון" }).getAttribute("href")).toBe("/login");
    expect(gate.textContent).not.toMatch(/חכו רגע ונסו שוב/);
    expect(patchEvent).not.toHaveBeenCalled();
    fireEvent.click(within(gate).getByRole("button", { name: "סגירה" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("signed in, the same button opens the file picker", () => {
    auth.user = { id: "u1" };
    render(<MemoryRouter><HallDetect ev={{ ...EV, cloudId: "c1" }} patchEvent={vi.fn()} showToast={vi.fn()} prominent /></MemoryRouter>);
    const clicked = vi.fn();
    screen.getByTestId("hall-map-file").addEventListener("click", clicked);
    fireEvent.click(screen.getByRole("button", { name: /יש לכם מפה מהאולם/ }));
    expect(clicked).toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: /צריך חשבון/ })).toBeNull();
  });

  it("'זהו את השולחנות בצילום' says the same, and sends nothing", () => {
    const toast = vi.fn();
    render(<MemoryRouter><HallDetect ev={{ ...EV, floorPlan: { image: "data:image/png;base64,AA", tablePositions: {} } }}
      patchEvent={vi.fn()} showToast={toast} variant="stored" /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /זהו את השולחנות בצילום/ }));
    const gate = screen.getByRole("dialog", { name: "כדי לקרוא את המפה צריך חשבון" });
    // The photo is already here: no "upload only the photo" in this gate.
    expect(within(gate).queryByRole("button", { name: "להעלות רק את הצילום" })).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  // 195.3 — the sketch tab is gone; the gate no longer sends the host there.
  it("the gate offers the photo alone instead: the photo picker, nothing read", () => {
    const patchEvent = vi.fn();
    render(<MemoryRouter><HallDetect ev={EV} patchEvent={patchEvent} showToast={vi.fn()} prominent /></MemoryRouter>);
    const photo = vi.fn(), map = vi.fn();
    screen.getByTestId("hall-photo-file").addEventListener("click", photo);
    screen.getByTestId("hall-map-file").addEventListener("click", map);
    fireEvent.click(screen.getByRole("button", { name: /יש לכם מפה מהאולם/ }));
    const gate = screen.getByRole("dialog", { name: "כדי לקרוא את המפה צריך חשבון" });
    expect(gate.textContent).not.toMatch(/סקיצת אולם/);
    fireEvent.click(within(gate).getByRole("button", { name: "להעלות רק את הצילום" }));
    expect(photo).toHaveBeenCalled();
    expect(map).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: /צריך חשבון/ })).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});
