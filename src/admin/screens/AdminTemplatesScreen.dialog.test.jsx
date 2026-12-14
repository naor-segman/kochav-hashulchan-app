// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

/* AX8. The template form was a modal in name only: no role, no aria-modal,
 * Escape did nothing, focus stayed on the button behind the overlay and Tab
 * walked out into the table. */
// Through admin_list_templates (spec night2 §2.7) — no direct table access.
const ROWS = [
  { id: "t1", name: "חתונה קלאסית", type: "חתונה", sort_order: 0, is_active: true, created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z" },
];
vi.mock("../../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: async (name) => (name === "admin_list_templates" ? { data: ROWS, error: null, status: 200 } : { data: null, error: { code: "PGRST202" }, status: 404 }),
    from: () => { throw new Error("no direct table access from the admin templates screen"); },
    auth: { getUser: async () => ({ data: { user: { email: "admin@x.test" } } }), signOut: async () => ({}) },
  },
}));
vi.mock("../../utils/templateHelpers.js", () => ({ invalidateTemplateCache: () => {} }));
const { default: AdminTemplatesScreen } = await import("./AdminTemplatesScreen.jsx");

async function openForm() {
  render(<MemoryRouter><AdminTemplatesScreen /></MemoryRouter>);
  await screen.findByText("חתונה קלאסית");
  const opener = screen.getByRole("button", { name: /תבנית חדשה/ });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe("admin templates — the form is a real modal dialog", () => {
  it("is a named, modal dialog", async () => {
    await openForm();
    const dlg = screen.getByRole("dialog", { name: "תבנית חדשה" });
    expect(dlg.getAttribute("aria-modal")).toBe("true");
  });

  it("moves focus into the form, to the name field", async () => {
    await openForm();
    await waitFor(() => expect(document.activeElement?.id).toBe("tpl-name"));
  });

  it("keeps Tab inside the dialog", async () => {
    await openForm();
    const dlg = screen.getByRole("dialog");
    const save = screen.getByRole("button", { name: "צור תבנית" });
    save.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(dlg.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(save);
    const first = dlg.querySelector("button");
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(save);
  });

  it("Escape closes it and focus goes back to the opener", async () => {
    const opener = await openForm();
    await waitFor(() => expect(document.activeElement?.id).toBe("tpl-name"));
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});

describe("admin templates — the form stops where the server stops (review 14.12)", () => {
  it("name 80 and description 300 characters, the bounds admin_save_template enforces", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(`${process.cwd()}/supabase/migrations/20261214200100_admin_ops_2.sql`, "utf8");
    expect(sql).toMatch(/char_length\(v_name\) > 80/);
    expect(sql).toMatch(/char_length\(v_desc\) > 300/);
    await openForm();
    const dlg = screen.getByRole("dialog", { name: "תבנית חדשה" });
    expect(dlg.querySelector("#tpl-name").getAttribute("maxlength")).toBe("80");
    expect(dlg.querySelector("#tpl-desc").getAttribute("maxlength")).toBe("300");
  });
});
