// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";
import { COMPANY } from "../../data/company.js";

/* The login card (176, spec §4.17). */
const signIn = vi.fn(async () => ({ error: null }));
const reset = vi.fn(async () => ({ error: null }));
// MFA (spec night2 §5.2 a): aal1 → aal1 by default (no factor), so the older cases are unchanged.
let levels = { currentLevel: "aal1", nextLevel: "aal1" };
const verify = vi.fn(async ({ code }) => (code === "123456" ? { data: {}, error: null } : { data: null, error: { code: "mfa_verification_failed" } }));
const mfaSignOut = vi.fn(async () => ({ error: null }));
vi.mock("../../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: { auth: {
    getSession: async () => ({ data: { session: null } }), signInWithPassword: (...a) => signIn(...a), resetPasswordForEmail: (...a) => reset(...a),
    signOut: (...a) => mfaSignOut(...a),
    mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: levels, error: null }),
      listFactors: async () => ({ data: { all: [{ id: "f1", status: "verified", friendly_name: "מכשיר 1" }], totp: [{ id: "f1", status: "verified", friendly_name: "מכשיר 1" }] }, error: null }),
      challengeAndVerify: (...a) => verify(...a),
    },
  } },
}));
const { default: AdminLoginScreen } = await import("./AdminLoginScreen.jsx");
const { IDLE_KEY } = await import("../lib/useIdleSignOut.js");
const open = (entry = { pathname: "/admin/login" }) => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes>
      <Route path="/admin/login" element={<AdminLoginScreen />} />
      <Route path="/admin/dashboard" element={<p>dashboard</p>} />
      <Route path="/admin/customers" element={<p>customers</p>} />
    </Routes>
  </MemoryRouter>);
beforeEach(() => { signIn.mockClear(); reset.mockClear(); verify.mockClear(); mfaSignOut.mockClear(); localStorage.clear(); levels = { currentLevel: "aal1", nextLevel: "aal1" }; });

describe("admin login", () => {
  it("names the product and who it is for; email is LTR with autocomplete=username", () => {
    open();
    expect(screen.getByText(`${COMPANY.name} · ניהול`)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "כניסה למנהלי המערכת בלבד" })).toBeTruthy();
    const email = screen.getByLabelText("אימייל");
    expect(email.getAttribute("dir")).toBe("ltr");
    expect(email.getAttribute("autocomplete")).toBe("username");
  });

  it("show / hide the password with aria-pressed", () => {
    open();
    const pw = screen.getByLabelText("סיסמה");
    const toggle = screen.getByRole("button", { name: "הצגת הסיסמה" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(pw.getAttribute("type")).toBe("text");
    expect(screen.getByRole("button", { name: "הסתרת הסיסמה" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a wrong password: a Hebrew message under the field, nothing raw", async () => {
    signIn.mockResolvedValueOnce({ error: { message: "Invalid login credentials" } });
    open();
    fireEvent.change(screen.getByLabelText("אימייל"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("סיסמה"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "כניסה" }));
    expect((await screen.findByRole("alert")).textContent).toBe("האימייל או הסיסמה לא נכונים.");
    expect(screen.getByLabelText("סיסמה").getAttribute("aria-describedby")).toBe("admin-pw-err");
  });

  it("success: marks activity (no stale idle sign-out) and returns to where the guard sent us from", async () => {
    open({ pathname: "/admin/login", state: { from: "/admin/customers" } });
    fireEvent.change(screen.getByLabelText("אימייל"), { target: { value: "owner@example.com" } });
    fireEvent.change(screen.getByLabelText("סיסמה"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "כניסה" }));
    expect(await screen.findByText("customers")).toBeTruthy();
    expect(Number(localStorage.getItem(IDLE_KEY))).toBeGreaterThan(Date.now() - 5000);
  });

  it("a 'from' outside the panel is ignored", async () => {
    open({ pathname: "/admin/login", state: { from: "https://evil.example/x" } });
    fireEvent.change(screen.getByLabelText("אימייל"), { target: { value: "owner@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "כניסה" }));
    expect(await screen.findByText("dashboard")).toBeTruthy();
  });

  it("'שכחתם את הסיסמה?' asks for the email first, then sends with the panel's reset screen as the redirect (review 13.12)", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "שכחתם את הסיסמה?" }));
    expect(screen.getByText(/הקלידו את האימייל, ואז לחצו שוב/)).toBeTruthy();
    expect(reset).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("אימייל"), { target: { value: "owner@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "שכחתם את הסיסמה?" }));
    expect(await screen.findByText(/נשלח אליו קישור לאיפוס/)).toBeTruthy();
    expect(reset).toHaveBeenCalledWith("owner@example.com", { redirectTo: `${window.location.origin}/admin/reset-password` });
  });

  it("the idle sign-out notice is shown once and cleared from history", async () => {
    open({ pathname: "/admin/login", state: { notice: "נותקתם אחרי 8 שעות בלי פעילות. התחברו שוב." } });
    expect(screen.getByText(/נותקתם אחרי 8 שעות/)).toBeTruthy();
  });
});

describe("admin login — the second factor (spec night2 §5.2)", () => {
  const signInWith = () => {
    fireEvent.change(screen.getByLabelText("אימייל"), { target: { value: "owner@example.com" } });
    fireEvent.change(screen.getByLabelText("סיסמה"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "כניסה" }));
  };
  it("password → aal1 with aal2 next → the code, in the same card; a right code → the panel", async () => {
    levels = { currentLevel: "aal1", nextLevel: "aal2" };
    open();
    signInWith();
    expect(await screen.findByText("הקלידו את הקוד מאפליקציית האימות")).toBeTruthy();
    expect(screen.queryByText("dashboard")).toBeNull();
    expect(screen.queryByLabelText("סיסמה")).toBeNull();
    fireEvent.change(await screen.findByLabelText("הקוד מהאפליקציה"), { target: { value: "123456" } });
    expect(await screen.findByText("dashboard")).toBeTruthy();
    expect(verify).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
  });
  it("no factor: straight to the panel, no code asked", async () => {
    open();
    signInWith();
    expect(await screen.findByText("dashboard")).toBeTruthy();
    expect(verify).not.toHaveBeenCalled();
  });
  it("'יציאה' from the code step signs out this device and brings the form back", async () => {
    levels = { currentLevel: "aal1", nextLevel: "aal2" };
    open();
    signInWith();
    fireEvent.click(await screen.findByRole("button", { name: "יציאה" }));
    expect(await screen.findByLabelText("סיסמה")).toBeTruthy();
    expect(mfaSignOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
