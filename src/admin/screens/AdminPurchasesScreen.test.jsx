// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* רכישות (176, spec §4.6). Kept from the old screen's tests (122, סב39):
 * which event a purchase unlocks, and live counts by the entitlement rule —
 * now the server's summary, not a recount in the browser. */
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
const { default: AdminPurchasesScreen } = await import("./AdminPurchasesScreen.jsx");
const { default: AdminOverridesScreen } = await import("./AdminOverridesScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");

const open = (El, path = "/admin/purchases") => render(<MemoryRouter initialEntries={[path]}><UndoProvider><El /></UndoProvider></MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; window.innerWidth = 1440; });
const calls = (n) => log.filter((l) => l.name === n);
const rowOf = (text) => screen.getByText(text).closest("tr");

describe("רכישות — a deleted account (spec night2 §2.1)", () => {
  it("a purchase whose user_id is NULL says 'חשבון שנמחק' and links nowhere — table and card", async () => {
    state.purchases[2] = { ...state.purchases[2], user_id: null, email: null };
    open(AdminPurchasesScreen);
    expect(await screen.findByText("חשבון שנמחק")).toBeTruthy();
    expect(document.querySelector('a[href="/admin/customers/null"]')).toBeNull();
    expect(screen.getByText("חשבון שנמחק").closest("a")).toBeNull();
  });
});

describe("רכישות", () => {
  it("names what each purchase unlocks: the event, an admin comp, or nothing", async () => {
    open(AdminPurchasesScreen);
    expect(await screen.findByText("החתונה של דנה ויוסי")).toBeTruthy();
    expect(screen.getByText("כל החשבון (ידני)")).toBeTruthy();
    // The paid row whose event was deleted (event_deleted_at, 20261230100500).
    expect(screen.getByText("האירוע נמחק — החבילה לא פעילה")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "אירוע" })).toBeTruthy();
  });

  it("the header counts live packages by the server's rule — the orphan is not one", async () => {
    open(AdminPurchasesScreen);
    const line = await screen.findByTestId("purchases-summary");
    expect(line.textContent).toBe("חבילות פעילות: רץ אוטומטי — 1 · הכל עלינו — כולל שיחות — 1");
  });

  it("revoke only on a live manual row; a paid row says the refund needs code (41)", async () => {
    open(AdminPurchasesScreen);
    await screen.findByText("החתונה של דנה ויוסי");
    expect(within(rowOf("החתונה של דנה ויוסי")).getByRole("button", { name: "ביטול החבילה" })).toBeTruthy();
    const paid = rowOf("כנס לקוחות 2027");
    expect(within(paid).queryByRole("button")).toBeNull();
    expect(within(paid).getByText("החזר כספי — דורש קוד (41)")).toBeTruthy();
    expect(within(rowOf("האירוע נמחק — החבילה לא פעילה")).queryByRole("button")).toBeNull();
    expect(within(rowOf("כל החשבון (ידני)")).queryByRole("button")).toBeNull();   // already cancelled
  });

  it("revoke: before → after, a note, admin_revoke_package, then the row reads בוטל", async () => {
    open(AdminPurchasesScreen);
    await screen.findByText("החתונה של דנה ויוסי");
    fireEvent.click(within(rowOf("החתונה של דנה ויוסי")).getByRole("button", { name: "ביטול החבילה" }));
    const r = rowOf("החתונה של דנה ויוסי");
    expect(within(r).getByTestId("confirm-before").textContent).toBe("רץ אוטומטי");
    expect(within(r).getByTestId("confirm-after").textContent).toBe("בלי החבילה");
    fireEvent.change(within(r).getByLabelText(/למה/), { target: { value: "ניתן בטעות" } });
    fireEvent.click(within(r).getByRole("button", { name: "ביטול החבילה" }));
    await waitFor(() => expect(within(rowOf("החתונה של דנה ויוסי")).getByText("בוטל")).toBeTruthy());
    expect(calls("admin_revoke_package")[0].args).toEqual({ p_subscription: "50000000-0000-4000-8000-000000000001", p_note: "ניתן בטעות" });
    expect(state.audit[0]).toMatchObject({ action: "package.revoke", note: "ניתן בטעות" });
  });

  it("a window says it is one: 'מציגים 50 מתוך 124', and 'הצגת עוד 50' sends the server's cursor", async () => {
    for (let i = 0; i < 120; i++) {
      state.purchases.push({ id: `5b000000-0000-4000-8000-${String(i).padStart(12, "0")}`, user_id: "c0000000-0000-4000-8000-000000000002", email: `bulk${i}@example.com`,
        event_id: null, event_name: null, plan: "pro", status: "expired", display_status: "expired", is_manually_managed: false, payment_past_due: false,
        created_at: "2026-01-01T00:00:00Z", expires_at: "2026-02-01T00:00:00Z" });
    }
    open(AdminPurchasesScreen);
    expect((await screen.findByTestId("list-count")).textContent).toBe("מציגים 50 מתוך 124");
    fireEvent.click(screen.getByRole("button", { name: "הצגת עוד 50" }));
    await waitFor(() => expect(screen.getByTestId("list-count").textContent).toBe("מציגים 100 מתוך 124"));
    expect(calls("admin_list_purchases").at(-1).args.p_cursor?.id).toBeTruthy();
  });

  it("a chip filters on the server", async () => {
    open(AdminPurchasesScreen);
    await screen.findByText("החתונה של דנה ויוסי");
    fireEvent.click(screen.getByRole("button", { name: "ניתנו ידנית" }));
    await waitFor(() => expect(calls("admin_list_purchases").at(-1).args.p_filter).toBe("manual"));
    await waitFor(() => expect(screen.queryByText("כנס לקוחות 2027")).toBeNull());
  });
});

describe("חריגות לאירועים", () => {
  it("lists the AI bonus in words, with links to the event and its owner", async () => {
    open(AdminOverridesScreen, "/admin/overrides");
    const r = (await screen.findByText("תוספת של 10 זיהויים")).closest("tr");
    expect(within(r).getByRole("link", { name: "החתונה של דנה ויוסי" }).getAttribute("href")).toMatch(/^\/admin\/events\//);
    expect(within(r).getByText("ביקשה בוואטסאפ")).toBeTruthy();
  });

  it("'החזרה לברירת המחדל' writes bonus 0 through admin_set_ai_bonus, the list empties, undo brings it back", async () => {
    open(AdminOverridesScreen, "/admin/overrides");
    const r = (await screen.findByText("תוספת של 10 זיהויים")).closest("tr");
    fireEvent.click(within(r).getByRole("button", { name: "החזרה לברירת המחדל" }));
    expect(within(r).getByTestId("confirm-after").textContent).toBe("ברירת המחדל");
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    expect(await screen.findByText("אין חריגות — כל האירועים על ברירת המחדל.")).toBeTruthy();
    expect(calls("admin_set_ai_bonus")[0].args).toMatchObject({ p_extra: 0 });
    fireEvent.click(screen.getByRole("button", { name: "ביטול", exact: true }));
    expect(await screen.findByText("תוספת של 10 זיהויים")).toBeTruthy();
  });

  it("a switch override resets through admin_set_event_flag with null", async () => {
    state = makeAdminState({ catalog: true });
    state.flags["e0000000-0000-4000-8000-000000000003:test_switch"] = { value: true, note: null, set_at: "2026-12-13T08:00:00Z" };
    open(AdminOverridesScreen, "/admin/overrides");
    const r = (await screen.findByText("מתג בדיקה")).closest("tr");
    expect(within(r).getByText("פתוח")).toBeTruthy();
    fireEvent.click(within(r).getByRole("button", { name: "החזרה לברירת המחדל" }));
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(calls("admin_set_event_flag")[0]?.args).toMatchObject({ p_key: "test_switch", p_value: null }));
    await waitFor(() => expect(screen.queryByText("מתג בדיקה")).toBeNull());
  });
});
