// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, answerAdminFunction, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";
import { AdminSessionContext } from "../lib/adminSession.js";

/* The remote tools (WORKPLAN 195.7b) on the customer and event screens:
   confirm / change an email (admin-user-action), replace a leaked link,
   transfer an event, export the guests, and the read-only sync status. */
let state;
const fnCalls = [];
const rpcCalls = [];
const download = vi.fn(async () => {});
vi.mock("../lib/supportTools.js", async (orig) => ({ ...(await orig()), downloadGuestFile: (...a) => download(...a) }));
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      const a = answerRpc(name, args, state);
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
    functions: {
      invoke: async (name, { body }) => {
        fnCalls.push({ name, body });
        const a = answerAdminFunction(body, state);
        if (a.status === 200) return { data: a.body, error: null };
        const response = { status: a.status, clone: () => ({ json: async () => a.body }) };
        return { data: null, error: { name: "FunctionsHttpError", message: "x", context: response }, response };
      },
    },
    auth: { resetPasswordForEmail: async () => ({ error: null }), resend: async () => ({ error: null }) },
  },
}));
const { default: AdminCustomerScreen } = await import("./AdminCustomerScreen.jsx");
const { default: AdminEventDetailScreen } = await import("./AdminEventDetailScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");

const session = { userId: IDS.ADMIN_ID, email: "owner@example.com", role: "admin", migrated: true, signOut: async () => {}, refresh: async () => null };
function open(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AdminSessionContext.Provider value={session}>
        <UndoProvider>
          <Routes>
            <Route path="/admin/customers/:userId" element={<AdminCustomerScreen />} />
            <Route path="/admin/events/:eventId" element={<AdminEventDetailScreen />} />
          </Routes>
        </UndoProvider>
      </AdminSessionContext.Provider>
    </MemoryRouter>);
}
beforeEach(() => { state = makeAdminState(); fnCalls.length = 0; rpcCalls.length = 0; download.mockClear(); });
const calls = (n) => rpcCalls.filter((c) => c.name === n);

describe("customer: confirm and change the email (195.7b)", () => {
  it("unconfirmed customer: 'אישור המייל ידנית' → the function with the known email; then the row says done", async () => {
    open(`/admin/customers/${IDS.U(3)}`);
    const row = await screen.findByTestId("row-confirm-email");
    fireEvent.click(within(row).getByRole("button", { name: "אישור המייל" }));
    fireEvent.click(within(row).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(within(screen.getByTestId("row-confirm-email")).getByRole("status").textContent).toContain("המייל אושר"));
    expect(fnCalls[0].body).toMatchObject({ action: "confirm_email", user_id: IDS.U(3), confirm_email: "romi@example.com" });
  });
  it("a confirmed customer has no confirm row", async () => {
    open(`/admin/customers/${IDS.U(1)}`);
    await screen.findByTestId("row-change-email");
    expect(screen.queryByTestId("row-confirm-email")).toBeNull();
  });
  it("change: needs the new address AND the current one typed; sends both; the server's refusal is shown", async () => {
    open(`/admin/customers/${IDS.U(1)}`);
    const row = await screen.findByTestId("row-change-email");
    fireEvent.click(within(row).getByRole("button", { name: "שינוי המייל…" }));
    const [next, current] = within(row).getAllByRole("textbox");
    const go = within(row).getByRole("button", { name: "המשך" });
    fireEvent.change(next, { target: { value: "yossi.levi@example.com" } });
    expect(go.disabled).toBe(true);                        // current not typed
    fireEvent.change(current, { target: { value: "DANA.cohen@example.com" } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    fireEvent.click(within(row).getByRole("button", { name: "שינוי" }));
    expect(await within(row).findByText("כבר יש חשבון עם המייל הזה")).toBeTruthy();   // taken by Yossi
    fireEvent.click(within(row).getByRole("button", { name: "ביטול" }));
    fireEvent.change(within(row).getAllByRole("textbox")[0], { target: { value: "Dana.New@example.com" } });
    fireEvent.click(within(row).getByRole("button", { name: "המשך" }));
    fireEvent.click(within(row).getByRole("button", { name: "שינוי" }));
    await waitFor(() => expect(within(screen.getByTestId("row-change-email")).getByRole("status").textContent).toContain("dana.new@example.com"));
    expect(fnCalls.at(-1).body).toMatchObject({ action: "change_email", user_id: IDS.U(1), new_email: "dana.new@example.com", confirm_email: "DANA.cohen@example.com" });
    await waitFor(() => expect(screen.getAllByText("dana.new@example.com").length).toBeGreaterThan(0));
  });
  it("another admin: change is disabled with its own reason", async () => {
    state = makeAdminState({ admins: [IDS.ADMIN_ID, IDS.U(2)] });
    open(`/admin/customers/${IDS.U(2)}`);
    expect(await screen.findByText("לא משנים מייל של מנהל — קודם מורידים אותו מניהול.")).toBeTruthy();
    expect(screen.queryByTestId("row-change-email")).toBeNull();
  });
});

describe("event: link, transfer, export, sync status (195.7b)", () => {
  const EV = IDS.E(1);
  it("replace a leaked link: only the links the event has; the RPC with the chosen key", async () => {
    open(`/admin/events/${EV}`);
    const row = await screen.findByTestId("rotate-link");
    const opts = [...within(row).getByRole("combobox").options].map((o) => o.value);
    expect(opts).toEqual(["rsvp", "invite", "album", "hostess"]);
    fireEvent.change(within(row).getByRole("combobox"), { target: { value: "hostess" } });
    fireEvent.click(within(row).getByRole("button", { name: "המשך" }));
    fireEvent.click(within(row).getByRole("button", { name: "החלפה" }));
    await waitFor(() => expect(within(screen.getByTestId("rotate-link")).getByRole("status").textContent).toContain("הקישור הוחלף"));
    expect(calls("admin_rotate_event_link")[0].args).toEqual({ p_event: EV, p_key: "hostess", p_note: null });
  });
  it("transfer: a real address enables it; before → after; the owner changes on the next read", async () => {
    open(`/admin/events/${EV}`);
    const row = await screen.findByTestId("transfer-event");
    const go = within(row).getByRole("button", { name: "המשך" });
    fireEvent.change(within(row).getByRole("textbox"), { target: { value: "not-an-email" } });
    expect(go.disabled).toBe(true);
    fireEvent.change(within(row).getByRole("textbox"), { target: { value: "yossi.levi@example.com" } });
    fireEvent.click(go);
    expect(within(row).getByTestId("confirm-before").textContent).toBe("dana.cohen@example.com");
    fireEvent.click(within(row).getByRole("button", { name: "העברה" }));
    await waitFor(() => expect(within(screen.getByTestId("transfer-event")).getByRole("status").textContent).toMatch(/הועבר ל־yossi\.levi@example\.com, עם החבילה שלו/));
    // yossi is the event's second manager (the fixture): the roles swap (decision 19).
    expect(within(screen.getByTestId("transfer-event")).getByRole("status").textContent).toContain("הוחלפו תפקידים: dana.cohen@example.com נשאר/ה כמנהל/ת נוסף/ת");
    expect(calls("admin_transfer_event")[0].args).toEqual({ p_event: EV, p_to_email: "yossi.levi@example.com", p_note: null });
    await waitFor(() => expect(screen.getByRole("link", { name: "yossi.levi@example.com" })).toBeTruthy());
  });
  it("export: the logged RPC, then the file", async () => {
    open(`/admin/events/${EV}`);
    const row = await screen.findByTestId("export-guests");
    fireEvent.click(within(row).getByRole("button", { name: "הורדת קובץ" }));
    fireEvent.click(within(row).getByRole("button", { name: "הורדה" }));
    await waitFor(() => expect(within(screen.getByTestId("export-guests")).getByRole("status").textContent).toContain("3 שורות"));
    expect(calls("admin_event_guests_export")).toHaveLength(1);
    expect(download).toHaveBeenCalledWith(expect.objectContaining({ event_name: "החתונה של דנה ויוסי" }));
    expect(state.audit[0].action).toBe("guests.export");
  });
  it("sync status: read-only lines, dates in an LTR run", async () => {
    open(`/admin/events/${EV}`);
    const sec = await screen.findByTestId("sync-status");
    await waitFor(() => expect(sec.textContent).toContain("נשמר בענן לאחרונה"));
    expect(sec.textContent).toMatch(/אישורי הגעה שעוד לא נכנסו לרשימה אצל הלקוח: 2/);
    for (const b of sec.querySelectorAll("bdi")) expect(b.getAttribute("dir")).toBe("ltr");
    expect(within(sec).queryByRole("button", { name: /שמירה|שינוי/ })).toBeNull();
  });
});
