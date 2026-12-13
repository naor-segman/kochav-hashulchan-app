// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "../../test/dom.js";
import { OverviewContext } from "../lib/adminSession.js";
import { FIXTURES, makeAdminState } from "../../../qa/fixtures/adminRpc.js";
import { AdminRpcError } from "../lib/adminRpc.js";

/* סקירה (176, spec §4.1) on the admin_overview fixture — the same shape the
 * real function returns (qa/adminRpcSql.mjs compares the keys). */
const from = vi.fn();
vi.mock("../../lib/supabase.js", () => ({ supabase: { from: (...a) => from(...a) } }));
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
