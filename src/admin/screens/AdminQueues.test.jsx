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

describe("תקלות ופניות (195.7b; was משוב מלקוחות)", () => {
  const R = "f0000000-0000-4000-8000-000000000003";   // the signed-in report
  const F1 = "f0000000-0000-4000-8000-000000000001";

  it("'פתוחות' is every report not done, from the server; the counts; event, device and mail line", async () => {
    open(AdminFeedbackScreen, "/admin/feedback");
    const items = await screen.findAllByTestId("feedback-item");
    expect(items).toHaveLength(2);
    expect(calls("admin_list_reports")[0].args.p_status).toBe("active");
    expect(screen.getByTestId("report-summary").textContent).toMatch(/^לא טופלו: 2 · בטיפול: 0 · טופלו: 1/);
    const r = items.find((x) => x.textContent.includes("השולחנות נעלמו"));
    expect(within(r).getByRole("link", { name: "החתונה של דנה ויוסי" }).getAttribute("href")).toBe("/admin/events/e0000000-0000-4000-8000-000000000001");
    expect(r.textContent).toContain("iPhone · Safari · 390×844");
    expect(within(r).getByTestId("report-mail").textContent).toMatch(/מפתח Resend/);
    expect(within(r).getByTestId("report-status").textContent).toBe("לא טופלה");
    for (const b of within(r).getAllByText("dana.cohen@example.com", { selector: "bdi" })) expect(b.getAttribute("dir")).toBe("ltr");
    expect(within(r).getByRole("link", { name: "השיבו במייל" }).getAttribute("href")).toMatch(/^mailto:dana\.cohen@example\.com\?subject=Unica%20Plan/);
    expect(screen.getByRole("link", { name: "איך מטפלים בפנייה" }).getAttribute("href")).toBe("/admin/guide#support");
    expect(within(r).queryByTestId("report-event-bin")).toBeNull();
  });

  // 195 review #11: event_exists was true for an event in the bin — the
  // report now says where the event is.
  it("a report about an event now in the bin says 'בסל המחזור'", async () => {
    state.bin["c0000000-0000-4000-8000-000000000001"] = [{ id: "e0000000-0000-4000-8000-000000000001", name: "החתונה של דנה ויוסי", deleted_at: "2026-12-20T10:00:00Z", purge_at: "2027-01-19T10:00:00Z", restorable: true }];
    open(AdminFeedbackScreen, "/admin/feedback");
    const items = await screen.findAllByTestId("feedback-item");
    const r = items.find((x) => x.textContent.includes("השולחנות נעלמו"));
    expect(within(r).getByTestId("report-event-bin").textContent).toBe("בסל המחזור");
  });

  it("three statuses: בטיפול keeps it among the open ones, טופלה takes it out", async () => {
    open(AdminFeedbackScreen, "/admin/feedback");
    let r = (await screen.findAllByTestId("feedback-item")).find((x) => x.textContent.includes("השולחנות נעלמו"));
    fireEvent.click(within(r).getByRole("button", { name: "בטיפול" }));
    await waitFor(() => expect(calls("admin_set_report_status")).toHaveLength(1));
    expect(calls("admin_set_report_status")[0].args).toEqual({ p_ids: [R], p_status: "in_progress", p_note: null });
    await waitFor(() => expect(screen.getByTestId("report-summary").textContent).toMatch(/בטיפול: 1/));
    r = screen.getAllByTestId("feedback-item").find((x) => x.textContent.includes("השולחנות נעלמו"));
    expect(within(r).getByRole("button", { name: "בטיפול" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(r).getByRole("button", { name: "טופלה" }));
    await waitFor(() => expect(screen.getAllByTestId("feedback-item")).toHaveLength(1));
    expect(state.feedbackStatus[R]).toBe("done");
    expect(state.feedbackSeen[R]).toBe(true);
  });

  it("'טופלו' shows the handled ones; a report with no address has no reply link", async () => {
    open(AdminFeedbackScreen, "/admin/feedback?show=done");
    const it0 = (await screen.findAllByTestId("feedback-item"))[0];
    expect(calls("admin_list_reports")[0].args.p_status).toBe("done");
    expect(within(it0).getByRole("button", { name: "טופלה" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(it0).queryByRole("link", { name: "השיבו במייל" })).toBeNull();
  });

  it("'סמנו את N המוצגות כטופלו' sends exactly the open ids on screen", async () => {
    open(AdminFeedbackScreen, "/admin/feedback");
    fireEvent.click(await screen.findByRole("button", { name: "סמנו את 2 המוצגות כטופלו" }));
    await waitFor(() => expect(calls("admin_set_report_status")).toHaveLength(1));
    expect(calls("admin_set_report_status")[0].args.p_ids.slice().sort()).toEqual([F1, R]);
    expect(calls("admin_set_report_status")[0].args.p_status).toBe("done");
  });

  it("a failed load is an error — never 'הכל טופל'", async () => {
    forced.admin_list_reports = { status: 500, body: { code: "XX000", message: "db down", details: null, hint: null } };
    const { container } = open(AdminFeedbackScreen, "/admin/feedback");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(container.textContent).not.toContain("הכל טופל");
  });
});
