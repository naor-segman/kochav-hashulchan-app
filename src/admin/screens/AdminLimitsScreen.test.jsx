// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* מגבלות שימוש (176, spec §4.8) on the stateful fixtures. */
let state;
const log = [];
const forced = {};   // name → {status, body}: the next call answers this instead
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
const { default: AdminLimitsScreen } = await import("./AdminLimitsScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");

const open = () => render(<MemoryRouter><UndoProvider><AdminLimitsScreen /></UndoProvider></MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const row = (key) => screen.getByTestId(`cap-${key}`);
const calls = (n) => log.filter((l) => l.name === n);
async function edit(key, value) {
  const r = await screen.findByTestId(`cap-${key}`);
  fireEvent.click(within(r).getByRole("button", { name: "שינוי" }));
  fireEvent.change(within(r).getByLabelText(/ערך חדש/), { target: { value: String(value) } });
  fireEvent.click(within(r).getByRole("button", { name: "המשך" }));
  return r;
}

describe("מגבלות שימוש — what the owner sees", () => {
  it("five caps, each with its value, the live usage beside it, and its bounds", async () => {
    open();
    await screen.findByTestId("cap-ai_daily_global_cap");
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(5);
    expect(screen.getByTestId("cap-ai_daily_global_cap-value").textContent).toBe("300");
    expect(screen.getByTestId("cap-ai_daily_global_cap-usage").textContent).toBe("41");
    expect(screen.getByTestId("cap-max_event_payload_bytes-value").textContent).toBe("8 MB");
    expect(screen.getByTestId("cap-max_event_payload_bytes-usage").textContent).toBe("1.5 MB");
    expect(screen.getByTestId("cap-max_event_payload_bytes-value").querySelector("bdi").getAttribute("dir")).toBe("ltr");
    expect(row("max_user_payload_bytes").textContent).toMatch(/10 עד 2,000 MB/);
  });
});

describe("מגבלות שימוש — raising is tier 1", () => {
  it("before → after → אישור writes with the read updated_at; the value is read back; undo restores", async () => {
    open();
    const r = await edit("ai_daily_global_cap", 400);
    expect(within(r).getByTestId("confirm-before").textContent).toBe("300");
    expect(within(r).getByTestId("confirm-after").textContent).toBe("400");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(screen.getByTestId("cap-ai_daily_global_cap-value").textContent).toBe("400"));
    expect(calls("admin_set_caps")[0].args).toEqual({ p_values: { ai_daily_global_cap: 400 }, p_expected_updated_at: "2026-12-10T08:00:00.123456+00:00" });
    expect(state.caps.ai_daily_global_cap).toBe(400);
    fireEvent.click(screen.getByRole("button", { name: "ביטול", exact: true }));
    await screen.findByText("הפעולה בוטלה");
    expect(state.caps.ai_daily_global_cap).toBe(300);
    await waitFor(() => expect(screen.getByTestId("cap-ai_daily_global_cap-value").textContent).toBe("300"));
  });

  it("MB caps are typed in MB and stored in bytes", async () => {
    open();
    const r = await edit("max_event_payload_bytes", 12);
    expect(within(r).getByTestId("confirm-after").textContent).toBe("12 MB");
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(state.caps.max_event_payload_bytes).toBe(12_000_000));
  });

  it("lowering but still above what is in use stays tier 1 (no dialog)", async () => {
    open();
    const r = await edit("ai_daily_global_cap", 100);
    expect(within(r).getByTestId("confirm-after").textContent).toBe("100");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls("admin_caps").some((c) => c.args?.p_probe)).toBe(false);
  });
});

describe("מגבלות שימוש — lowering below what is in use is tier 2", () => {
  it("probes the impact, says how many, and needs 'מאשר' typed before it writes", async () => {
    open();
    await edit("ai_per_event_cap", 20);
    const dlg = await screen.findByRole("alertdialog");
    expect(calls("admin_caps").find((c) => c.args?.p_probe)?.args).toEqual({ p_probe: { ai_per_event_cap: 20 } });
    expect(dlg.textContent).toMatch(/אירוע אחד כבר מעל הערך החדש/);
    expect(dlg.textContent).toMatch(/עכשיו: 30 · אחרי: 20/);
    const go = within(dlg).getByRole("button", { name: "הורדת המגבלה" });
    expect(go.disabled).toBe(true);
    fireEvent.click(go);
    expect(calls("admin_set_caps")).toHaveLength(0);
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "מאשר" } });
    fireEvent.click(go);
    await waitFor(() => expect(state.caps.ai_per_event_cap).toBe(20));
    await waitFor(() => expect(screen.getByTestId("cap-ai_per_event_cap-value").textContent).toBe("20"));
  });

  it("cancelling the dialog writes nothing", async () => {
    open();
    await edit("max_events_per_user", 1);
    const dlg = await screen.findByRole("alertdialog");
    fireEvent.click(within(dlg).getAllByRole("button", { name: /ביטול|סגירה/ })[0]);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(calls("admin_set_caps")).toHaveLength(0);
    expect(state.caps.max_events_per_user).toBe(500);
  });
});

describe("מגבלות שימוש — refusals", () => {
  it("out of bounds: the server's own sentence, before any call", async () => {
    open();
    const r = await edit("ai_daily_global_cap", 6000);
    expect(within(r).getByRole("alert").textContent).toBe("זיהויי AI ביום: בין 1 ל־5000");
    expect(calls("admin_set_caps")).toHaveLength(0);
  });

  it("a stale tab: the conflict message, and the screen reloads to the value someone else set", async () => {
    open();
    const r = await edit("ai_daily_global_cap", 400);
    state.caps.ai_daily_global_cap = 350; state.capsUpdatedAt = "2026-12-13T01:00:00Z";   // another tab
    const before = calls("admin_caps").length;
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    expect((await within(r).findByRole("alert")).textContent).toBe("הערכים השתנו בלשונית אחרת — טענו מחדש.");
    await waitFor(() => expect(calls("admin_caps").length).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByTestId("cap-ai_daily_global_cap-value").textContent).toBe("350"));
    expect(state.caps.ai_daily_global_cap).toBe(350);
  });

  it("the server refusing a value (22023) shows its message as is", async () => {
    open();
    const r = await edit("ai_daily_global_cap", 400);
    forced.admin_set_caps = { status: 400, body: { code: "22023", message: "זיהויי AI ביום: בין 1 ל־5000", details: null, hint: null } };
    fireEvent.click(within(r).getByRole("button", { name: "אישור" }));
    expect((await within(r).findByRole("alert")).textContent).toBe("זיהויי AI ביום: בין 1 ל־5000");
    expect(state.caps.ai_daily_global_cap).toBe(300);
  });
});
