// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within } from "../../test/dom.js";

/* לקוחות (176, spec §4.2) — replaces AdminUsersScreen and keeps what its
 * tests guarded (WORKPLAN 112 / 113 / C4):
 *   • a window is never called the whole base: the footer says "מציגים 50 מתוך
 *     800", and a search runs on the SERVER over everyone, so "no results"
 *     means none exist (the old screen searched only the newest 500);
 *   • the per-customer event count is PostgreSQL's (event_count from
 *     admin_list_users), never a count of a capped client-side read;
 *   • no direct table read at all — only the RPC. */
const ROWS = Array.from({ length: 800 }, (_, i) => ({
  id: `c-${i}`, email: `user${i}@example.com`, full_name: i % 2 ? `לקוח ${i}` : null, role: i === 0 ? "admin" : "user",
  created_at: new Date(Date.UTC(2026, 10, 1) - i * 3600e3).toISOString(), last_sign_in_at: i % 3 ? new Date(Date.UTC(2026, 11, 10)).toISOString() : null,
  email_confirmed_at: i === 5 ? null : "2026-10-01T00:00:00Z", banned_until: null, event_count: i === 1 ? 1500 : i % 4, best_plan: i === 2 ? "pro" : "free",
}));
const calls = [];
const from = vi.fn();
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: (...a) => from(...a),
    rpc: async (name, a) => {
      calls.push({ name, ...a });
      let rows = ROWS;
      if (a.p_q) rows = rows.filter((r) => r.email.includes(a.p_q));
      const start = a.p_cursor ? rows.findIndex((r) => r.id === a.p_cursor.id) + 1 : 0;
      const page = rows.slice(start, start + a.p_limit);
      return { data: { rows: page, next_cursor: start + a.p_limit < rows.length ? { k: page.at(-1).created_at, id: page.at(-1).id } : null, total: a.p_cursor ? null : rows.length, total_capped: false }, error: null, status: 200 };
    },
  },
}));
const { default: AdminCustomersScreen } = await import("./AdminCustomersScreen.jsx");
const open = (entry = "/admin/customers") => render(<MemoryRouter initialEntries={[entry]}><AdminCustomersScreen /></MemoryRouter>);
beforeEach(() => { calls.length = 0; from.mockClear(); });

describe("לקוחות", () => {
  it("names the window: 'מציגים 50 מתוך 800', and only the RPC is called", async () => {
    open();
    await screen.findByText("user0@example.com");
    expect(screen.getByTestId("list-count").textContent).toBe("מציגים 50 מתוך 800");
    expect(calls[0]).toMatchObject({ name: "admin_list_users", p_filter: "all", p_sort: "created", p_cursor: null, p_limit: 50 });
    expect(from).not.toHaveBeenCalled();
  });

  it("a search goes to the server over ALL customers — one outside the first page is found", async () => {
    open("/admin/customers?q=user799");
    expect(await screen.findByText("user799@example.com")).toBeTruthy();
    expect(calls[0].p_q).toBe("user799");
    expect(screen.getByTestId("list-count").textContent).toBe("מציגים 1 מתוך 1");
  });

  it("the event count is the server's, past any row cap", async () => {
    open();
    const row = (await screen.findByText("user1@example.com")).closest("tr");
    expect(within(row).getByText("1,500")).toBeTruthy();
  });

  it("columns: plan label, state tags, sign-in in words", async () => {
    open();
    const r0 = (await screen.findByText("user0@example.com")).closest("tr");
    expect(within(r0).getByText("מנהל")).toBeTruthy();
    expect(within(r0).getByText("לא נכנסו עדיין")).toBeTruthy();
    expect(within(screen.getByText("user2@example.com").closest("tr")).getByText("רץ אוטומטי")).toBeTruthy();
    expect(within(screen.getByText("user5@example.com").closest("tr")).getByText("לא אישר מייל")).toBeTruthy();
  });

  it("'הצגת עוד 50' appends the next page", async () => {
    open();
    await screen.findByText("user0@example.com");
    fireEvent.click(screen.getByRole("button", { name: "הצגת עוד 50" }));
    expect(await screen.findByText("user99@example.com")).toBeTruthy();
    expect(screen.getByTestId("list-count").textContent).toBe("מציגים 100 מתוך 800");
    expect(calls[1].p_cursor).toEqual({ k: ROWS[49].created_at, id: "c-49" });
  });

  it("the chips are the spec's seven filters", async () => {
    open();
    await screen.findByText("user0@example.com");
    const group = screen.getByRole("group", { name: "סינון לקוחות" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["הכל", "נרשמו השבוע", "עם אירוע", "בלי אירוע", "עם חבילה", "מנהלים", "קרובים למגבלה"]);
  });
});
