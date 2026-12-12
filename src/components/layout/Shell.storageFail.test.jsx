// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, act } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";
import { persist, storageWriteFailing } from "../../utils/storage.js";

/* Audit CD-03 (11.12): with the browser's storage blocked or full, nothing was
 * saved and the host was told nothing (blocked) or for four seconds (full) —
 * after which each edit said "✓". The banner stays until a write succeeds. */
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false, sessionLost: false, dismissSessionLost: vi.fn() }),
  AuthProvider: ({ children }) => children,
}));
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("./Shell.jsx")).default;
const ev = normalizeEvent({ id: "e1", name: "החתונה", type: "חתונה" });
const show = () => render(<MemoryRouter><Shell screen="guests" activeEvent={ev} go={vi.fn()} showToast={vi.fn()}><p>תוכן</p></Shell></MemoryRouter>);
afterEach(() => vi.restoreAllMocks());

describe("Shell — the device is not saving (audit CD-03)", () => {
  it("a blocked storage (not a quota error) shows a banner that stays until a write works", () => {
    show();
    expect(screen.queryByText("השינויים לא נשמרים במכשיר הזה")).toBeNull();
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    act(() => { expect(persist({ events: [] }, "k")).toBe(false); });
    expect(storageWriteFailing()).toBe(true);
    expect(screen.getByRole("alert").textContent).toMatch(/השינויים לא נשמרים במכשיר הזה/);
    set.mockRestore();
    act(() => { expect(persist({ events: [] }, "k")).toBe(true); });
    expect(screen.queryByText("השינויים לא נשמרים במכשיר הזה")).toBeNull();
  });
});
