// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* 192 MP-10 — signing in before the address is confirmed. The page said
 * "חפשו את הקישור שנשלח אליכם" and offered no way to get that link again: the
 * only "שלחו שוב" lived on the signup's "check your email" screen, which is
 * gone once left. */
const signIn = vi.fn();
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false, signIn }) }));
const resend = vi.fn();
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: { auth: { resend: (...a) => resend(...a) } } }));
const { default: LoginScreen } = await import("./LoginScreen.jsx");

const apiErr = (code, status, message) => Object.assign(new Error(message), { name: "AuthApiError", code, status });

async function signInAs(addr) {
  render(<MemoryRouter><LoginScreen /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("אימייל"), { target: { value: addr } });
  fireEvent.change(screen.getByLabelText("סיסמה"), { target: { value: "secret1" } });
  await act(async () => { fireEvent.submit(screen.getByLabelText("אימייל").closest("form")); });
}

beforeEach(() => { signIn.mockReset(); resend.mockReset(); resend.mockResolvedValue({ error: null }); });

describe("login with an unconfirmed address (192 MP-10)", () => {
  it("offers to send the confirmation link again, and sends it to that address", async () => {
    signIn.mockRejectedValue(apiErr("email_not_confirmed", 400, "Email not confirmed"));
    await signInAs(" noa@example.com ");
    const btn = screen.getByRole("button", { name: "שלחו שוב את קישור האישור" });
    await act(async () => { fireEvent.click(btn); });
    expect(resend).toHaveBeenCalledWith({ type: "signup", email: "noa@example.com" });
    expect(screen.getByRole("status")).toHaveTextContent("שלחנו שוב קישור אישור");
  });

  it("a resend the server refuses says so in Hebrew", async () => {
    signIn.mockRejectedValue(apiErr("email_not_confirmed", 400, "Email not confirmed"));
    resend.mockResolvedValue({ error: apiErr("over_email_send_rate_limit", 429, "email rate limit exceeded") });
    await signInAs("noa@example.com");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "שלחו שוב את קישור האישור" })); });
    expect(document.body.textContent).toMatch(/נשלחו יותר מדי הודעות/);
  });

  it("a wrong password is not offered a confirmation link", async () => {
    signIn.mockRejectedValue(apiErr("invalid_credentials", 400, "Invalid login credentials"));
    await signInAs("noa@example.com");
    expect(screen.queryByRole("button", { name: "שלחו שוב את קישור האישור" })).toBeNull();
  });

  it("an address handed over from the signup page is already filled in (MP-02)", () => {
    render(<MemoryRouter initialEntries={[{ pathname: "/login", state: { email: "exists@x.co", forgot: true } }]}><LoginScreen /></MemoryRouter>);
    expect(screen.getByLabelText("אימייל")).toHaveValue("exists@x.co");
    expect(screen.getByLabelText("אימייל לאיפוס סיסמה")).toHaveValue("exists@x.co");
  });
});
