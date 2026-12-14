// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor, within } from "../../test/dom.js";
import { answerRpc, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* תבניות פתיחה through the audited RPCs (176, spec night2 §2.7, D11): no
   direct table access is left; every write sends the updated_at it read. */
let state;
const log = [];
vi.mock("../../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: async (name, args) => {
      log.push({ name, args });
      const a = answerRpc(name, args, state);
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
    from: (t) => { log.push({ name: `from:${t}` }); throw new Error("direct table access"); },
  },
}));
vi.mock("../../utils/templateHelpers.js", () => ({ invalidateTemplateCache: () => {} }));
const { default: AdminTemplatesScreen } = await import("./AdminTemplatesScreen.jsx");

const open = () => render(<MemoryRouter><AdminTemplatesScreen /></MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const row = (name) => screen.getByText(name).closest("tr");

describe("תבניות פתיחה — RPCs only", () => {
  it("lists through admin_list_templates", async () => {
    open();
    expect(await screen.findByText("חתונה קלאסית")).toBeTruthy();
    expect(log.map((l) => l.name)).toEqual(["admin_list_templates"]);
  });

  it("deactivate → activate: each through admin_save_template with the CURRENT updated_at (no false conflict), audited", async () => {
    open();
    await screen.findByText("חתונה קלאסית");
    const first = state.templates[0].updated_at;
    fireEvent.click(within(row("חתונה קלאסית")).getByRole("button", { name: "השבת" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "השבת" }));
    await waitFor(() => expect(within(row("חתונה קלאסית")).getByRole("button", { name: "הפעל" })).toBeTruthy());
    const saves = log.filter((l) => l.name === "admin_save_template");
    expect(saves[0].args).toEqual({ p: { id: state.templates[0].id, is_active: false }, p_expected_updated_at: first });
    fireEvent.click(within(row("חתונה קלאסית")).getByRole("button", { name: "הפעל" }));
    await waitFor(() => expect(within(row("חתונה קלאסית")).getByRole("button", { name: "השבת" })).toBeTruthy());
    expect(log.filter((l) => l.name === "admin_save_template")[1].args.p_expected_updated_at).not.toBe(first);
    expect(screen.queryByText(/נכשלה/)).toBeNull();
    expect(state.audit.filter((a) => a.action === "template.save")).toHaveLength(2);
    expect(log.some((l) => l.name.startsWith("from:"))).toBe(false);
  });

  it("another tab changed it: the conflict sentence, the row left as it was", async () => {
    open();
    await screen.findByText("חתונה קלאסית");
    state.templates[0] = { ...state.templates[0], updated_at: "2026-12-14T00:00:00.000Z" };
    fireEvent.click(within(row("חתונה קלאסית")).getByRole("button", { name: "השבת" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "השבת" }));
    expect(await screen.findByText(/השתנתה בלשונית אחרת/)).toBeTruthy();
    expect(state.templates[0].is_active).toBe(true);
  });

  it("a new template is sent without an id and with no expected updated_at; a bound refusal is the server's Hebrew", async () => {
    open();
    await screen.findByText("חתונה קלאסית");
    fireEvent.click(screen.getByRole("button", { name: /תבנית חדשה/ }));
    fireEvent.change(screen.getByLabelText(/שם התבנית/), { target: { value: "א".repeat(81) } });
    fireEvent.click(screen.getByRole("button", { name: "צור תבנית" }));
    expect(await screen.findByText("שם התבנית: בין 1 ל־80 תווים")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/שם התבנית/), { target: { value: "ברית" } });
    fireEvent.click(screen.getByRole("button", { name: "צור תבנית" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const last = log.filter((l) => l.name === "admin_save_template").at(-1).args;
    expect(last.p).not.toHaveProperty("id");
    expect(last.p_expected_updated_at).toBeNull();
    expect(await screen.findByText("ברית")).toBeTruthy();
  });
});
