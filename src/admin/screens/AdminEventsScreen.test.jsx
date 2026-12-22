// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act, within } from "../../test/dom.js";
import { FIXTURES, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* אירועים (176, spec §4.4) on the admin_list_events fixture. */
const calls = [];
const from = vi.fn();
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: (...a) => from(...a),
    rpc: async (name, a) => { calls.push({ name, ...a }); return { data: FIXTURES.admin_list_events(a, makeAdminState()), error: null, status: 200 }; },
  },
}));
const { default: AdminEventsScreen } = await import("./AdminEventsScreen.jsx");
let loc;
function Probe() { loc = useLocation(); return null; }
const open = (entry = "/admin/events") => render(
  <MemoryRouter initialEntries={[entry]}><Probe /><Routes><Route path="/admin/events" element={<AdminEventsScreen />} /></Routes></MemoryRouter>);
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
beforeEach(() => { calls.length = 0; from.mockClear(); });

describe("אירועים", () => {
  it("lists from the RPC with the default sort, and reads no table", async () => {
    open();
    await screen.findByText("החתונה של דנה ויוסי");
    expect(calls[0]).toMatchObject({ name: "admin_list_events", p_when: "all", p_sort: "updated", p_type: null, p_flag: null, p_owner: null, p_cursor: null });
    expect(from).not.toHaveBeenCalled();
  });

  // 195 review #4: events customers deleted are out of the list; "בסל
  // המחזור" shows only them, each tagged.
  it("'מיוחדים ← בסל המחזור' asks the server for p_flag binned and tags each row", async () => {
    open();
    await screen.findByText("החתונה של דנה ויוסי");
    expect(screen.queryByTestId("event-binned")).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "מיוחדים" }), { target: { value: "binned" } });
    await flush();
    expect(calls.at(-1).p_flag).toBe("binned");
    expect(await screen.findAllByText("החינה של דנה")).toBeTruthy();
    expect(screen.queryByText("החתונה של דנה ויוסי")).toBeNull();
    expect(screen.getAllByTestId("event-binned")[0].textContent).toBe("בסל המחזור");
  });

  it("the type filter sends the HEBREW value an event stores (bug class 1)", async () => {
    open();
    await screen.findByText("החתונה של דנה ויוסי");
    fireEvent.change(screen.getByRole("combobox", { name: "סוג" }), { target: { value: "בר מצווה" } });
    await flush();
    expect(calls.at(-1).p_type).toBe("בר מצווה");
    expect(new URLSearchParams(loc.search).get("type")).toBe("בר מצווה");
    expect(await screen.findByText("בר המצווה של איתי")).toBeTruthy();
    expect(screen.queryByText("החתונה של דנה ויוסי")).toBeNull();
    const options = [...screen.getByRole("combobox", { name: "סוג" }).options].map((o) => o.value);
    expect(options).not.toContain("wedding");
    expect(options).toContain("חתונה");
  });

  it("when-chips go to the server (it counts days by the Jerusalem date)", async () => {
    open();
    await screen.findByText("החתונה של דנה ויוסי");
    fireEvent.click(screen.getByRole("button", { name: "עבר" }));
    await flush();
    expect(calls.at(-1).p_when).toBe("past");
    expect(await screen.findByText("כנס לקוחות 2027")).toBeTruthy();
  });

  it("columns in words: days until, seated %, the owner links to the customer, the override tag", async () => {
    open();
    const row = (await screen.findByText("החתונה של דנה ויוסי")).closest("tr");
    expect(within(row).getByText("בעוד 12 ימים")).toBeTruthy();
    expect(within(row).getByText("82%")).toBeTruthy();
    expect(within(row).getByText("312")).toBeTruthy();
    expect(within(row).getByText("עם חריגה")).toBeTruthy();
    expect(within(row).getByText("dana.cohen@example.com").closest("a").getAttribute("href")).toMatch(/^\/admin\/customers\//);
  });

  it("?owner= from the customer screen filters, says so, and can be cleared", async () => {
    open("/admin/events?owner=c0000000-0000-4000-8000-000000000002");
    expect(await screen.findByText("ברית של משפחת לוי")).toBeTruthy();
    expect(calls[0].p_owner).toBe("c0000000-0000-4000-8000-000000000002");
    expect(screen.getByText(/רק האירועים של לקוח אחד/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הצגת כל האירועים" }));
    await flush();
    expect(loc.search).toBe("");
  });

  it("?flag=ai_capped from the overview queue is applied", async () => {
    open("/admin/events?flag=ai_capped");
    await flush();
    expect(calls[0].p_flag).toBe("ai_capped");
  });
});
