// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";

/* שימוש ב־AI, יומן פעולות, מנהלים, הגדרות (176, spec §4.12–4.16). */
let state;
const log = [];
const forced = {};
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      log.push({ name, args });
      const f = forced[name]; delete forced[name];
      const a = f ?? answerRpc(name, args, state);
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
  },
}));
const { default: AdminAiScreen } = await import("./AdminAiScreen.jsx");
const { default: AdminAuditScreen } = await import("./AdminAuditScreen.jsx");
const { default: AdminAdminsScreen } = await import("./AdminAdminsScreen.jsx");
const { default: AdminSettingsScreen } = await import("./AdminSettingsScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");
const { estimateIls, formatIls } = await import("../lib/aiCost.js");
const open = (El, path = "/admin/x") => render(<MemoryRouter initialEntries={[path]}><UndoProvider><El /></UndoProvider></MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const calls = (n) => log.filter((l) => l.name === n);

describe("שימוש ב־AI", () => {
  it("14 days in a table, a column per kind, and the estimate labelled הערכה", async () => {
    open(AdminAiScreen);
    const table = await screen.findByTestId("ai-daily");
    expect(calls("admin_ai_usage")[0].args).toEqual({ p_days: 14 });
    expect(within(table).getByRole("columnheader", { name: "זיהוי מפת אולם" })).toBeTruthy();
    expect(within(table).getByRole("columnheader", { name: "עלות (הערכה)" })).toBeTruthy();
    expect(within(table).getAllByRole("row").length).toBe(15);
    const d = answerRpc("admin_ai_usage", { p_days: 14 }, state).body.daily;
    const calls30 = d.reduce((n, x) => n + x.calls, 0);
    const ils = d.reduce((n, x) => n + estimateIls(x.kind, x.calls), 0);
    expect(screen.getByTestId("ai-total").textContent.startsWith(`סך הכל ${calls30} זיהויים · עלות משוערת ${formatIls(ils)} (הערכה`)).toBe(true);
  });
  it("top events and accounts link to their screens", async () => {
    open(AdminAiScreen);
    const ev = (await screen.findByRole("heading", { name: /האירועים שהשתמשו הכי הרבה/ })).closest("section");
    expect(within(ev).getByRole("link").getAttribute("href")).toBe(`/admin/events/${IDS.E(1)}`);
    const us = screen.getByRole("heading", { name: /החשבונות שהשתמשו הכי הרבה/ }).closest("section");
    expect(within(us).getByRole("link").getAttribute("href")).toBe(`/admin/customers/${IDS.U(1)}`);
  });
});

describe("יומן פעולות", () => {
  it("rows in words: label, change, who; a family chip filters on the server; ?target= narrows to one event", async () => {
    state.audit.unshift({ id: 150, at: "2026-12-13T08:00:00Z", actor: IDS.ADMIN_ID, actor_email: "owner@example.com", action: "ai_bonus.set",
      target_type: "event", target_id: IDS.E(1), before: { extra: 10 }, after: { extra: 15 }, note: "בקשה" });
    open(AdminAuditScreen, "/admin/audit");
    const rows = await screen.findAllByTestId("audit-row");
    expect(rows[0].textContent).toMatch(/זיהויי AI נוספים לאירוע/);
    expect(rows[0].textContent).toMatch(/תוספת זיהויים: מ־10 ל־15/);
    expect(within(rows[0]).getByRole("link", { name: "למה שהשתנה" }).getAttribute("href")).toBe(`/admin/events/${IDS.E(1)}`);
    fireEvent.click(screen.getByRole("button", { name: "חבילות" }));
    await waitFor(() => expect(calls("admin_list_audit").at(-1).args.p_action_prefix).toBe("package."));
    await waitFor(() => expect(screen.getAllByTestId("audit-row")).toHaveLength(1));
  });
  it("?target=event:<id> → p_target_type / p_target_id, and a way back to the whole log", async () => {
    open(AdminAuditScreen, `/admin/audit?target=event:${IDS.E(1)}`);
    await screen.findAllByTestId("audit-row");
    expect(calls("admin_list_audit")[0].args).toMatchObject({ p_target_type: "event", p_target_id: IDS.E(1) });
    expect(screen.getByRole("button", { name: "כל היומן" })).toBeTruthy();
  });
  // Replaces AdminActivityScreen.setup.test.jsx (C5, deleted with the screen in
  // track 4): a log the server does not have yet is a calm box, never a raw
  // PostgREST sentence — and any OTHER failure is still an error, not that box.
  it("before the migration: the calm box, no raw server text", async () => {
    forced.admin_list_audit = { status: 404, body: { code: "PGRST202", message: "Could not find the function public.admin_list_audit" } };
    open(AdminAuditScreen, "/admin/audit");
    expect(await screen.findByText("החלק הזה יעבוד אחרי עדכון השרת (מחכה לאישור שלכם).")).toBeTruthy();
    expect(screen.queryByText(/Could not find/)).toBeNull();
    expect(screen.queryByText(/משהו השתבש/)).toBeNull();
  });
  it("any other failure is an error with a retry, not the calm box", async () => {
    forced.admin_list_audit = { status: 500, body: { code: "XX000", message: "boom" } };
    open(AdminAuditScreen, "/admin/audit");
    expect(await screen.findByText(/משהו השתבש/)).toBeTruthy();
    expect(screen.queryByText(/מחכה לאישור שלכם/)).toBeNull();
    expect(screen.getByRole("button", { name: /נסו שוב/ })).toBeTruthy();
  });
});

describe("מנהלים — tier 2, and the server's refusals as it said them", () => {
  it("add: the email typed again to confirm; an account that does not exist gets the server's sentence", async () => {
    open(AdminAdminsScreen);
    await screen.findByRole("heading", { name: "המנהלים (1)" });
    fireEvent.change(screen.getByLabelText("המייל של החשבון"), { target: { value: "nobody@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const dlg = await screen.findByRole("alertdialog");
    const go = within(dlg).getByRole("button", { name: "הוספה כמנהל" });
    expect(go.disabled).toBe(true);
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "nobody@example.com" } });
    fireEvent.click(go);
    expect((await screen.findByTestId("admins-msg")).textContent).toBe("אין חשבון עם המייל הזה — הם צריכים להירשם קודם");
  });
  it("add an existing customer → the list grows", async () => {
    open(AdminAdminsScreen);
    await screen.findByRole("heading", { name: "המנהלים (1)" });
    fireEvent.change(screen.getByLabelText("המייל של החשבון"), { target: { value: "office@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const dlg = await screen.findByRole("alertdialog");
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "office@example.com" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "הוספה כמנהל" }));
    expect(await screen.findByRole("heading", { name: "המנהלים (2)" })).toBeTruthy();
    expect(state.admins).toContain(IDS.U(4));
  });
  it("removing yourself: the server refuses, and the screen shows its sentence", async () => {
    open(AdminAdminsScreen);
    await screen.findByRole("heading", { name: "המנהלים (1)" });
    fireEvent.click(screen.getByRole("button", { name: "הסרה" }));
    const dlg = await screen.findByRole("alertdialog");
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "מאשר" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "הסרה מהניהול" }));
    expect((await screen.findByTestId("admins-msg")).textContent).toBe("אי אפשר להסיר את עצמכם מהניהול");
    expect(state.admins).toEqual([IDS.ADMIN_ID]);
  });
  it("removing the last admin: the server's last-admin sentence", async () => {
    state = makeAdminState({ admins: [IDS.U(4)] });
    open(AdminAdminsScreen);
    await screen.findByRole("heading", { name: "המנהלים (1)" });
    fireEvent.click(screen.getByRole("button", { name: "הסרה" }));
    const dlg = await screen.findByRole("alertdialog");
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "מאשר" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "הסרה מהניהול" }));
    expect((await screen.findByTestId("admins-msg")).textContent).toBe("זה המנהל האחרון — אי אפשר להסיר אותו");
  });
});

describe("הגדרות — notes and what is connected; the dead fields are gone (59)", () => {
  it("no product name, support email, event defaults or feature switches", async () => {
    const { container } = open(AdminSettingsScreen);
    await screen.findByRole("heading", { name: "הערות לעצמי" });
    for (const gone of ["שם המוצר", "אימייל תמיכה", "קיבולת שולחן", "דגלי תכונות", "סנכרון ענן", "ברירות מחדל"]) expect(container.textContent).not.toContain(gone);
    expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(0);
    expect(container.querySelectorAll("input")).toHaveLength(0);
    const st = screen.getByRole("heading", { name: "מה מחובר" }).closest("section");
    expect(st.textContent).toMatch(/תשלומים.*לא מחובר — דורש קוד \(41\)/);
    // Real state now (spec night2 §2.5): jsdom runs on localhost, not the panel domain.
    expect(st.textContent).toMatch(/דומיין לפאנל.*פועל בכתובת הזמנית — הדומיין מחכה להגדרה/);
    expect(within(st).getByText("localhost").closest("bdi").getAttribute("dir")).toBe("ltr");
  });
  it("what is connected reads whoami's MFA and admin_site_notice (spec night2 §2.5)", async () => {
    const { AdminSessionContext } = await import("../lib/adminSession.js");
    state = makeAdminState({ notice: { active: true, kind: "maintenance", message: "עבודות הלילה" } });
    const { unmount } = render(<MemoryRouter><AdminSessionContext.Provider value={{ userId: IDS.ADMIN_ID, mfaEnrolled: false }}>
      <UndoProvider><AdminSettingsScreen /></UndoProvider></AdminSessionContext.Provider></MemoryRouter>);
    const list = await screen.findByTestId("connections");
    await waitFor(() => expect(list.querySelector('[data-row="notice"]')).not.toBeNull());
    expect(list.querySelector('[data-row="mfa"]').textContent).toMatch(/לא מופעלת/);
    expect(list.querySelector('[data-row="notice"]').textContent).toMatch(/מוצגת עכשיו ללקוחות/);
    expect(within(list.querySelector('[data-row="notice"]')).getByRole("link").getAttribute("href")).toBe("/admin/notice");
    unmount();
    // A server without admin_site_notice: the row is not shown; unknown MFA: no row either.
    forced.admin_site_notice = { status: 404, body: { code: "PGRST202", message: "Could not find the function public.admin_site_notice" } };
    open(AdminSettingsScreen);
    const list2 = await screen.findByTestId("connections");
    await waitFor(() => expect(calls("admin_site_notice").length).toBeGreaterThanOrEqual(2));
    expect(list2.querySelector('[data-row="notice"]')).toBeNull();
    expect(list2.querySelector('[data-row="mfa"]')).toBeNull();
  });
  it("saving the notes goes through admin_set_caps with the updated_at it read; a stale tab gets the conflict message", async () => {
    open(AdminSettingsScreen);
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "לבדוק את הספק ביום ראשון" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    await screen.findByText("נשמר.");
    expect(calls("admin_set_caps")[0].args).toEqual({ p_values: { system_notes: "לבדוק את הספק ביום ראשון" }, p_expected_updated_at: "2026-12-10T08:00:00.123456+00:00" });
    expect(state.caps.system_notes).toBe("לבדוק את הספק ביום ראשון");
    // A second save, nothing in between: it sends the NEW updated_at (from the reload) and succeeds.
    const afterFirst = state.capsUpdatedAt;
    await waitFor(() => expect(calls("admin_caps").length).toBeGreaterThanOrEqual(2));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "שינוי שני" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    await waitFor(() => expect(state.caps.system_notes).toBe("שינוי שני"));
    expect(calls("admin_set_caps")[1].args.p_expected_updated_at).toBe(afterFirst);
    await waitFor(() => expect(calls("admin_caps").length).toBeGreaterThanOrEqual(3));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "שינוי שלישי" } });
    // another tab moves it before this save
    state.capsUpdatedAt = "2026-12-13T03:00:00Z";
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    expect((await screen.findByRole("alert")).textContent).toBe("הערכים השתנו בלשונית אחרת — טענו מחדש.");
  });
});

describe("מנהלים — the MFA column (spec night2 §2.6)", () => {
  it("'מופעלת' / 'לא מופעלת' per admin, with a link to turn it on for yourself", async () => {
    state = makeAdminState({ admins: [IDS.ADMIN_ID, IDS.U(4)], mfaEnrolled: [IDS.U(4)] });
    open(AdminAdminsScreen);
    await screen.findByRole("heading", { name: "המנהלים (2)" });
    const cells = screen.getAllByTestId("admin-mfa").map((e) => e.textContent);
    expect(cells).toEqual(expect.arrayContaining(["כניסה בשני שלבים: לא מופעלת · להפעלה", "כניסה בשני שלבים: מופעלת"]));
    expect(screen.getByRole("link", { name: "להפעלה" }).getAttribute("href")).toBe("/admin/settings#mfa");
    expect(screen.queryByText(/תתווסף בהמשך/)).toBeNull();
  });
});
