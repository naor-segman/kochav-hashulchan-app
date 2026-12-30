// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act } from "../../test/dom.js";

/* 195 (owner's decisions 16/16c, 30.12) — the "?" in the top bar replaced the
 * line at the foot of every app screen. Signed in only; "פנייה לתמיכה" carries
 * the event and the screen in router STATE, never in the URL (as the foot line
 * did, 195.7b); the screen's tour is its first line. */
let auth;
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => auth, AuthProvider: ({ children }) => children }));
// Round 3 (owner 30.12): the assistant is shown to a paid account or one the
// admin opened it for — the server's answer, mocked here.
let botAllowed = true;
vi.mock("../../utils/supportBotAccess.js", () => ({ readSupportBotAccess: vi.fn(async () => botAllowed) }));
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("./Shell.jsx")).default;

function Landing() {
  const loc = useLocation();
  return <p data-testid="landed">{loc.pathname + loc.search}|{JSON.stringify(loc.state)}</p>;
}
const EVENT = { id: "loc-1", cloudId: "11111111-1111-4111-8111-111111111111", name: "החתונה של דנה", guests: [], tables: [], constraints: [], seating: {} };
const show = (screenId = "seating", path = "/events/loc-1/seating") => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/feedback" element={<Landing />} />
      <Route path="/help" element={<Landing />} />
      <Route path="*" element={<Shell screen={screenId} activeEvent={EVENT} go={vi.fn()}><p>תוכן</p></Shell>} />
    </Routes>
  </MemoryRouter>);
const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "עזרה ותמיכה" }));

beforeEach(() => {
  botAllowed = true;
  auth = { user: { id: "u1", email: "dana@walla.co.il" }, loading: false, sessionLost: false, dismissSessionLost: vi.fn() };
  try { localStorage.clear(); } catch { /* none */ }
});

describe('the "?" menu (195, 16/16c)', () => {
  it("the foot line is gone from the screen", () => {
    show();
    expect(screen.queryByText(/משהו לא עובד/)).toBeNull();
    expect(screen.queryByText(/דווחו על תקלה/)).toBeNull();
  });
  it("closed until pressed; then the guide, the assistant and פנייה לתמיכה, as menu items", async () => {
    show();
    const btn = screen.getByRole("button", { name: "עזרה ותמיכה" });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();
    openMenu();
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    await screen.findByRole("menuitem", { name: "שאלו את העוזר" });
    const names = screen.getAllByRole("menuitem").map(i => i.textContent);
    expect(names).toEqual(expect.arrayContaining(["מדריך שימוש", "שאלו את העוזר", "פנייה לתמיכה"]));
  });
  it("round 3: an account with neither a paid package nor the admin's opening sees no assistant — the contact form stays", async () => {
    botAllowed = false;
    show();
    openMenu();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("menuitem", { name: "שאלו את העוזר" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "פנייה לתמיכה" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "מדריך שימוש" })).toBeTruthy();
  });
  it("פנייה לתמיכה: /feedback, the event and the screen in STATE — not in the URL", () => {
    show();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "פנייה לתמיכה" }));
    const [url, state] = screen.getByTestId("landed").textContent.split("|");
    expect(url).toBe("/feedback");
    expect(JSON.parse(state)).toEqual({ eventId: EVENT.cloudId, eventName: "החתונה של דנה", from: "/events/loc-1/seating" });
  });
  it("מדריך שימוש goes to /help", () => {
    show();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "מדריך שימוש" }));
    expect(screen.getByTestId("landed").textContent.startsWith("/help|")).toBe(true);
  });
  it("Escape closes it and gives the focus back to the button; arrows move between items", () => {
    show();
    openMenu();
    const items = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "עזרה ותמיכה" }));
  });
  it("a press outside closes it", () => {
    show();
    openMenu();
    act(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(screen.queryByRole("menu")).toBeNull();
  });
  it("signed in, the screen's tour is in the menu — not a second ? beside it", () => {
    show();
    expect(screen.queryByRole("button", { name: "סיור במסך הזה" })).toBeNull();
    openMenu();
    expect(screen.getByRole("menuitem", { name: "סיור במסך הזה" })).toBeTruthy();
  });
  it("signed out: no menu (the tour keeps its own button)", () => {
    auth = { ...auth, user: null };
    show();
    expect(screen.queryByRole("button", { name: "עזרה ותמיכה" })).toBeNull();
    expect(screen.getByRole("button", { name: "סיור במסך הזה" })).toBeTruthy();
  });
});
