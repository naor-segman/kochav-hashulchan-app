// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

/* 195.3 — a device with no cloud (192 T-17) cannot read a map, but the photo
 * still goes under the hall map to place the tables on by hand: the sketch
 * tab did that, and the hall tab does it now. No "✦ AI", no note about
 * Anthropic — nothing is sent anywhere.
 *
 * 33b — when the device is full, persist() keeps the event but leaves the
 * photo out, and the app warns; the upload must not say "saved" over that. */

const notSaved = vi.hoisted(() => ({ ids: new Set() }));
vi.mock("../../utils/storage.js", async (orig) => ({ ...(await orig()), floorPlansNotSaved: () => notSaved.ids }));
vi.mock("../../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: false }));
vi.mock("../../hooks/usePlan.js", () => ({ usePlan: () => ({ plan: "free", limits: {} }) }));
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: HallDetect } = await import("./HallDetect.jsx");

// jsdom has no image decoding or canvas: just enough of both for compressSketch.
beforeAll(() => {
  globalThis.Image = class { constructor() { this.naturalWidth = 800; this.naturalHeight = 600; } set src(_) { setTimeout(() => this.onload?.(), 0); } };
  HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
  HTMLCanvasElement.prototype.toDataURL = () => "data:image/jpeg;base64,AAAA";
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
});
beforeEach(() => { notSaved.ids = new Set(); });

const EV = { id: "e1", name: "e", guests: [], tables: [], seating: {}, floorPlan: null };
const SAVED = "הצילום של המפה נשמר במכשיר הזה ✓";

function upload() {
  const showToast = vi.fn();
  let state = { ...EV };
  const patchEvent = vi.fn(fn => { state = fn(state); });
  render(<MemoryRouter><HallDetect ev={EV} patchEvent={patchEvent} showToast={showToast} prominent /></MemoryRouter>);
  fireEvent.change(screen.getByTestId("hall-photo-file"), { target: { files: [new File(["x"], "hall.png", { type: "image/png" })] } });
  return { showToast, patchEvent, state: () => state };
}

describe("the venue's photo on a device with no cloud (195.3)", () => {
  it("the button offers the photo, with no ✦ AI and no word about an outside service", () => {
    render(<MemoryRouter><HallDetect ev={EV} patchEvent={vi.fn()} showToast={vi.fn()} prominent /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /יש לכם מפה מהאולם/ });
    expect(btn.querySelector("[data-ai-tag]")).toBeNull();
    expect(btn.textContent).toMatch(/תמקמו עליו את השולחנות/);
    expect(screen.queryByText(/Anthropic/)).toBeNull();
  });

  it("the quiet one beside a built hall says the same, with no ✦ AI", () => {
    render(<MemoryRouter><HallDetect ev={{ ...EV, tables: [{ id: "t1", capacity: 10 }] }} patchEvent={vi.fn()} showToast={vi.fn()} /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: "צילום של מפת האולם" });
    expect(btn.querySelector("[data-ai-tag]")).toBeNull();
  });

  it("the button opens the photo picker, not the map reader's", () => {
    render(<MemoryRouter><HallDetect ev={EV} patchEvent={vi.fn()} showToast={vi.fn()} prominent /></MemoryRouter>);
    const photo = vi.fn(), map = vi.fn();
    screen.getByTestId("hall-photo-file").addEventListener("click", photo);
    screen.getByTestId("hall-map-file").addEventListener("click", map);
    fireEvent.click(screen.getByRole("button", { name: /יש לכם מפה מהאולם/ }));
    expect(photo).toHaveBeenCalled();
    expect(map).not.toHaveBeenCalled();
  });

  it("'זהו את השולחנות בצילום' is not there at all — nothing can read it", () => {
    render(<MemoryRouter><HallDetect ev={{ ...EV, floorPlan: { image: "data:image/png;base64,AA" } }}
      patchEvent={vi.fn()} showToast={vi.fn()} variant="stored" /></MemoryRouter>);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("the photo is kept with its proportions, and the toast says so", async () => {
    const { showToast, state } = upload();
    await waitFor(() => expect(state().floorPlan?.image).toBe("data:image/jpeg;base64,AAAA"));
    expect(state().floorPlan.aspect).toBeCloseTo(800 / 600, 2);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(SAVED));
  });

  it("says nothing of success when the device could not keep it (33b)", async () => {
    notSaved.ids = new Set(["e1"]);
    const { showToast, patchEvent } = upload();
    await waitFor(() => expect(patchEvent).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 600));
    expect(showToast).not.toHaveBeenCalledWith(SAVED);
  });
});
