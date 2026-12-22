// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, within, act } from "../../test/dom.js";
import { AdminSessionContext } from "../lib/adminSession.js";
import { FIXTURES, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* AdminLayout (176, spec §3 / §6.4 / D10): the sidebar from 1024px with red
 * counters and the legend, the "תפריט" drawer below it (focus trap, page
 * scroll lock, Esc, scrim), and the amber not-migrated banner. */
let overviewCalls = 0;
vi.mock("../../lib/supabase.js", () => ({
  supabase: { rpc: async (name) => { if (name === "admin_overview") overviewCalls++; return { data: FIXTURES[name]({}, makeAdminState()), error: null, status: 200 }; } },
}));
const { default: AdminLayout } = await import("./AdminLayout.jsx");

let wide = true;
beforeEach(() => {
  overviewCalls = 0;
  window.matchMedia = (q) => ({ matches: /min-width: 1024px/.test(q) ? wide : true, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => { delete window.matchMedia; document.documentElement.style.overflow = ""; });

let loc;
function Probe() { loc = useLocation(); return null; }
const signOut = vi.fn();
const open = ({ migrated = true, entry = "/admin/dashboard" } = {}) => render(
  <AdminSessionContext.Provider value={{ email: "owner@example.com", role: "admin", migrated, signOut }}>
    <MemoryRouter initialEntries={[entry]}>
      <Probe />
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="dashboard" element={<p>dashboard body</p>} />
          <Route path="customers" element={<p>customers body</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  </AdminSessionContext.Provider>);
const flush = async () => { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); }); };

describe("AdminLayout — 1024px and up", () => {
  it("the sidebar: groups, the active item, red counters, every screen a link, the legend", async () => {
    wide = true;
    open();
    await flush();
    const side = screen.getByRole("complementary", { name: "ניווט בפאנל" });
    const groups = [...side.querySelectorAll("p")].map((p) => p.textContent);
    expect(groups).toEqual(["לקוחות", "כסף", "שליטה", "מה קורה במערכת", "עוד"]);
    expect(within(side).getByRole("link", { name: /סקירה/ }).getAttribute("aria-current")).toBe("page");
    // fixture: one unseen error group, one unseen feedback
    expect(within(side).getByRole("link", { name: /שגיאות/ }).textContent).toMatch(/1$/);
    // 2 since 195.7b: the fixture holds a signed-in problem report as well.
    expect(within(side).getByRole("link", { name: /תקלות ופניות/ }).textContent).toMatch(/2$/);
    // Every screen is built (track 3): every row is a link, none wears "בשלב הבא".
    expect(side.querySelector("[aria-disabled]")).toBeNull();
    expect(side.textContent).not.toContain("בשלב הבא");
    expect(within(side).getByRole("link", { name: /מגבלות שימוש/ }).getAttribute("href")).toBe("/admin/limits");
    expect(within(side).getByRole("link", { name: /יומן פעולות/ }).getAttribute("href")).toBe("/admin/audit");
    expect(within(side).getByText("אפשר לשנות מכאן")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /תפריט/ })).toBeNull();
    expect(overviewCalls).toBe(1);
  });

  it("the top bar: the signed-in email (LTR) and sign-out", async () => {
    open();
    await flush();
    expect(screen.getByText("owner@example.com").getAttribute("dir")).toBe("ltr");
    fireEvent.click(screen.getByRole("button", { name: "יציאה" }));
    expect(signOut).toHaveBeenCalled();
  });

  it("the amber banner only while the server lacks the new functions", async () => {
    const { unmount } = open({ migrated: false });
    await flush();
    expect(screen.getByText(/השרת עוד לא עודכן לגרסה החדשה של הפאנל/)).toBeTruthy();
    unmount();
    open({ migrated: true });
    await flush();
    expect(screen.queryByText(/השרת עוד לא עודכן/)).toBeNull();
  });
});

describe("AdminLayout — below 1024px: the drawer", () => {
  beforeEach(() => { wide = false; });

  it("opens from 'תפריט', locks the page, traps focus, closes on Esc and returns focus", async () => {
    open();
    await flush();
    expect(screen.queryByRole("complementary")).toBeNull();
    const btn = screen.getByRole("button", { name: /תפריט/ });
    fireEvent.click(btn);
    const dialog = screen.getByRole("dialog", { name: "תפריט" });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(document.documentElement.style.overflow).toBe("hidden");
    const focusables = dialog.querySelectorAll("a[href], button:not([disabled])");
    expect(document.activeElement).toBe(focusables[0]);
    focusables[focusables.length - 1].focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(focusables[0]);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(focusables[focusables.length - 1]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.activeElement).toBe(btn);
  });

  it("a tap on the scrim closes it", async () => {
    open();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /תפריט/ }));
    fireEvent.click(screen.getByTestId("drawer-scrim"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a tap inside the panel does not; following a link closes it and navigates", async () => {
    open();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /תפריט/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByText("מה קורה במערכת"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("link", { name: "לקוחות" }));
    await flush();
    expect(loc.pathname).toBe("/admin/customers");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("customers body")).toBeTruthy();
  });

  it("the drawer carries the legend too", async () => {
    open();
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /תפריט/ }));
    expect(within(screen.getByRole("dialog")).getByText("רק לראות")).toBeTruthy();
  });
});
