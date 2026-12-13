// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, act } from "../../test/dom.js";

/* The admin's own "שכחתם את הסיסמה?" (176, review 13.12).
 *
 * The link used to land on /admin/login, where the recovery session simply
 * signed the admin in and went to the dashboard: no new-password field, no
 * updateUser — a magic-link login with the password still unknown. These tests
 * hold the missing step: a recovery link (either shape) shows two
 * new-password fields and sets the password; a browser that is merely signed
 * in gets no form; and a link that reaches /admin/login is forwarded here. */

const auth = {
  initialize: vi.fn(),
  verifyOtp: vi.fn(),
  updateUser: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signInWithPassword: vi.fn(),
  resetPasswordForEmail: vi.fn(),
};
vi.mock("../../lib/supabase.js", () => ({ supabase: { auth }, isSupabaseConfigured: true }));

const { default: AdminResetPasswordScreen } = await import("./AdminResetPasswordScreen.jsx");
const { default: AdminLoginScreen } = await import("./AdminLoginScreen.jsx");
const { captureAuthUrl } = await import("../../lib/authRedirect.js");

const SESSION = { access_token: "t", user: { id: "u1" } };
let recoveryListener = null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/** Open `url` as the address the page was loaded with, then route inside the panel. */
function openAt(url) {
  history.replaceState({}, "", url);
  captureAuthUrl(window.location);
  const u = new URL(url, "http://localhost");
  return render(
    <MemoryRouter initialEntries={[u.pathname]}>
      <Routes>
        <Route path="/admin/login" element={<AdminLoginScreen />} />
        <Route path="/admin/reset-password" element={<AdminResetPasswordScreen />} />
        <Route path="/admin/dashboard" element={<h1>סקירה</h1>} />
      </Routes>
    </MemoryRouter>);
}
const fill = async (pw = "new-secret-1") => {
  fireEvent.change(screen.getByLabelText("סיסמה חדשה"), { target: { value: pw } });
  fireEvent.change(screen.getByLabelText("הסיסמה שוב"), { target: { value: pw } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "שמירת הסיסמה" })); });
};

beforeEach(() => {
  Object.values(auth).forEach((f) => f.mockReset());
  recoveryListener = null;
  auth.onAuthStateChange.mockImplementation((cb) => { recoveryListener = cb; return { data: { subscription: { unsubscribe() {} } } }; });
  auth.getSession.mockResolvedValue({ data: { session: null } });
  auth.initialize.mockResolvedValue({ error: null });
  auth.verifyOtp.mockResolvedValue({ error: null });
  auth.updateUser.mockResolvedValue({ error: null });
  localStorage.clear();
});

describe("the admin's reset link", () => {
  it("token_hash link: two new-password fields, nothing spent on arrival; submit verifies, THEN sets the password", async () => {
    openAt("/admin/reset-password?token_hash=abc&type=recovery");
    await flush();
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    const fields = document.querySelectorAll('input[autocomplete="new-password"]');
    expect(fields.length).toBe(2);
    expect([...fields].every((f) => f.getAttribute("dir") === "ltr")).toBe(true);
    await fill();
    expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: "abc", type: "recovery" });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "new-secret-1" });
    expect(auth.verifyOtp.mock.invocationCallOrder[0]).toBeLessThan(auth.updateUser.mock.invocationCallOrder[0]);
    expect(screen.getByRole("status").textContent).toMatch(/הסיסמה עודכנה/);
  });

  it("Supabase's own #access_token link: the recovery session gets the form and the password is set", async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION } });
    openAt("/admin/reset-password#access_token=x&refresh_token=y&type=recovery");
    await flush();
    expect(auth.initialize).toHaveBeenCalled();
    await fill();
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "new-secret-1" });
  });

  it("PASSWORD_RECOVERY from the client opens the form too", async () => {
    openAt("/admin/reset-password");
    await flush();
    expect(screen.queryByLabelText("סיסמה חדשה")).toBeNull();
    await act(async () => { recoveryListener("PASSWORD_RECOVERY", SESSION); });
    expect(screen.getByLabelText("סיסמה חדשה")).toBeInTheDocument();
  });

  it("a browser that is merely SIGNED IN gets no form — no password change without the email", async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION } });
    openAt("/admin/reset-password");
    await flush();
    expect(document.querySelectorAll('input[type="password"]').length).toBe(0);
    expect(screen.getByText(/הקישור הזה כבר לא פעיל/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "חזרה לכניסה" }).getAttribute("href")).toBe("/admin/login");
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("a spent link (#error_code=otp_expired) says so plainly", async () => {
    openAt("/admin/reset-password#error=access_denied&error_code=otp_expired");
    await flush();
    expect(screen.getByText(/הקישור הזה כבר לא פעיל/)).toBeInTheDocument();
  });

  it("mismatched passwords never reach the server", async () => {
    openAt("/admin/reset-password?token_hash=abc&type=recovery");
    fireEvent.change(screen.getByLabelText("סיסמה חדשה"), { target: { value: "new-secret-1" } });
    fireEvent.change(screen.getByLabelText("הסיסמה שוב"), { target: { value: "new-secret-2" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "שמירת הסיסמה" })); });
    expect(screen.getByRole("alert").textContent).toBe("הסיסמאות אינן תואמות.");
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("a recovery link that lands on /admin/login goes to the new-password step, NOT to the dashboard", async () => {
    // What the review's probe did: /admin/login#access_token=…&type=recovery
    // landed on "סקירה" with 0 password inputs.
    auth.getSession.mockResolvedValue({ data: { session: SESSION } });
    openAt("/admin/login#access_token=x&refresh_token=y&type=recovery");
    await flush(); await flush();
    expect(screen.queryByRole("heading", { name: "סקירה" })).toBeNull();
    expect(screen.getByRole("heading", { name: "בחירת סיסמה חדשה" })).toBeInTheDocument();
    expect(document.querySelectorAll('input[autocomplete="new-password"]').length).toBe(2);
  });

  it("an expired link that landed on /admin/login: 'חזרה לכניסה' reaches the login form, no loop back", async () => {
    openAt("/admin/login#error=access_denied&error_code=otp_expired");
    await flush();
    expect(screen.getByText(/הקישור הזה כבר לא פעיל/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("link", { name: "חזרה לכניסה" })); });
    await flush();
    expect(screen.getByRole("heading", { name: "כניסה למנהלי המערכת בלבד" })).toBeInTheDocument();
    expect(screen.getByLabelText("סיסמה")).toBeInTheDocument();
  });

  it("a plain signed-in visit to /admin/login still goes to the panel", async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION } });
    openAt("/admin/login");
    await flush();
    expect(screen.getByRole("heading", { name: "סקירה" })).toBeInTheDocument();
  });
});
