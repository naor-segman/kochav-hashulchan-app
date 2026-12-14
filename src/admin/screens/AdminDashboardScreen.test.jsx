// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, within, waitFor } from "../../test/dom.js";
import { OverviewContext, AdminSessionContext } from "../lib/adminSession.js";
import { FIXTURES, makeAdminState, answerRpc } from "../../../qa/fixtures/adminRpc.js";
import { AdminRpcError } from "../lib/adminRpc.js";

/* סקירה (176, spec §4.1) on the admin_overview fixture — the same shape the
 * real function returns (qa/adminRpcSql.mjs compares the keys). */
const from = vi.fn();
// admin_health answers like a server WITHOUT the migration unless a test sets `healthState`.
let healthState = null;
vi.mock("../../lib/supabase.js", () => ({ supabase: { from: (...a) => from(...a), rpc: async (name, args) => {
  const a = answerRpc(name, args, healthState ?? makeAdminState(), { notMigrated: !healthState });
  return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
} } }));
const { default: AdminDashboardScreen } = await import("./AdminDashboardScreen.jsx");

const ov = (patch = {}) => {
  const d = FIXTURES.admin_overview({}, makeAdminState());
  return { ...d, ...patch, queue: { ...d.queue, ...(patch.queue ?? {}) }, purchases: { ...d.purchases, ...(patch.purchases ?? {}) } };
};
const open = (q) => render(<OverviewContext.Provider value={q}><MemoryRouter><AdminDashboardScreen /></MemoryRouter></OverviewContext.Provider>);
const ready = (data) => ({ loading: false, data, error: null, updatedAt: new Date(), refreshing: false, reload: vi.fn() });

describe("סקירה", () => {
  it("the queue lists only what is real, each linking to its screen", () => {
    open(ready(ov()));
    const queue = screen.getByRole("heading", { name: /^מחכה לכם/ }).closest("section");
    // fixture: 1 unseen error group, 1 unseen feedback, 1 AI-capped event; AI 41 of 300 is NOT near the cap
    expect(within(queue).getByRole("heading").textContent).toBe("מחכה לכם (3)");
    const links = within(queue).getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/admin/errors", "/admin/feedback", "/admin/events?flag=ai_capped"]);
  });

  it("a quiet system says 'הכל בסדר' and the block stays", () => {
    open(ready(ov({ queue: { errors_unseen_groups: 0, feedback_unseen: 0, ai_capped_events_7d: 0, near_cap_accounts: 0 } })));
    expect(screen.getByText("הכל בסדר — אין משהו שמחכה לכם.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "מחכה לכם (0)" })).toBeTruthy();
  });

  it("four tiles with the server's numbers — purchases are the server's live count, not re-derived", () => {
    open(ready(ov({ users: { total: 1240, week: 3, month: 9 }, purchases: { month: 7 } })));
    const tile = (label) => screen.getByText(label).closest("a");
    expect(within(tile("לקוחות")).getByText("1,240")).toBeTruthy();
    expect(within(tile("לקוחות")).getByText("3 חדשים השבוע")).toBeTruthy();
    expect(within(tile("רכישות החודש")).getByText("7")).toBeTruthy();
    expect(within(tile("רכישות החודש")).getByText("התשלומים עוד לא מחוברים")).toBeTruthy();
    expect(tile("אירועים בחודש הקרוב").getAttribute("href")).toBe("/admin/events?when=30d");
    expect(from).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/₪/);
  });

  it("upcoming events say how far away; recent signups link to the customer", () => {
    open(ready(ov()));
    const up = screen.getByRole("heading", { name: "אירועים קרובים" }).closest("section");
    expect(within(up).getAllByRole("link")[1].textContent).toMatch(/בעוד 12 ימים/);
    const recent = screen.getByRole("heading", { name: "נרשמו לאחרונה" }).closest("section");
    expect(within(recent).getByText("dana.cohen@example.com").closest("a").getAttribute("href")).toMatch(/^\/admin\/customers\/c0000000-/);
    expect(within(recent).getByText("romi@example.com").closest("a").textContent).toMatch(/אין אירועים$/);
    expect(recent.textContent).not.toMatch(/ 0 אירועים/);
  });

  it("the footer: AI in words with spaces, storage, the photo purge", () => {
    open(ready(ov()));
    expect(screen.getByText("זיהויי AI היום: 41 מתוך 300")).toBeTruthy();
    const storage = [...document.querySelectorAll("li")].find((li) => li.textContent.startsWith("קבצים שהועלו"));
    expect(storage.textContent).toBe("קבצים שהועלו: 214 קבצים · 187.7 MB");
    // "187.7 MB" after Hebrew paints as "MB 187.7" unless isolated (measured at 1440, 176).
    expect(storage.querySelector("bdi[dir=ltr]").textContent).toBe("187.7 MB");
    expect(screen.getByText(/הניקוי הלילי של תמונות: רץ לאחרונה/)).toBeTruthy();
    for (const li of document.querySelectorAll("li")) expect(li.textContent).not.toMatch(/\d\/\d/);
  });

  it("not migrated → the calm box, and the legend still explains the tags", () => {
    open({ loading: false, data: undefined, error: new AdminRpcError("notMigrated"), reload: vi.fn() });
    expect(screen.getByText(/יעבוד אחרי עדכון השרת/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("אפשר לשנות מכאן")).toBeTruthy();
  });

  it("a failed poll keeps the last numbers and says so", () => {
    open({ ...ready(ov()), error: new AdminRpcError("network") });
    expect(screen.getByText(/הרענון האחרון לא הצליח/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^מחכה לכם/ })).toBeTruthy();
  });
});

describe("סקירה — health, MFA and the footer (spec night2 §2.4)", () => {
  const session = (mfaEnrolled) => ({ userId: "a", email: "owner@example.com", role: "admin", migrated: true, signOut: vi.fn(), aal: "aal1", mfaEnrolled, refresh: vi.fn() });
  const openWith = (q, me) => render(
    <AdminSessionContext.Provider value={me}><OverviewContext.Provider value={q}><MemoryRouter><AdminDashboardScreen /></MemoryRouter></OverviewContext.Provider></AdminSessionContext.Provider>);
  const queueLinks = () => within(screen.getByRole("heading", { name: /^מחכה לכם/ }).closest("section")).getAllByRole("link").map((a) => a.getAttribute("href"));
  const quietOv = () => ov({ queue: { errors_unseen_groups: 0, feedback_unseen: 0, ai_capped_events_7d: 0, near_cap_accounts: 0 } });

  it("a failed purge puts a red row first, and the footer says 'נכשל' — never 'הצליח'", async () => {
    healthState = makeAdminState({ health: "failed" });
    healthState.orphans = { folders: 0, objects: 0, bytes: 0 };
    openWith(ready(quietOv()), session(true));
    await waitFor(() => expect(queueLinks()).toEqual(["/admin/health"]));
    const row = within(screen.getByRole("heading", { name: /^מחכה לכם/ }).closest("section")).getByRole("link");
    expect(row.dataset.severity).toBe("red");
    expect(row.textContent).toMatch("הניקוי הלילי של התמונות נכשל");
    const foot = screen.getByTestId("purge-footer");
    expect(foot.textContent).toMatch(/נכשל ב־/);
    expect(foot.textContent).not.toMatch(/הצליח/);
    healthState = null;
  });

  it("MFA off is a red row to settings#mfa; orphans and an active notice are rows too", async () => {
    healthState = makeAdminState({ notice: { active: true, message: "x", version: 1 } });
    openWith(ready(quietOv()), session(false));
    await waitFor(() => expect(queueLinks()).toEqual(["/admin/settings#mfa", "/admin/health", "/admin/notice"]));
    healthState = null;
  });

  it("ok health: the footer gives the verdict from the heartbeat", async () => {
    healthState = makeAdminState({ health: "ok" });
    openWith(ready(quietOv()), session(true));
    await waitFor(() => expect(screen.getByTestId("purge-footer").textContent).toMatch(/רץ הלילה ב־.* והצליח — נמחקו 12 קבצים/));
    healthState = null;
  });

  it("without admin_health (not migrated) and a cron 'failed': the run time only, no status word", async () => {
    openWith(ready(ov({ photo_purge: { last_run_at: "2026-12-13T01:00:00Z", last_status: "failed" } })), session(null));
    const foot = screen.getByTestId("purge-footer");
    expect(foot.textContent).toMatch(/רץ לאחרונה/);
    expect(foot.textContent).not.toMatch(/הצליח|נכשל/);
    expect(queueLinks()).not.toContain("/admin/settings#mfa");
    // and with a cron 'succeeded' it does not claim success either
    const again = openWith(ready(ov({ photo_purge: { last_run_at: "2026-12-13T01:00:00Z", last_status: "succeeded" } })), session(null));
    expect(within(again.container).getByTestId("purge-footer").textContent).not.toMatch(/הצליח/);
  });
});
