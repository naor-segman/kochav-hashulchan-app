// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, within } from "../../test/dom.js";
import { answerRpc, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";

/* לקוח (176, spec §4.3) on the fixtures, which keep state like the server:
 * a grant shows up in the purchases on reload and its undo revokes it. */
let state;
let extraEvents = [];
const log = [];
const authReset = vi.fn(async () => { log.push("auth.reset"); return { data: {}, error: null }; });
const authResend = vi.fn(async () => { log.push("auth.resend"); return { data: {}, error: null }; });
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      log.push(name);
      const a = answerRpc(name, args, state);
      if (name === "admin_user_detail" && extraEvents.length && a.status === 200) a.body = { ...a.body, events: [...a.body.events, ...extraEvents] };
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
    auth: { resetPasswordForEmail: (...a) => authReset(...a), resend: (...a) => authResend(...a) },
  },
}));
const { default: AdminCustomerScreen } = await import("./AdminCustomerScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");

const DANA = IDS.U(1);    // two events, confirmed email
const ROMI = IDS.U(3);    // no events, unconfirmed
const open = (id) => render(
  <MemoryRouter initialEntries={[`/admin/customers/${id}`]}>
    <UndoProvider><Routes><Route path="/admin/customers/:userId" element={<AdminCustomerScreen />} /></Routes></UndoProvider>
  </MemoryRouter>);
beforeEach(() => { state = makeAdminState(); extraEvents = []; log.length = 0; authReset.mockClear(); authResend.mockClear(); });
const actions = () => screen.getByRole("heading", { name: "מה אפשר לעשות" }).closest("section");

describe("לקוח — what the owner sees", () => {
  it("header: the name, the email LTR, the state; events and purchases from the server", async () => {
    open(DANA);
    expect(await screen.findByRole("heading", { level: 1, name: "דנה כהן" })).toBeTruthy();
    expect(screen.getAllByText("dana.cohen@example.com")[0].closest("[dir]").getAttribute("dir")).toBe("ltr");
    expect(screen.getByRole("heading", { name: "האירועים (2)" })).toBeTruthy();
    const events = screen.getByRole("heading", { name: "האירועים (2)" }).closest("section");
    expect(within(events).getByText("החתונה של דנה ויוסי").closest("a").getAttribute("href")).toBe(`/admin/events/${IDS.E(1)}`);
    const purchases = screen.getByRole("heading", { name: "רכישות" }).closest("section");
    expect(within(purchases).getByText(/ניתן ידנית/)).toBeTruthy();
  });

  it("not found → says so, with a way back", async () => {
    open("c0000000-0000-4000-8000-000000000999");
    expect((await screen.findByRole("alert")).textContent).toMatch(/לא נמצא/);
    expect(screen.getByRole("link", { name: "לרשימת הלקוחות" })).toBeTruthy();
  });

  it("block and delete are live for a customer, and disabled with the reason for an admin (spec night2 §2.1)", async () => {
    // Replaces "disabled rows marked 'דורש הפעלה בשרת'": the function exists now.
    const { unmount } = open(DANA);
    await screen.findByRole("heading", { level: 1 });
    expect(within(actions()).getByRole("button", { name: "חסימת החשבון" })).toBeTruthy();
    expect(within(actions()).getByRole("button", { name: "מחיקת החשבון…" })).toBeTruthy();
    expect(within(actions()).queryByText("דורש הפעלה בשרת")).toBeNull();
    unmount();
    open(IDS.ADMIN_ID);
    await screen.findByRole("heading", { level: 1 });
    for (const t of ["חסימת חשבון", "מחיקת חשבון"]) {
      const row = within(actions()).getByText(t).closest("[aria-disabled]");
      expect(row.getAttribute("aria-disabled")).toBe("true");
      expect(within(row).getByText(/לא ניתן לחסום או למחוק מנהל/)).toBeTruthy();
      expect(within(row).queryByRole("button")).toBeNull();
    }
  });
});

describe("לקוח — grant a package (tier 1, then undo)", () => {
  it("before → after → אישור → the purchase appears; 'ביטול' revokes it", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(actions()).getByRole("button", { name: "פתיחת חבילה בתשלום" }));
    fireEvent.change(within(actions()).getByRole("combobox", { name: "לאיזה אירוע" }), { target: { value: IDS.E(2) } });
    fireEvent.click(within(actions()).getByLabelText("הכל עלינו — כולל שיחות"));
    fireEvent.click(within(actions()).getByRole("button", { name: "המשך" }));
    expect(screen.getByTestId("confirm-before").textContent).toBe("חינם באהבה");
    expect(screen.getByTestId("confirm-after").textContent).toBe("הכל עלינו — כולל שיחות");
    fireEvent.change(screen.getByLabelText(/למה \(לא חובה/), { target: { value: "פיצוי" } });
    fireEvent.click(screen.getByRole("button", { name: "אישור" }));
    expect(await screen.findByText(/נפתחה לאירוע „בר המצווה של איתי”/)).toBeTruthy();
    const granted = state.purchases.find((p) => p.event_id === IDS.E(2));
    expect(granted).toMatchObject({ plan: "enterprise", is_manually_managed: true, display_status: "active" });
    expect(state.audit[0]).toMatchObject({ action: "package.grant", note: "פיצוי" });
    fireEvent.click(await screen.findByRole("button", { name: "ביטול" }));
    expect(await screen.findByText("הפעולה בוטלה")).toBeTruthy();
    expect(state.purchases.find((p) => p.id === granted.id).display_status).toBe("cancelled");
    expect(log).toContain("admin_revoke_package");
  });

  // 195 review #4: never a package for an event in the customer's bin.
  it("the 'למה' choice never offers an event in the bin", async () => {
    extraEvents = [{ id: IDS.E(90), name: "החינה של דנה", type: "חינה", date: null, days: null, deleted_at: "2026-12-19T10:00:00Z", plan: "free" }];
    render(
      <MemoryRouter initialEntries={[`/admin/customers/${DANA}?grant=${IDS.E(90)}`]}>
        <UndoProvider><Routes><Route path="/admin/customers/:userId" element={<AdminCustomerScreen />} /></Routes></UndoProvider>
      </MemoryRouter>);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("combobox", { name: "לאיזה אירוע" })).toBeNull();   // ?grant= of a binned event is ignored
    fireEvent.click(within(actions()).getByRole("button", { name: "פתיחת חבילה בתשלום" }));
    const values = [...within(actions()).getByRole("combobox", { name: "לאיזה אירוע" }).options].map((o) => o.value);
    expect(values).toContain(IDS.E(2));
    expect(values).not.toContain(IDS.E(90));
  });

  it("arriving from the event screen (?grant=<event>) opens the form with that event chosen", async () => {
    render(
      <MemoryRouter initialEntries={[`/admin/customers/${DANA}?grant=${IDS.E(2)}`]}>
        <UndoProvider><Routes><Route path="/admin/customers/:userId" element={<AdminCustomerScreen />} /></Routes></UndoProvider>
      </MemoryRouter>);
    const select = await screen.findByRole("combobox", { name: "לאיזה אירוע" });
    expect(select.value).toBe(IDS.E(2));
  });

  it("?grant= naming someone else's event is ignored (the form stays closed)", async () => {
    render(
      <MemoryRouter initialEntries={[`/admin/customers/${DANA}?grant=${IDS.E(4)}`]}>
        <UndoProvider><Routes><Route path="/admin/customers/:userId" element={<AdminCustomerScreen />} /></Routes></UndoProvider>
      </MemoryRouter>);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("combobox", { name: "לאיזה אירוע" })).toBeNull();
  });

  it("only the paid plans are offered (frozen split: no tier is invented)", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(actions()).getByRole("button", { name: "פתיחת חבילה בתשלום" }));
    const radios = within(actions()).getAllByRole("radio").map((r) => r.value);
    expect(radios).toEqual(["pro", "enterprise"]);
  });

  it("a customer with no events can get a package on the whole account", async () => {
    open(ROMI);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(actions()).getByRole("button", { name: "פתיחת חבילה בתשלום" }));
    expect(within(actions()).getByRole("combobox", { name: "לאיזה אירוע" }).value).toBe("account");
    fireEvent.click(within(actions()).getByRole("button", { name: "המשך" }));
    fireEvent.click(screen.getByRole("button", { name: "אישור" }));
    expect(await screen.findByText(/נפתחה לכל החשבון/)).toBeTruthy();
    expect(state.purchases[0]).toMatchObject({ user_id: ROMI, event_id: null });
  });
});

describe("לקוח — the two auth emails: recorded first, then sent", () => {
  it("reset: admin_record_action BEFORE the auth call, redirect to the CUSTOMER site", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(actions()).getByRole("button", { name: "שליחת קישור לאיפוס סיסמה" }));
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    expect(await screen.findByText(/הקישור נשלח/)).toBeTruthy();
    expect(log.indexOf("admin_record_action")).toBeLessThan(log.indexOf("auth.reset"));
    expect(authReset).toHaveBeenCalledWith("dana.cohen@example.com", { redirectTo: "https://plan.unica-events.co.il/reset-password" });
    expect(state.audit[0]).toMatchObject({ action: "user.reset_email", target_id: DANA });
  });

  it("if recording fails, nothing is sent", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    const realIndex = log.length;
    fireEvent.click(within(actions()).getByRole("button", { name: "שליחת קישור לאיפוס סיסמה" }));
    state.audit = null;   // the fixture's audit() then throws → a 500 from the "server"
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(log.slice(realIndex)).toContain("admin_record_action");
    expect(authReset).not.toHaveBeenCalled();
  });

  it("resend confirmation is offered only to an unconfirmed account", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    expect(within(actions()).queryByRole("button", { name: "שליחה חוזרת של מייל אישור" })).toBeNull();
  });

  it("resend on an unconfirmed account: record, then resend({type:'signup'})", async () => {
    open(ROMI);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(actions()).getByRole("button", { name: "שליחה חוזרת של מייל אישור" }));
    fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
    expect(await screen.findByText("מייל האישור נשלח שוב.")).toBeTruthy();
    expect(log.indexOf("admin_record_action")).toBeLessThan(log.indexOf("auth.resend"));
    expect(authResend).toHaveBeenCalledWith({ type: "signup", email: "romi@example.com" });
  });
});

describe("לקוח — note and id", () => {
  it("saves the internal note through admin_set_note and offers undo", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.change(within(actions()).getByLabelText("הערה פנימית על הלקוח"), { target: { value: "לקוחה ותיקה" } });
    fireEvent.click(within(actions()).getByRole("button", { name: "שמירת ההערה" }));
    expect(await within(actions()).findByText("ההערה נשמרה.")).toBeTruthy();
    expect(state.notes[`user:${DANA}`]).toBe("לקוחה ותיקה");
    fireEvent.click(await screen.findByRole("button", { name: "ביטול" }));
    expect(await screen.findByText("הפעולה בוטלה")).toBeTruthy();
    expect(state.notes[`user:${DANA}`]).toBeUndefined();
  });

  it("copies the id", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(within(actions()).getByRole("button", { name: "העתקת המזהה" }));
    expect(await within(actions()).findByText("הועתק")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(DANA);
  });
});

describe("לקוח — מה קרה בחשבון (spec night2 D17)", () => {
  it("the timeline: newest first, from the detail already loaded, events linked", async () => {
    open(DANA);
    await screen.findByRole("heading", { level: 1 });
    const tl = screen.getByRole("heading", { name: "מה קרה בחשבון" }).closest("section");
    const items = within(tl).getAllByRole("listitem");
    // Fixture: the wedding was edited 2 h ago, the last sign-in was 3 h ago.
    expect(items[0].textContent).toMatch(/עדכון אחרון באירוע „החתונה של דנה ויוסי”/);
    expect(items[1].textContent).toMatch(/הכניסה האחרונה לאתר/);
    expect(items[items.length - 1].textContent).toMatch(/נרשם לאתר/);
    expect(within(tl).getByRole("link", { name: "פתח אירוע „החתונה של דנה ויוסי”" }).getAttribute("href")).toBe(`/admin/events/${IDS.E(1)}`);
    for (const b of tl.querySelectorAll("bdi")) expect(b.getAttribute("dir")).toBe("ltr");
    // No second request: the timeline reads admin_user_detail's answer.
    expect(log.filter((n) => n === "admin_user_detail")).toHaveLength(1);
  });
});
