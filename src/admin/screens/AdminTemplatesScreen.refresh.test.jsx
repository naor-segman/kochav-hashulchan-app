// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

/* RG10b. The templates list reloads after every save. A reload that failed
 * used to blank the list and leave only the error banner — every template,
 * and every "ערוך" / "השבת" button, gone until a retry worked. */
const TEMPLATES = [
  { id: "t1", name: "חתונה קלאסית", type: "חתונה", icon: null, description: null, sort_order: 0, is_active: true, created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-03T00:00:00Z" },
  { id: "t2", name: "בר מצווה בגן", type: "בר מצווה", icon: null, description: null, sort_order: 1, is_active: true, created_at: "2026-09-02T00:00:00Z", updated_at: "2026-09-04T00:00:00Z" },
];
let selects = 0;
let FAIL_FROM = Infinity;   // the read number from which reads fail
const saves = [];
// Through admin_list_templates / admin_save_template (spec night2 §2.7).
vi.mock("../../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: async (name, args) => {
      if (name === "admin_list_templates") {
        selects++;
        return selects >= FAIL_FROM
          ? { data: null, error: { message: "Failed to fetch" }, status: 0 }
          : { data: TEMPLATES, error: null, status: 200 };
      }
      if (name === "admin_save_template") {
        saves.push(args);
        return { data: { conflict: false, template: { ...TEMPLATES.find((t) => t.id === args.p.id), ...args.p }, audit_id: 1 }, error: null, status: 200 };
      }
      return { data: null, error: { code: "PGRST202" }, status: 404 };
    },
    from: () => { throw new Error("no direct table access from the admin templates screen"); },
    auth: { getUser: async () => ({ data: { user: { email: "admin@x.test" } } }), signOut: async () => ({}) },
  },
}));
vi.mock("../../utils/templateHelpers.js", () => ({ invalidateTemplateCache: () => {} }));
const { default: AdminTemplatesScreen } = await import("./AdminTemplatesScreen.jsx");

beforeEach(() => { selects = 0; FAIL_FROM = Infinity; saves.length = 0; });

describe("admin templates — a failed refresh keeps the list", () => {
  it("after a save whose reload fails, the rows and their actions stay", async () => {
    render(<MemoryRouter><AdminTemplatesScreen /></MemoryRouter>);
    expect(await screen.findByText("חתונה קלאסית")).toBeTruthy();
    FAIL_FROM = 2;   // the first read worked; every later one fails
    fireEvent.click(screen.getAllByText("ערוך")[0]);
    fireEvent.click(screen.getByText("שמור שינויים"));
    expect(await screen.findByText(/אין חיבור לשרת/)).toBeTruthy();
    // the save went through admin_save_template with the row's updated_at (the conflict check)
    expect(saves[0]).toMatchObject({ p: { id: "t1", name: "חתונה קלאסית" }, p_expected_updated_at: "2026-09-03T00:00:00Z" });
    expect(saves[0].p).not.toHaveProperty("updated_at");
    await waitFor(() => expect(selects).toBeGreaterThanOrEqual(2));
    expect(screen.getByText("חתונה קלאסית")).toBeTruthy();
    expect(screen.getByText("בר מצווה בגן")).toBeTruthy();
    expect(screen.getAllByText("ערוך")).toHaveLength(2);
    expect(screen.getByText(/מוצגות התבניות מהטעינה הקודמת/)).toBeTruthy();
  });

  it("a FIRST load that fails still shows no rows and no 'previous' note", async () => {
    FAIL_FROM = 1;
    render(<MemoryRouter><AdminTemplatesScreen /></MemoryRouter>);
    expect(await screen.findByText(/אין חיבור לשרת/)).toBeTruthy();
    expect(screen.queryByText("חתונה קלאסית")).toBeNull();
    expect(screen.queryByText(/מהטעינה הקודמת/)).toBeNull();
    expect(screen.queryByText("אין תבניות עדיין")).toBeNull();
  });
});
