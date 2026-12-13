// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen } from "../test/dom.js";

/* No server address in the build → "המערכת לא זמינה כרגע"; the variable
 * names appear only in dev (spec §4.17). */
vi.mock("../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: false }));
const { default: AdminGuard } = await import("./AdminGuard.jsx");
const { resolveAdminAccess } = await import("./lib/adminAccess.js");

describe("AdminGuard — missing config", () => {
  it("resolves to 'config' with no client", async () => {
    expect(await resolveAdminAccess(null)).toEqual({ state: "config" });
  });
  it("says the system is unavailable; dev adds the variable names", async () => {
    render(<MemoryRouter initialEntries={["/admin/dashboard"]}><Routes><Route path="/admin" element={<AdminGuard />}><Route path="dashboard" element={<p>inside</p>} /></Route></Routes></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "המערכת לא זמינה כרגע" })).toBeTruthy();
    expect(screen.queryByText("inside")).toBeNull();
    // vitest runs with import.meta.env.DEV true
    expect(screen.getByText(/VITE_SUPABASE_URL/)).toBeTruthy();
  });
});
