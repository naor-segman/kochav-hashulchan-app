// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, answerAdminFunction, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";
import { AdminSessionContext } from "../lib/adminSession.js";
import { BAN_COPY, FAILED_COPY, MFA_COPY } from "../lib/userActionCopy.js";

/* לקוח — block, unblock, delete (176, spec night2 §2.1), through the
   admin-user-action function as the fixtures answer it in each mode. */
let state;
let fnMode = "ok";
const fnCalls = [];
const rpcCalls = [];
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      rpcCalls.push(name);
      const a = answerRpc(name, args, state);
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
    functions: {
      invoke: async (name, { body }) => {
        fnCalls.push({ name, body });
        const a = answerAdminFunction(body, state, { mode: fnMode });
        if (a.status === 200) return { data: a.body, error: null };
        const response = { status: a.status, clone: () => ({ json: async () => a.body }) };
        return { data: null, error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code", context: response }, response };
      },
    },
    auth: { resetPasswordForEmail: async () => ({ error: null }), resend: async () => ({ error: null }) },
  },
}));
const { default: AdminCustomerScreen } = await import("./AdminCustomerScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");

const DANA = IDS.U(1);
const YOSSI = IDS.U(2);
const refresh = vi.fn(async () => null);
function open(id, { self = IDS.ADMIN_ID } = {}) {
  return render(
    <MemoryRouter initialEntries={[`/admin/customers/${id}`]}>
      <AdminSessionContext.Provider value={{ userId: self, email: "owner@example.com", role: "admin", migrated: true, signOut: async () => {}, refresh }}>
        <UndoProvider>
          <Routes>
            <Route path="/admin/customers/:userId" element={<AdminCustomerScreen />} />
            <Route path="/admin/customers" element={<h1>רשימת הלקוחות</h1>} />
          </Routes>
        </UndoProvider>
      </AdminSessionContext.Provider>
    </MemoryRouter>);
}
beforeEach(() => { state = makeAdminState(); fnMode = "ok"; fnCalls.length = 0; rpcCalls.length = 0; refresh.mockClear(); });
const actions = () => screen.getByRole("heading", { name: "מה אפשר לעשות" }).closest("section");
const row = (id) => screen.getByTestId(id);
const detailReads = () => rpcCalls.filter((n) => n === "admin_user_detail").length;

describe("block and unblock — tier 1", () => {
  it("ban: the copy, before → after, the function with the known email and the note; then 'חסום' and unban", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1, name: "דנה כהן" });
    expect(within(row("row-ban")).getByText(BAN_COPY)).toBeTruthy();
    fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימת החשבון" }));
    expect(within(row("row-ban")).getByTestId("confirm-before").textContent).toBe("פעיל");
    expect(within(row("row-ban")).getByTestId("confirm-after").textContent).toBe("חסום");
    expect(within(row("row-ban")).queryByRole("textbox", { name: /הקלידו/ })).toBeNull();   // no typed email for a ban
    fireEvent.change(within(row("row-ban")).getByLabelText(/למה/), { target: { value: "ספאם" } });
    fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימה" }));
    await waitFor(() => expect(screen.getAllByText("חסום").length).toBeGreaterThan(0));
    expect(fnCalls[0]).toEqual({ name: "admin-user-action", body: { action: "ban", user_id: DANA, confirm_email: "dana.cohen@example.com", note: "ספאם" } });
    expect(state.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["user.ban", "user.ban.done"]));
    // The row turned into "ביטול חסימה".
    const r = await screen.findByTestId("row-ban");
    expect(within(r).getByText("ביטול חסימה")).toBeTruthy();
    // …and still says it worked: the row remounts on the flip, the line must survive it.
    expect(within(r).getByRole("status")).toHaveTextContent("החשבון נחסם.");
    fireEvent.click(within(r).getByRole("button", { name: "ביטול החסימה" }));
    fireEvent.click(within(screen.getByTestId("row-ban")).getAllByRole("button", { name: "ביטול החסימה" }).at(-1));
    await waitFor(() => expect(fnCalls).toHaveLength(2));
    expect(fnCalls[1].body.action).toBe("unban");
    await waitFor(() => expect(within(screen.getByTestId("row-ban")).getByText("חסימת חשבון")).toBeTruthy());
    expect(within(screen.getByTestId("row-ban")).getByRole("status")).toHaveTextContent("החסימה בוטלה.");
  });

  it("not deployed: the §0.2 sentence, the box stays open, the customer is re-read", async () => {
    fnMode = "notDeployed";
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    const before = detailReads();
    fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימת החשבון" }));
    fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימה" }));
    expect(await within(row("row-ban")).findByRole("alert")).toHaveTextContent("הפעולה הזאת תעבוד אחרי הפעלת הפונקציה בשרת (מחכה לאישור שלכם).");
    await waitFor(() => expect(detailReads()).toBeGreaterThan(before));
  });

  it("mfa, invalid and failed each have their sentence", async () => {
    for (const [mode, text] of [["mfa", MFA_COPY], ["invalid", "האימייל שהוקלד לא תואם"], ["failed", FAILED_COPY]]) {
      fnMode = mode;
      const { unmount } = open(DANA);
      await screen.findByRole("heading", { level: 1 });
      fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימת החשבון" }));
      fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימה" }));
      expect(await within(row("row-ban")).findByRole("alert"), mode).toHaveTextContent(text);
      unmount();
    }
  });
});

describe("mfa from the function → the guard's code screen", () => {
  it("an aal1 session: the line says so and the guard is asked to re-check (which shows the challenge)", async () => {
    fnMode = "mfa";
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימת החשבון" }));
    fireEvent.click(within(row("row-ban")).getByRole("button", { name: "חסימה" }));
    expect(await within(row("row-ban")).findByRole("alert")).toHaveTextContent(MFA_COPY);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("delete — tier 2, the email typed", () => {
  it("the dialog says what goes and what stays; the button waits for the exact email; success → the list and 'החשבון נמחק'", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקת החשבון…" }));
    fireEvent.change(within(row("row-delete")).getByLabelText(/למה/), { target: { value: "ביקשה בוואטסאפ" } });
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקה…" }));
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg).toHaveTextContent("יימחקו: החשבון, 2 אירועים, כל רשימות האורחים, האישורים, המתנות והקבצים שלהם.");
    expect(dlg).toHaveTextContent("רכישות נשמרות בלי פרטים מזהים (הנהלת חשבונות).");
    expect(dlg).toHaveTextContent("לא ניתן לבטל.");
    const go = within(dlg).getByRole("button", { name: "מחיקה לצמיתות" });
    expect(go).toBeDisabled();
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "dana.cohen@example" } });
    expect(go).toBeDisabled();
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "dana.cohen@example.com" } });
    fireEvent.click(go);
    expect(await screen.findByRole("heading", { name: "רשימת הלקוחות" })).toBeTruthy();
    expect(screen.getByText("החשבון נמחק")).toBeTruthy();
    expect(fnCalls[0].body).toEqual({ action: "delete", user_id: DANA, confirm_email: "dana.cohen@example.com", note: "ביקשה בוואטסאפ" });
    expect(state.deleted).toEqual([DANA]);
  });

  it("cancelling the dialog calls nothing", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקת החשבון…" }));
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקה…" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "ביטול" }));
    expect(fnCalls).toHaveLength(0);
  });

  it("a server refusal (an active paid purchase) is shown as said, and the customer re-read", async () => {
    fnMode = "invalid";
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    const before = detailReads();
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקת החשבון…" }));
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקה…" }));
    const dlg = await screen.findByRole("alertdialog");
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "dana.cohen@example.com" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "מחיקה לצמיתות" }));
    expect(await within(row("row-delete")).findByRole("alert")).toHaveTextContent("האימייל שהוקלד לא תואם");
    expect(screen.queryByRole("heading", { name: "רשימת הלקוחות" })).toBeNull();
    await waitFor(() => expect(detailReads()).toBeGreaterThan(before));
  });

  it("one event says 'אירוע אחד'; none says so", async () => {
    open(YOSSI);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקת החשבון…" }));
    fireEvent.click(within(row("row-delete")).getByRole("button", { name: "מחיקה…" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("יימחקו: החשבון, אירוע אחד,");
  });
});

describe("who cannot be blocked or deleted", () => {
  it("yourself: both rows disabled with 'את החשבון שלכם', no buttons", async () => {
    open(DANA, { self: DANA });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByTestId("row-ban")).toBeNull();
    expect(within(actions()).getAllByText("לא ניתן לחסום או למחוק את החשבון שלכם.")).toHaveLength(2);
  });
  it("another admin: disabled with the way out (the admins screen)", async () => {
    state = makeAdminState({ admins: [IDS.ADMIN_ID, YOSSI] });
    open(YOSSI);
    await screen.findByRole("heading", { level: 1 });
    expect(within(actions()).getAllByText(/קודם מורידים אותו מניהול במסך מנהלים/)).toHaveLength(2);
    expect(screen.queryByTestId("row-delete")).toBeNull();
  });
});

/* 195 round 3 (owner 30.12): the support assistant is for paid accounts; the
   owner opens it here for anyone else — admin_set_support_bot, tier 1. */
describe("the support assistant's switch (round 3)", () => {
  it("a free account: closed; opened with a note, the server's row reads back 'פתוח'; then closed again", async () => {
    open(YOSSI);
    const r = await screen.findByTestId("row-support-bot");
    expect(r.textContent).toContain("סגור — חשבון בלי חבילה בתשלום");
    fireEvent.click(within(r).getByTestId("support-bot-toggle"));
    fireEvent.change(within(r).getByLabelText(/למה/), { target: { value: "לקוח חשוב" } });
    fireEvent.click(within(r).getByRole("button", { name: "פתיחה" }));
    await waitFor(() => expect(row("row-support-bot").textContent).toContain("פתוח — פתחתם אותו מכאן"));
    expect(state.supportBot[YOSSI]).toBeTruthy();
    expect(state.audit[0]).toMatchObject({ action: "user.support_bot", target_id: YOSSI, after: { enabled: true }, note: "לקוח חשוב" });
    fireEvent.click(within(row("row-support-bot")).getByTestId("support-bot-toggle"));
    fireEvent.click(within(row("row-support-bot")).getByRole("button", { name: "סגירה" }));
    await waitFor(() => expect(row("row-support-bot").textContent).toContain("סגור"));
    expect(state.supportBot[YOSSI]).toBeUndefined();
  });
  it("a paid account: open because it paid — said so", async () => {
    open(DANA);
    expect((await screen.findByTestId("row-support-bot")).textContent).toContain("פתוח — יש לחשבון חבילה בתשלום");
  });
});
