// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState } from "../../../qa/fixtures/adminRpc.js";
import { formatDateTime } from "../lib/adminFormat.js";

/* שגיאות and משוב (176, spec §4.10 / §4.11). The properties of the deleted
 * workQueue tests (WORKPLAN 58, סב19, סב39) are kept here:
 *   - "חדשות" is every unread item on the SERVER, however old — not the
 *     newest 200 — and the count is the server's;
 *   - a failed load is an error, never "הכל נקרא";
 *   - a date/time sits in an LTR run (it painted reversed in the RTL line). */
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
const { default: AdminErrorsScreen } = await import("./AdminErrorsScreen.jsx");
const { default: AdminFeedbackScreen } = await import("./AdminFeedbackScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");
const open = (El, path) => render(<MemoryRouter initialEntries={[path]}><UndoProvider><El /></UndoProvider></MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const calls = (n) => log.filter((l) => l.name === n);

describe("שגיאות — grouped", () => {
  it("the three production Chrome 79 reports are ONE group with its count, users, browser and dates", async () => {
    open(AdminErrorsScreen, "/admin/errors");
    const groups = await screen.findAllByTestId("error-group");
    expect(groups).toHaveLength(1);
    const g = groups[0];
    expect(within(g).getByText("Object.hasOwn is not a function")).toBeTruthy();
    expect(g.textContent).toMatch(/3 פעמים · בלי משתמש מחובר · Chrome 79 · Windows/);
    expect(within(g).getByText("3 חדשות")).toBeTruthy();
    const when = within(g).getByText(formatDateTime("2026-09-03T21:46:57Z"));
    expect(when.closest("[dir]").getAttribute("dir")).toBe("ltr");
    expect(g.querySelector("pre").getAttribute("dir")).toBe("ltr");
    expect(calls("admin_error_groups")[0].args.p_seen).toBe(false);
  });

  it("'סמנו את כל הקבוצה כנקראה' marks the fingerprint, the queue empties, undo brings it back", async () => {
    open(AdminErrorsScreen, "/admin/errors");
    const g = (await screen.findAllByTestId("error-group"))[0];
    fireEvent.click(within(g).getByRole("button", { name: "סמנו את כל הקבוצה כנקראה" }));
    expect(await screen.findByText("אין שגיאות חדשות — הכל נקרא.")).toBeTruthy();
    expect(calls("admin_mark_errors")[0].args).toEqual({ p_fingerprint: "9b1d0a3f6c2e4b8a9d7f1e2c3b4a5d6e", p_seen: true });
    fireEvent.click(screen.getByRole("button", { name: "ביטול", exact: true }));
    expect(await screen.findByTestId("error-group")).toBeTruthy();
  });

  it("'הכל' asks the server for every group (p_seen null)", async () => {
    open(AdminErrorsScreen, "/admin/errors?show=all");
    await screen.findAllByTestId("error-group");
    expect(calls("admin_error_groups")[0].args.p_seen).toBeNull();
  });

  it("a failed load is an error with a retry — never 'הכל נקרא'", async () => {
    forced.admin_error_groups = { status: 500, body: { code: "XX000", message: "db down", details: null, hint: null } };
    const { container } = open(AdminErrorsScreen, "/admin/errors");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(container.textContent).not.toContain("הכל נקרא");
  });
});

describe("משוב מלקוחות", () => {
  it("'חדשות' is the server's unseen list with the server's count; contact and date LTR; a reply link", async () => {
    open(AdminFeedbackScreen, "/admin/feedback");
    const items = await screen.findAllByTestId("feedback-item");
    expect(items).toHaveLength(1);
    expect(calls("admin_list_feedback")[0].args.p_seen).toBe(false);
    expect(screen.getByTestId("list-count").textContent).toBe("מציגים 1 מתוך 1");
    const it0 = items[0];
    expect(it0.textContent).toMatch(/רעיון/);
    for (const b of within(it0).getAllByText("dana.cohen@example.com", { selector: "bdi" })) expect(b.getAttribute("dir")).toBe("ltr");
    const reply = within(it0).getByRole("link", { name: "השיבו במייל" });
    expect(reply.getAttribute("href")).toMatch(/^mailto:dana\.cohen%40example\.com\?subject=Unica%20Plan/);
  });

  it("mark handled → gone from 'חדשות'; undo reopens it", async () => {
    open(AdminFeedbackScreen, "/admin/feedback");
    const it0 = (await screen.findAllByTestId("feedback-item"))[0];
    fireEvent.click(within(it0).getByRole("button", { name: "סימון כטופלה" }));
    expect(await screen.findByText("אין פניות חדשות — הכל טופל.")).toBeTruthy();
    expect(calls("admin_mark_feedback")[0].args).toEqual({ p_ids: ["f0000000-0000-4000-8000-000000000001"], p_seen: true });
    fireEvent.click(screen.getByRole("button", { name: "ביטול", exact: true }));
    expect(await screen.findByTestId("feedback-item")).toBeTruthy();
  });

  it("'טופלו' shows handled ones with 'פתיחה מחדש'; no contact email → no reply link", async () => {
    open(AdminFeedbackScreen, "/admin/feedback?show=done");
    const it0 = (await screen.findAllByTestId("feedback-item"))[0];
    expect(calls("admin_list_feedback")[0].args.p_seen).toBe(true);
    expect(within(it0).getByRole("button", { name: "פתיחה מחדש" })).toBeTruthy();
    expect(within(it0).queryByRole("link", { name: "השיבו במייל" })).toBeNull();
  });

  it("'סמנו את N המוצגות כטופלו' sends exactly the unread ids on screen", async () => {
    state.feedbackSeen["f0000000-0000-4000-8000-000000000002"] = false;
    open(AdminFeedbackScreen, "/admin/feedback");
    fireEvent.click(await screen.findByRole("button", { name: "סמנו את 2 המוצגות כטופלו" }));
    await waitFor(() => expect(calls("admin_mark_feedback")).toHaveLength(1));
    expect(calls("admin_mark_feedback")[0].args.p_ids.slice().sort()).toEqual(["f0000000-0000-4000-8000-000000000001", "f0000000-0000-4000-8000-000000000002"]);
  });

  it("a failed load is an error — never 'הכל טופל'", async () => {
    forced.admin_list_feedback = { status: 500, body: { code: "XX000", message: "db down", details: null, hint: null } };
    const { container } = open(AdminFeedbackScreen, "/admin/feedback");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(container.textContent).not.toContain("הכל טופל");
  });
});
