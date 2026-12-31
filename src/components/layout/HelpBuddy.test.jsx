// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act } from "../../test/dom.js";

/* Owner, 31.12: the "?" in the top bar "מופיע מאוד לא ברור, מאוד בקטן" — the
 * bot is a drawn character floating on every screen; a press opens the
 * conversation (for an account that may use it), and "פנייה לתמיכה" is not
 * hidden. Signed in only; "פנייה לתמיכה" carries the event and the screen in
 * router STATE, never in the URL. */
let auth;
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => auth, AuthProvider: ({ children }) => children }));
// Round 3 (owner 30.12): the assistant is shown to a paid account or one the
// admin opened it for — the server's answer, mocked here.
let botAllowed = false;
vi.mock("../../utils/supportBotAccess.js", () => ({ readSupportBotAccess: vi.fn(async () => botAllowed) }));
vi.mock("../../lib/supabase.js", () => ({ supabase: { functions: { invoke: vi.fn() }, rpc: vi.fn() }, isSupabaseConfigured: true }));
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
const press = () => fireEvent.click(screen.getByRole("button", { name: "דברו איתי — עזרה ותמיכה" }));
const openMenu = async () => { press(); await screen.findByRole("menu"); };

beforeEach(() => {
  botAllowed = false;
  auth = { user: { id: "u1", email: "dana@walla.co.il" }, loading: false, sessionLost: false, dismissSessionLost: vi.fn() };
  try { localStorage.clear(); sessionStorage.clear(); } catch { /* none */ }
});

describe("the bot's character on every app screen (31.12)", () => {
  it("is drawn, says what it is for, and is not in the top bar", () => {
    show();
    const btn = screen.getByRole("button", { name: "דברו איתי — עזרה ותמיכה" });
    expect(btn.querySelector("img[data-bot-face]").getAttribute("src")).toBeTruthy();
    // 31.12: "מה זה עזרה? זה ממש מוזר… משהו יותר מזמין ונחמד"
    expect(btn.textContent).toBe("דברו איתי");
    expect(btn.getAttribute("aria-label")).toContain(btn.textContent);
    expect(btn.closest("header")).toBeNull();
    expect(btn.getAttribute("aria-expanded")).toBe("false");
  });
  it("an account that may use the assistant: a press opens the conversation, with what was said before", async () => {
    botAllowed = true;
    localStorage.setItem("kh_assistant:u1", JSON.stringify([
      { role: "user", text: "איך מושיבים?", at: Date.now() }, { role: "assistant", text: "במסך הושבה.", at: Date.now() }]));
    show();
    press();
    const panel = await screen.findByTestId("support-bot");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(panel.textContent).toContain("איך מושיבים?");
    expect(panel.textContent).toContain("במסך הושבה.");
    // The ways to a person and to the guide are in it, in sight.
    expect(panel.querySelector('a[href="/feedback"]').textContent).toBe("פנייה לתמיכה");
    expect(panel.querySelector('a[href="/help"]')).not.toBeNull();
  });
  it("stays as it was left when the app's frame is built anew (the event list → an event), without taking the focus", async () => {
    botAllowed = true;
    const first = show();
    press();
    await screen.findByTestId("support-bot");
    first.unmount();
    show("guests", "/events/loc-1/guests");
    const panel = await screen.findByTestId("support-bot");
    expect(panel.hasAttribute("open")).toBe(true);
    expect(panel.contains(document.activeElement)).toBe(false);
    // Closed, it is closed there too.
    fireEvent.click(screen.getByRole("button", { name: "סגירה" }));
    expect(screen.queryByTestId("support-bot")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "דברו איתי — עזרה ותמיכה" }));
    expect(sessionStorage.getItem("kh_assistant_open:u1")).toBeNull();
  });
  it("an account whose access ended does not get the window back", async () => {
    sessionStorage.setItem("kh_assistant_open:u1", "open");
    show();
    await act(async () => {});
    expect(screen.queryByTestId("support-bot")).toBeNull();
    expect(screen.getByRole("button", { name: "דברו איתי — עזרה ותמיכה" })).toBeTruthy();
  });
  it("round 3: neither a paid package nor the admin's opening → the short menu, support first, no chat", async () => {
    show();
    await openMenu();
    expect(screen.queryByTestId("support-bot")).toBeNull();
    const names = screen.getAllByRole("menuitem").map(i => i.textContent);
    expect(names).toEqual(["פנייה לתמיכה", "מדריך שימוש", "סיור במסך הזה"]);
  });
  it("פנייה לתמיכה: /feedback, the event and the screen in STATE — not in the URL", async () => {
    show();
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "פנייה לתמיכה" }));
    const [url, state] = screen.getByTestId("landed").textContent.split("|");
    expect(url).toBe("/feedback");
    expect(JSON.parse(state)).toEqual({ eventId: EVENT.cloudId, eventName: "החתונה של דנה", from: "/events/loc-1/seating" });
  });
  it("מדריך שימוש goes to /help", async () => {
    show();
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "מדריך שימוש" }));
    expect(screen.getByTestId("landed").textContent.startsWith("/help|")).toBe(true);
  });
  it("Escape closes it and gives the focus back to the button; arrows move between items", async () => {
    show();
    await openMenu();
    const items = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "דברו איתי — עזרה ותמיכה" }));
  });
  it("a press outside closes it, and a second press on the character too", async () => {
    show();
    await openMenu();
    act(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(screen.queryByRole("menu")).toBeNull();
    await openMenu();
    press();
    expect(screen.queryByRole("menu")).toBeNull();
  });
  it("signed in, there is no second ? for the tour; signed out, the tour keeps its own and there is no character", () => {
    const { unmount } = show();
    expect(screen.queryByRole("button", { name: "סיור במסך הזה" })).toBeNull();
    unmount();
    auth = { ...auth, user: null };
    show();
    expect(screen.queryByRole("button", { name: "דברו איתי — עזרה ותמיכה" })).toBeNull();
    expect(screen.getByRole("button", { name: "סיור במסך הזה" })).toBeTruthy();
  });
});
