// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";

/* רשומות בחבילה on the event screen (195.8), on the fixtures that keep state
 * like the server: the owner sees usage against the package, changes it for
 * this event, and the change goes through admin_set_event_records and into
 * the event's log. */
let state;
let notMigrated = false;
const log = [];
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      log.push({ name, args });
      const a = answerRpc(name, args, state, { notMigrated: notMigrated && /records/.test(name) });
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
  },
}));
const { default: AdminEventDetailScreen } = await import("../screens/AdminEventDetailScreen.jsx");
const { UndoProvider } = await import("./UndoToast.jsx");
const { recordsSource } = await import("../lib/eventRecords.js");

const open = (id = IDS.E(1)) => render(
  <MemoryRouter initialEntries={[`/admin/events/${id}`]}>
    <UndoProvider><Routes><Route path="/admin/events/:eventId" element={<AdminEventDetailScreen />} /></Routes></UndoProvider>
  </MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; notMigrated = false; });
const calls = (n) => log.filter((l) => l.name === n);
const row = async () => screen.findByTestId("records");

describe("רשומות בחבילה — the admin's number for one event", () => {
  it("usage against what was bought, in words, never a bare 270/300", async () => {
    open();
    const r = await row();
    expect(within(r).getByTestId("records-usage").textContent).toBe("בשימוש: 270 מתוך 300 · כפי שנקנה");
    expect(r.textContent).toContain("כפי שנקנה");
    expect(r.textContent).not.toMatch(/\d\/\d/);
  });

  it("a free event: the free package's 100, for the notices only", async () => {
    open(IDS.E(2));
    const r = await row();
    expect(within(r).getByTestId("records-usage").textContent).toBe("בשימוש: 12 מתוך 100 · החבילה החינמית");
    expect(r.textContent).toContain("החבילה החינמית");
  });

  it("set 400 → before/after, confirm, the RPC with the event and the note, the log row, the new usage", async () => {
    open();
    const r = await row();
    fireEvent.change(within(r).getByLabelText("המספר החדש (סך הכול, לא תוספת)"), { target: { value: "400" } });
    fireEvent.click(within(r).getByRole("button", { name: "שינוי" }));
    expect(r.textContent).toContain("300 רשומות (כפי שנקנה)");
    expect(r.textContent).toContain("400 רשומות");
    fireEvent.change(within(r).getByLabelText("למה (לא חובה, נשמר ביומן)"), { target: { value: "דני ביקש" } });
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(calls("admin_set_event_records")).toHaveLength(1));
    expect(calls("admin_set_event_records")[0].args).toEqual({ p_event: IDS.E(1), p_records: 400, p_note: "דני ביקש" });
    await waitFor(() => expect(within(r).getByTestId("records-usage").textContent).toMatch(/^בשימוש: 270 מתוך 400 · נקבע ידנית \(נקנו 300\) · /));
    expect(within(r).getByRole("status").textContent).toBe("עכשיו 400 רשומות לאירוע הזה.");
    expect(state.audit[0]).toMatchObject({ action: "records.set", target_id: IDS.E(1), after: { records: 400 } });
    await waitFor(() => expect(screen.getByText("שינוי רשומות בחבילה לאירוע")).toBeTruthy());
  });

  it("back to the default clears the admin's number (p_records null)", async () => {
    state.records[IDS.E(1)] = { records: 400, note: null, set_at: new Date().toISOString() };
    open();
    const r = await row();
    fireEvent.click(within(r).getByRole("button", { name: "חזרה לברירת המחדל (בלי מספר ידני)" }));
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(calls("admin_set_event_records")[0]?.args).toEqual({ p_event: IDS.E(1), p_records: null, p_note: null }));
    await waitFor(() => expect(within(r).getByTestId("records-usage").textContent).toBe("בשימוש: 270 מתוך 300 · כפי שנקנה"));
  });

  it("out of range is refused in the browser, nothing sent", async () => {
    open();
    const r = await row();
    fireEvent.change(within(r).getByLabelText("המספר החדש (סך הכול, לא תוספת)"), { target: { value: "0" } });
    fireEvent.click(within(r).getByRole("button", { name: "שינוי" }));
    expect(within(r).getByRole("alert").textContent).toMatch(/בין 1 ל/);
    expect(calls("admin_set_event_records")).toHaveLength(0);
  });

  it("before the migration: a calm 'waiting' row, the rest of the screen works", async () => {
    notMigrated = true;
    open();
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(screen.getByText("הגדלת מספר הרשומות").closest("[aria-disabled]")).toBeTruthy());
    expect(screen.getByTestId("ai-bonus")).toBeTruthy();
  });

  it("recordsSource words", () => {
    expect(recordsSource({ plan: "pro", purchased: 300, override: 400 })).toBe("נקבע ידנית (נקנו 300)");
    expect(recordsSource({ plan: "free", purchased: null, override: 150 })).toBe("נקבע ידנית");
    expect(recordsSource({ plan: "pro", purchased: null, override: null })).toBe("לא נשמר כמה נקנו — בלי התראות ובלי חסימה");
  });
});
