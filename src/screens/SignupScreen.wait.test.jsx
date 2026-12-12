// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor, act } from "../test/dom.js";

/* 192 MP-02 and ACC-03 — the "check your email" screen.
 *
 * MP-02: with email confirmation on, Supabase answers a signup for an address
 * that already has an account exactly like a new one, and sends nothing. The
 * page said "בדקו את האימייל שלכם" for an email that never came.
 *
 * ACC-03: the host signed up on the computer and confirmed on the phone. The
 * computer went on saying "check your email" forever; the phone opened an
 * empty account and invited them to build the event again.
 *
 * The screen now tries to sign in with what was typed: right away (a new
 * address answers "not confirmed"; a registered one "wrong password"), and
 * again while it waits, so a confirmation made anywhere brings this tab in. */
const signUp = vi.fn(async () => ({ needsConfirmation: true }));
const signIn = vi.fn();
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false, signUp, signIn }) }));
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: { auth: { resend: vi.fn() } } }));
vi.mock("../lib/analytics.js", async (orig) => ({ ...(await orig()), track: () => {} }));
const { default: SignupScreen, CONFIRM_POLL_MS, CONFIRM_POLL_FOR_MS, CONFIRM_POLL_SLOW_MS } = await import("./SignupScreen.jsx");

const notConfirmed = Object.assign(new Error("Email not confirmed"), { code: "email_not_confirmed", status: 400 });
const wrongPassword = Object.assign(new Error("Invalid login credentials"), { code: "invalid_credentials", status: 400 });

async function signUpAs(addr = "noa@example.com") {
  render(<MemoryRouter><SignupScreen /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("אימייל"), { target: { value: addr } });
  fireEvent.change(screen.getByLabelText("סיסמה"), { target: { value: "secret1" } });
  fireEvent.change(screen.getByLabelText("אימות סיסמה"), { target: { value: "secret1" } });
  fireEvent.click(screen.getByRole("checkbox"));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "הרשמה" })); });
}

beforeEach(() => {
  signUp.mockClear();
  signIn.mockReset();
  sessionStorage.clear();
});

describe("an address that already has an account (MP-02)", () => {
  it("says so, sends them to sign in — not to an inbox that will stay empty", async () => {
    signIn.mockRejectedValue(wrongPassword);
    await signUpAs("exists@x.co");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("כבר יש חשבון עם הכתובת הזו"));
    expect(document.body.textContent).not.toMatch(/בדקו את האימייל שלכם/);
    expect(signIn).toHaveBeenCalledWith("exists@x.co", "secret1");
    expect(screen.getByRole("link", { name: "כניסה לחשבון" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "שכחתם סיסמה?" })).toHaveAttribute("href", "/login");
  });

  it("a new address is not mistaken for one: 'not confirmed' keeps the wait", async () => {
    signIn.mockRejectedValue(notConfirmed);
    await signUpAs();
    await waitFor(() => expect(signIn).toHaveBeenCalled());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("בדקו את האימייל שלכם");
  });
});

describe("confirmed on another device (ACC-03)", () => {
  it("keeps asking while it waits, and on screen says it will sign in by itself", async () => {
    vi.useFakeTimers();
    try {
      signIn.mockRejectedValue(notConfirmed);
      await signUpAs();
      expect(document.body.textContent).toMatch(/המסך הזה ייכנס לחשבון לבד/);
      const first = signIn.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(CONFIRM_POLL_MS * 2 + 10); });
      expect(signIn.mock.calls.length, "the screen stopped asking after the first try").toBeGreaterThanOrEqual(first + 2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not give up after a quarter of an hour: it slows down, and coming back to the tab checks at once (192 r3)", async () => {
    vi.useFakeTimers();
    try {
      signIn.mockRejectedValue(notConfirmed);
      await signUpAs();
      await act(async () => { await vi.advanceTimersByTimeAsync(CONFIRM_POLL_FOR_MS + CONFIRM_POLL_MS * 2); });
      const at15 = signIn.mock.calls.length;
      // Confirmed on the phone 20 minutes in: the tab keeps asking, slower.
      await act(async () => { await vi.advanceTimersByTimeAsync(CONFIRM_POLL_SLOW_MS * 3 + 10); });
      const later = signIn.mock.calls.length;
      expect(later, "the screen stopped asking after 15 minutes").toBeGreaterThanOrEqual(at15 + 2);
      expect(later, "it should slow down, not keep the 20 s pace").toBeLessThanOrEqual(at15 + 4);
      // Back to the computer: focus checks right away, and that signs in.
      signIn.mockResolvedValue({});
      await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });
      expect(signIn.mock.calls.length).toBe(later + 1);
      // Signed in: no more asking.
      await act(async () => { await vi.advanceTimersByTimeAsync(CONFIRM_POLL_SLOW_MS * 3); });
      expect(signIn.mock.calls.length).toBe(later + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("'כבר אישרתי' asks now, and says plainly when it is not confirmed yet", async () => {
    signIn.mockRejectedValue(notConfirmed);
    await signUpAs();
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "כבר אישרתי — כניסה" })); });
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent("עוד לא אושר");
  });

  it("the account records that the event was built on the signup device", async () => {
    sessionStorage.setItem("kochav_carry_drafts", String(Date.now()));
    signIn.mockRejectedValue(notConfirmed);
    await signUpAs();
    const [, , meta] = signUp.mock.calls[0];
    expect(meta.draft_on_signup_device).toBe(true);
    // ...and this browser, so a second tab here is not called "another device".
    expect(JSON.parse(localStorage.getItem("kochav_signup_draft_here"))?.email).toMatch(/@/);
  });
});

describe("signing up on a phone (192 r3)", () => {
  const realMM = window.matchMedia;
  const asPhone = (yes) => {
    window.matchMedia = (q) => ({ matches: yes && /pointer: coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {} });
  };
  it("does not tell them they can confirm from the phone they are holding", async () => {
    asPhone(true);
    try {
      signIn.mockRejectedValue(notConfirmed);
      await signUpAs();
      await waitFor(() => expect(signIn).toHaveBeenCalled());
      expect(document.body.textContent).toMatch(/המסך הזה ייכנס לחשבון לבד/);
      expect(document.body.textContent).not.toMatch(/מהטלפון/);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "כבר אישרתי — כניסה" })); });
      await waitFor(() => expect(document.body.textContent).toMatch(/עוד לא אושר/));
      expect(document.body.textContent).not.toMatch(/מהטלפון/);
    } finally { window.matchMedia = realMM; }
  });
  it("on a computer it still offers the phone", async () => {
    asPhone(false);
    try {
      signIn.mockRejectedValue(notConfirmed);
      await signUpAs();
      await waitFor(() => expect(signIn).toHaveBeenCalled());
      expect(document.body.textContent).toMatch(/אפשר לאשר גם מהטלפון: המסך הזה ייכנס לחשבון לבד/);
    } finally { window.matchMedia = realMM; }
  });
});
