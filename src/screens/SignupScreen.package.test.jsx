// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";

/* 192 MP-12 — "בחירת חבילה · ₪299" on /pricing opened a signup page that
 * never mentioned the package: the choice and the count were dropped on the
 * way, and the host signed up with no trace of what they picked. */
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false, signUp: vi.fn(), signIn: vi.fn() }) }));
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
const { default: SignupScreen } = await import("./SignupScreen.jsx");
const { default: CheckoutScreen } = await import("./CheckoutScreen.jsx");
const { default: PackageCards } = await import("../components/marketing/PackageCards.jsx");

describe("the chosen package reaches the signup page (192 MP-12)", () => {
  it("names it, its count and price, and says what happens now", () => {
    render(<MemoryRouter initialEntries={["/pricing"]}><Routes>
      <Route path="/pricing" element={<PackageCards count={300} />} />
      <Route path="/checkout" element={<CheckoutScreen user={null} />} />
      <Route path="/signup" element={<SignupScreen />} />
    </Routes></MemoryRouter>);
    const cta = screen.getAllByRole("link", { name: /בחירת חבילה/ })[0];
    const price = cta.textContent.split("·")[1].trim();
    fireEvent.click(cta);
    // Since 1.1 (41) the purchase page stands in between, and carries it on.
    fireEvent.click(screen.getByRole("link", { name: "פתיחת חשבון חינם" }));
    const note = screen.getByRole("note");
    expect(note.textContent).toMatch(/בחרתם ״.+״ — עד 300 רשומות/);
    expect(note.textContent).toContain(price);
    expect(note.textContent).toMatch(/עוד לא פתוחה/);
  });

  it("a plain signup says nothing about a package", () => {
    render(<MemoryRouter initialEntries={["/signup"]}><Routes><Route path="/signup" element={<SignupScreen />} /></Routes></MemoryRouter>);
    expect(screen.queryByRole("note")).toBeNull();
  });
});
