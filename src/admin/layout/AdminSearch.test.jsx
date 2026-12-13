// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act } from "../../test/dom.js";
import { FIXTURES, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* The top-bar search (176, spec §5.2 admin_search, track 4): server-side, five
 * customers and five events, 300 ms / 2 characters, "/" focuses it, ↓/Enter/Esc,
 * a full-screen sheet on a phone, and the calm message before the migration. */
const calls = [];
let mode = "ok";
const hold = {};   // p_q → a promise the test resolves by hand (a slow answer)
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (hold[args?.p_q]) await hold[args.p_q].promise;
      if (mode === "notMigrated") return { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
      return { data: FIXTURES[name](args, makeAdminState()), error: null, status: 200 };
    },
  },
}));
const { default: AdminSearch } = await import("./AdminSearch.jsx");
const { SEARCH_DEBOUNCE_MS } = await import("../lib/useAdminSearch.js");

let loc;
function Probe() { loc = useLocation(); return null; }
const open = (props = {}) => render(
  <MemoryRouter initialEntries={["/admin/dashboard"]}>
    <Probe />
    <Routes><Route path="/admin/*" element={<><AdminSearch {...props} /><button type="button">elsewhere</button></>} /></Routes>
  </MemoryRouter>);

/** Type, let the debounce elapse, and let the answer land. */
async function type(input, value) {
  fireEvent.change(input, { target: { value } });
  await act(async () => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS + 10); });
  await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
}

beforeEach(() => { calls.length = 0; mode = "ok"; vi.useFakeTimers(); });

describe("AdminSearch — desktop", () => {
  it("asks the server once, after 300 ms, only from 2 characters", async () => {
    open();
    const input = screen.getByRole("searchbox");
    await type(input, "ד");
    expect(calls).toEqual([]);
    expect(screen.getByText("הקלידו לפחות 2 תווים.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "דנ" } });
    fireEvent.change(input, { target: { value: "דנה" } });
    await act(async () => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50); });
    expect(calls).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(60); });
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(calls).toEqual([{ name: "admin_search", args: { p_q: "דנה" } }]);
  });

  it("shows customers and events as links, plus 'all matching' links into the lists", async () => {
    open();
    await type(screen.getByRole("searchbox"), "דנה");
    const customer = screen.getByRole("link", { name: /^dana\.cohen@example\.com/ });
    expect(customer.getAttribute("href")).toBe("/admin/customers/c0000000-0000-4000-8000-000000000001");
    const event = screen.getByRole("link", { name: /החתונה של דנה ויוסי/ });
    expect(event.getAttribute("href")).toMatch(/^\/admin\/events\/e0000000-/);
    expect(screen.getByRole("link", { name: /כל הלקוחות שמתאימים/ }).getAttribute("href")).toBe(`/admin/customers?q=${encodeURIComponent("דנה")}`);
    expect(screen.getByRole("link", { name: /כל האירועים שמתאימים/ }).getAttribute("href")).toBe(`/admin/events?q=${encodeURIComponent("דנה")}`);
  });

  it("a slow answer for older words never replaces the answer for the current words", async () => {
    let release;
    hold.yossi = { promise: new Promise((r) => { release = r; }) };
    open();
    const input = screen.getByRole("searchbox");
    await type(input, "yossi");          // in flight, held
    await type(input, "dana");           // answers at once
    expect(screen.getByRole("link", { name: /^dana\.cohen@example\.com/ })).toBeTruthy();
    await act(async () => { release(); for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(screen.queryByRole("link", { name: /^yossi\.levi@example\.com/ })).toBeNull();
    expect(screen.getByRole("link", { name: /^dana\.cohen@example\.com/ })).toBeTruthy();
    delete hold.yossi;
  });

  it("says plainly when nothing matches", async () => {
    open();
    await type(screen.getByRole("searchbox"), "zzzz-nothing");
    expect(screen.getByText(/לא נמצא לקוח או אירוע שמתאים/).textContent).toContain("zzzz-nothing");
  });

  it("'/' from the page focuses the box; '/' inside a field types a slash", async () => {
    open();
    const input = screen.getByRole("searchbox");
    screen.getByRole("button", { name: "elsewhere" }).focus();
    const ev = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(document.activeElement).toBe(input);
    expect(ev.defaultPrevented).toBe(true);
    const again = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    input.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it("'/' leaves the keys alone while a dialog is open", () => {
    open();
    const dlg = document.createElement("div");
    dlg.setAttribute("aria-modal", "true");
    document.body.appendChild(dlg);
    screen.getByRole("button", { name: "elsewhere" }).focus();
    const ev = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    dlg.remove();
  });

  it("↓ walks into the results, Enter in the box opens the first result, and the box clears", async () => {
    open();
    const input = screen.getByRole("searchbox");
    await type(input, "דנה");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(document.activeElement.getAttribute("href")).toBe("/admin/customers/c0000000-0000-4000-8000-000000000001");
    fireEvent.keyDown(document.activeElement, { key: "ArrowUp" });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(loc.pathname).toBe("/admin/customers/c0000000-0000-4000-8000-000000000001");
    expect(screen.getByRole("searchbox").value).toBe("");
  });

  it("Esc clears the words first, then closes", async () => {
    open();
    const input = screen.getByRole("searchbox");
    await type(input, "דנה");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
  });

  it("before the migration: the calm sentence, not an error", async () => {
    mode = "notMigrated";
    open();
    await type(screen.getByRole("searchbox"), "דנה");
    expect(screen.getByRole("alert").textContent).toBe("החלק הזה יעבוד אחרי עדכון השרת (מחכה לאישור שלכם).");
  });
});

describe("AdminSearch — phone", () => {
  it("a 44px button opens a full-screen sheet with the box focused; Esc closes it and returns focus", async () => {
    open({ compact: true });
    expect(screen.queryByRole("searchbox")).toBeNull();
    const btn = screen.getByRole("button", { name: "חיפוש לקוח או אירוע" });
    fireEvent.click(btn);
    const sheet = screen.getByRole("dialog", { name: "חיפוש" });
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
    await type(screen.getByRole("searchbox"), "דנה");
    expect(screen.getByRole("link", { name: /^dana\.cohen@example\.com/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.activeElement).toBe(btn);
  });

  it("Esc in the box with words in it clears them and keeps the sheet open", async () => {
    open({ compact: true });
    fireEvent.click(screen.getByRole("button", { name: "חיפוש לקוח או אירוע" }));
    const input = screen.getByRole("searchbox");
    await type(input, "דנה");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(screen.getByRole("dialog", { name: "חיפוש" })).toBeTruthy();
  });

  it("choosing a result closes the sheet", async () => {
    open({ compact: true });
    fireEvent.click(screen.getByRole("button", { name: "חיפוש לקוח או אירוע" }));
    await type(screen.getByRole("searchbox"), "דנה");
    fireEvent.click(screen.getByRole("link", { name: /החתונה של דנה ויוסי/ }));
    expect(loc.pathname).toMatch(/^\/admin\/events\//);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
