// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test/dom.js";

/* תבניות פתיחה (176, spec §4.15): restyled into the panel's frame — its own
 * top bar is gone (the layout has one), the header says honestly what the
 * customer app takes from a template, and the stylesheet is on V1 tokens. */
function builder() {
  const b = { select: () => b, order: () => b, then: (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej) };
  return b;
}
vi.mock("../../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: { from: () => builder() } }));
vi.mock("../../utils/templateHelpers.js", () => ({ invalidateTemplateCache: () => {} }));
const { default: AdminTemplatesScreen } = await import("./AdminTemplatesScreen.jsx");

describe("תבניות פתיחה — in the panel's frame", () => {
  it("one h1, the honest explainer line, no top bar of its own", async () => {
    const { container } = render(<MemoryRouter><AdminTemplatesScreen /></MemoryRouter>);
    expect((await screen.findAllByRole("heading", { level: 1 })).map((h) => h.textContent)).toEqual(["תבניות פתיחה"]);
    expect(container.textContent).toContain("אירועים מוכנים שלקוח יכול להתחיל מהם. היום האתר משתמש רק בסוג האירוע מהתבנית.");
    expect(screen.queryByRole("button", { name: "יציאה" })).toBeNull();
    expect(container.querySelector("header a[aria-label='חזרה ללוח הבקרה']")).toBeNull();
  });
  it("the stylesheet uses V1 tokens only, square corners", () => {
    const css = readFileSync("src/admin/screens/AdminTemplatesScreen.module.css", "utf8");
    expect(css).not.toMatch(/--adm-/);
    expect(css).not.toMatch(/border-radius:\s*var\(--radius/);
  });
});
