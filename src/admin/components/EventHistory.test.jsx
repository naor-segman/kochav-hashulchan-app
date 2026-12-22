// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";

/* 195.7a — the admin's "גרסאות קודמות" on the event screen and "אירועים
 * שנמחקו" on the customer screen, on the stateful fixtures. */
let state;
const log = [];
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      log.push({ name, args });
      const a = answerRpc(name, args, state);
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
  },
}));
const { default: AdminEventDetailScreen } = await import("../screens/AdminEventDetailScreen.jsx");
const { default: AdminCustomerScreen } = await import("../screens/AdminCustomerScreen.jsx");
const { UndoProvider } = await import("./UndoToast.jsx");

const wrap = (path, route, el) => render(
  <MemoryRouter initialEntries={[path]}>
    <UndoProvider><Routes><Route path={route} element={el} /></Routes></UndoProvider>
  </MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const calls = (n) => log.filter((l) => l.name === n);

describe("the event screen's versions (195.7a)", () => {
  it("lists them in words and restores one through the inline confirm, with the note", async () => {
    wrap(`/admin/events/${IDS.E(1)}`, "/admin/events/:eventId", <AdminEventDetailScreen />);
    const box = await screen.findByTestId("admin-versions");
    const list = await within(box).findByTestId("admin-version-list");
    const rows = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/לפני מחיקה · 141 רשומות · 30 שולחנות/);
    expect(rows[2]).toMatch(/לפני מחיקה גדולה · 152 רשומות · 32 שולחנות/);
    fireEvent.click(within(list).getAllByRole("button", { name: "שחזור לגרסה הזו" })[2]);
    fireEvent.change(within(box).getByLabelText(/למה/), { target: { value: "הלקוח התקשר" } });
    fireEvent.click(within(box).getByRole("button", { name: "שחזור" }));
    await within(box).findByText(/האירוע שוחזר לגרסה מ/);
    expect(calls("admin_restore_event_version")).toEqual([{ name: "admin_restore_event_version", args: { p_version: 501, p_note: "הלקוח התקשר" } }]);
    // The list is read again, with the way back on top.
    await waitFor(() => expect(within(box).getAllByRole("listitem")[0].textContent).toMatch(/לפני שחזור \(מנהל\)/));
  });
});

describe("the customer screen's bin (195.7a)", () => {
  it("shows the deleted event apart from the live ones, and brings it back", async () => {
    wrap(`/admin/customers/${IDS.U(1)}`, "/admin/customers/:userId", <AdminCustomerScreen />);
    const bin = await screen.findByTestId("admin-deleted-events");
    expect(within(bin).getByText("החינה של דנה")).toBeTruthy();
    fireEvent.click(within(bin).getByRole("button", { name: "החזרה" }));          // opens the confirm
    fireEvent.click(within(bin).getByRole("button", { name: "החזרה" }));          // the confirm's own
    await within(bin).findByText(/חזר לרשימת האירועים של הלקוח/);
    expect(calls("admin_restore_deleted_event")[0].args).toEqual({ p_event: IDS.E(90), p_note: null });
    expect(state.bin[IDS.U(1)]).toEqual([]);
  });
});
