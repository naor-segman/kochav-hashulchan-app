// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";

/* Decisions 13b–13c: the customer cannot delete an event with a live package;
 * the owner can, from the event's screen (admin_delete_event) — into the
 * customer's bin, with the note in the log. */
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
const { UndoProvider } = await import("./UndoToast.jsx");

const open = (id) => render(
  <MemoryRouter initialEntries={[`/admin/events/${id}`]}>
    <UndoProvider><Routes><Route path="/admin/events/:eventId" element={<AdminEventDetailScreen />} /></Routes></UndoProvider>
  </MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const calls = (n) => log.filter((l) => l.name === n);

describe("מחיקת האירוע — from the panel", () => {
  it("a paid event: says the customer cannot, confirms with a note, calls admin_delete_event", async () => {
    open(IDS.E(1));
    const r = await screen.findByTestId("delete-event");
    fireEvent.click(within(r).getByText("מחיקת האירוע"));
    expect(r.textContent).toMatch(/חבילה פעילה — הלקוח לא יכול למחוק אותו בעצמו/);
    fireEvent.click(within(r).getByRole("button", { name: "מחיקה" }));
    fireEvent.change(within(r).getByLabelText("למה (לא חובה, נשמר ביומן)"), { target: { value: "ביטול עסקה" } });
    fireEvent.click(within(r).getAllByRole("button", { name: "מחיקה" }).at(-1));
    await waitFor(() => expect(calls("admin_delete_event")).toHaveLength(1));
    expect(calls("admin_delete_event")[0].args).toEqual({ p_event: IDS.E(1), p_note: "ביטול עסקה" });
    expect(await within(r).findByRole("status")).toHaveProperty("textContent", expect.stringMatching(/עבר לאירועים שנמחקו של הלקוח/));
    expect(state.audit.some((a) => a.action === "event.delete" && a.target_id === IDS.E(1) && a.before.paid === true)).toBe(true);
  });
  it("a free event: no package line", async () => {
    open(IDS.E(2));
    const r = await screen.findByTestId("delete-event");
    fireEvent.click(within(r).getByText("מחיקת האירוע"));
    expect(r.textContent).not.toMatch(/חבילה פעילה/);
  });
});
