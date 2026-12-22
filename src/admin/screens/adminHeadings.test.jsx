// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen } from "../../test/dom.js";
import { OverviewContext } from "../lib/adminSession.js";

/* AX9. Seven admin screens had no <h1> at all — the title was a styled span
 * in the top bar, so a screen-reader user jumping by heading landed on a
 * section h2 with nothing naming the page. Every screen names itself with
 * exactly one h1, through AdminPageHeader (176). The last legacy screen with
 * its own top bar (the activity log) was deleted in track 4; the test below
 * keeps a per-screen top bar from coming back. */
function builder() {
  const b = {
    select: () => b, order: () => b, limit: () => b, range: () => b, in: () => b, eq: () => b,
    single: () => Promise.resolve({ data: null, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (res, rej) => Promise.resolve({ data: [], count: 0, error: null }).then(res, rej),
  };
  return b;
}
const rpcAnswer = (name) => {
  if (name.startsWith("admin_list_") || name === "admin_error_groups") return { rows: [], next_cursor: null, total: 0, total_capped: false };
  return null;
};
vi.mock("../../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: {
    from: () => builder(),
    rpc: async (name) => ({ data: rpcAnswer(name), error: null, status: 200 }),
    auth: { getUser: async () => ({ data: { user: { email: "admin@x.test" } } }), signOut: async () => ({}) },
  },
}));

const NEW = {
  Dashboard: "סקירה",
  Customers: "לקוחות",
  Events:    "אירועים",
  Purchases: "רכישות",
  Plans:     "חבילות ומחירים",
  Limits:    "מגבלות שימוש",
  Overrides: "חריגות לאירועים",
  Errors:    "שגיאות",
  Feedback:  "תקלות ופניות",
  Ai:        "שימוש ב־AI",
  Audit:     "יומן פעולות",
  Admins:    "מנהלים",
  Templates: "תבניות פתיחה",
  Settings:  "הגדרות",
  Guide:     "מדריך",
};
const OVERVIEW = { loading: false, data: { users: { total: 1, week: 0 }, events: { total: 0, week_new: 0, next30: 0, this_week: 0 }, purchases: { month: 0, past_due: 0 }, queue: {}, upcoming: [], recent_users: [] }, error: null, updatedAt: new Date(), reload: () => {} };

describe("admin screens — each names itself with one h1", () => {
  for (const [name, title] of Object.entries(NEW)) {
    it(name, async () => {
      const { default: Screen } = await import(`./Admin${name}Screen.jsx`);
      render(
        <OverviewContext.Provider value={OVERVIEW}>
          <MemoryRouter><Screen /></MemoryRouter>
        </OverviewContext.Provider>);
      const h1s = await screen.findAllByRole("heading", { level: 1 });
      expect(h1s.map(h => h.textContent)).toEqual([title]);
    });
  }
  it("no screen draws its own top bar or h1 — the frame and AdminPageHeader do (track 4)", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = `${process.cwd()}/src/admin/screens/`;   // jsdom: import.meta.url is not a file URL here
    const screens = readdirSync(dir).filter((f) => /^Admin\w+Screen\.jsx$/.test(f) && !["AdminLoginScreen.jsx", "AdminResetPasswordScreen.jsx"].includes(f)); // the two doors, before the frame
    expect(screens.length).toBeGreaterThanOrEqual(16);
    const own = screens.filter((f) => { const src = readFileSync(dir + f, "utf8"); return /<h1\b|<header\b|topbar|topBar/.test(src) || !src.includes("AdminPageHeader"); });
    expect(own).toEqual([]);
  });
  it("the customer screen names itself after the customer", async () => {
    const { default: Screen } = await import("./AdminCustomerScreen.jsx");
    render(<MemoryRouter initialEntries={["/admin/customers/u1"]}><Routes><Route path="/admin/customers/:userId" element={<Screen />} /></Routes></MemoryRouter>);
    const h1s = await screen.findAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
  });
});
