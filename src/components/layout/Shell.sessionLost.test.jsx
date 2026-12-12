// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";

/* 11.12: when the account's session ends under the host, every app screen
 * says so — before, the app slipped into signed-out mode with nothing on
 * screen, and work done next stayed on that device only. */
let auth = { user: null, loading: false, sessionLost: true, dismissSessionLost: vi.fn() };
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => auth, AuthProvider: ({ children }) => children }));
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("./Shell.jsx")).default;
const ev = normalizeEvent({ id: "e1", name: "החתונה", type: "חתונה" });
const show = () => render(<MemoryRouter><Shell screen="guests" activeEvent={ev} go={vi.fn()} showToast={vi.fn()}><p>תוכן</p></Shell></MemoryRouter>);

describe("Shell — the account's session ended (11.12)", () => {
  it("says so on the screen, with a way back in and a way to hide it", () => {
    show();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/החיבור לחשבון נותק/);
    expect(screen.getByRole("link", { name: "התחברו שוב" }).getAttribute("href")).toBe("/login");
    fireEvent.click(screen.getByRole("button", { name: "הסתירו את ההודעה" }));
    expect(auth.dismissSessionLost).toHaveBeenCalled();
  });
  it("says nothing when the session is fine", () => {
    auth = { ...auth, sessionLost: false };
    show();
    expect(screen.queryByText(/החיבור לחשבון נותק/)).toBeNull();
  });
});
