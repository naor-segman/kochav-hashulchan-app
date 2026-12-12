// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* 192 — PWA-05. Offline (a venue with no signal) the Excel library cannot load:
 * the tap threw "Cannot read properties of undefined (reading 'utils')", the
 * page reloaded, and nothing said why. Now each Excel button says so. */
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false }), AuthProvider: ({ children }) => children }));
vi.mock("xlsx", () => { throw new Error("Failed to fetch dynamically imported module"); });
window.scrollTo = () => {};
const GuestManagerScreen = (await import("./GuestManagerScreen.jsx")).default;

const EV = { id: "e1", name: "החתונה", type: "חתונה", tokens: {}, constraints: [], tables: [], seating: {},
  guests: [{ id: "a", name: "דנה כהן", side: "bride", group: "חברים", count: 1 }] };
const online = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");
afterEach(() => { Object.defineProperty(navigator, "onLine", { configurable: true, get: online.get }); });

describe("Excel when the library cannot load (192, PWA-05)", () => {
  it("offline: the download says it needs a connection — no throw, no silence", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    const showToast = vi.fn();
    render(<GuestManagerScreen activeEvent={EV} patchEvent={vi.fn()} go={vi.fn()} showToast={showToast} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /הורדה לאקסל/ })); });
    expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/צריכים חיבור לאינטרנט/), "err");
  });

  it("online: the template button says to try again", async () => {
    const showToast = vi.fn();
    render(<GuestManagerScreen activeEvent={EV} patchEvent={vi.fn()} go={vi.fn()} showToast={showToast} />);
    fireEvent.click(screen.getByText("להדביק רשימה שכבר יש לכם"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /הורידו את התבנית שלנו/ })); });
    expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/לא הצלחנו לטעון את האקסל/), "err");
  });
});
