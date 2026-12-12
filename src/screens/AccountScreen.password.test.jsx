// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useSyncExternalStore } from "react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* /account — signing out on purpose (192 ACC-07) and changing the password
 * (192 ACC-08, ACC-09). */

// A signed-in user the test can take away, the way the real session ends:
// SIGNED_OUT clears `user` before signOut() has returned.
let user = { id: "u1", email: "host@example.com" };
const subs = new Set();
const setUser = (u) => { user = u; subs.forEach(f => f()); };
// The session ends — and the screen re-renders signed out — before
// signOut() returns: the logout call's SIGNED_OUT comes first.
const signOut = vi.fn(async () => {
  setUser(null);
  await new Promise(r => setTimeout(r, 20));
});
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => {
    const u = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => user);
    return { user: u, loading: false, signOut };
  },
  AuthProvider: ({ children }) => children,
}));
vi.mock("../hooks/useSubscription.js", () => ({
  useSubscription: () => ({
    subscription: null, planKey: "free", statusKey: null,
    isPaymentFailed: false, isCancelling: false, refresh: () => {},
    refreshUntilPlanChanges: () => {},
  }),
}));
const signInWithPassword = vi.fn();
const updateUser = vi.fn();
vi.mock("../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: { auth: { signInWithPassword: (...a) => signInWithPassword(...a), updateUser: (...a) => updateUser(...a) } },
}));

const AccountScreen = (await import("./AccountScreen.jsx")).default;

// Every page the host is shown, in order — a sign-in page that flashes past
// still sent them there with "from: /account".
const visited = [];
function Where() {
  const l = useLocation();
  visited.push(`${l.pathname}|${l.state?.from || ""}`);
  return <p data-testid="where">{l.pathname}|{l.state?.from || ""}</p>;
}
const renderScreen = () =>
  render(
    <MemoryRouter initialEntries={["/account"]}>
      <Routes>
        <Route path="/account" element={<AccountScreen events={[{ id: "a", name: "א" }, { id: "b", name: "ב" }]} eventCount={2} showToast={() => {}} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );

const apiErr = (code, status, message) => Object.assign(new Error(message), { name: "AuthApiError", code, status });

beforeEach(() => {
  setUser({ id: "u1", email: "host@example.com" });
  signOut.mockClear();
  signInWithPassword.mockReset();
  updateUser.mockReset();
  localStorage.clear();
  visited.length = 0;
});

describe("signing out on purpose (192 ACC-07)", () => {
  it("goes home — not to the sign-in page as if the host had been stopped there", async () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "התנתקות" }));
    await act(async () => { await new Promise(r => setTimeout(r, 60)); });
    expect(screen.getByTestId("where").textContent).toBe("/|");
    expect(visited.filter(v => v.startsWith("/login")), "sent to the sign-in page on the way out").toEqual([]);
  });
});

async function changePassword({ current = "right-pw", next = "newpass1", confirm = next } = {}) {
  renderScreen();
  fireEvent.change(screen.getByLabelText("סיסמה נוכחית"), { target: { value: current } });
  fireEvent.change(screen.getByLabelText("סיסמה חדשה"), { target: { value: next } });
  fireEvent.change(screen.getByLabelText("אימות סיסמה חדשה"), { target: { value: confirm } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "שנו סיסמה" })); });
}

describe("changing the password (192 ACC-08)", () => {
  it("offline at the re-check is a connection problem, not 'your password is wrong'", async () => {
    signInWithPassword.mockResolvedValue({ error: Object.assign(new Error("{}"), { name: "AuthRetryableFetchError", status: 0 }) });
    await changePassword();
    expect(screen.getByRole("alert").textContent).toMatch(/חיבור/);
    expect(screen.getByRole("alert").textContent).not.toMatch(/שגויה/);
  });

  it("rate-limited is 'too many attempts', not 'your password is wrong'", async () => {
    signInWithPassword.mockResolvedValue({ error: apiErr("over_request_rate_limit", 429, "Request rate limit reached") });
    await changePassword();
    expect(screen.getByRole("alert").textContent).toMatch(/יותר מדי/);
  });

  it("a real wrong password still says so, on that field", async () => {
    signInWithPassword.mockResolvedValue({ error: apiErr("invalid_credentials", 400, "Invalid login credentials") });
    await changePassword({ current: "nope" });
    expect(screen.getByRole("alert")).toHaveTextContent("הסיסמה הנוכחית שגויה.");
    expect(screen.getByLabelText("סיסמה נוכחית")).toHaveAttribute("aria-invalid", "true");
  });

  it("a reauthentication demand is not called a weak password", async () => {
    signInWithPassword.mockResolvedValue({ error: null });
    updateUser.mockResolvedValue({ error: Object.assign(new Error("Password update requires reauthentication"), { status: 400 }) });
    await changePassword();
    expect(screen.getByRole("alert").textContent).not.toMatch(/חלשה/);
  });
});

describe("the password fields are labelled and their errors announced (192 ACC-09)", () => {
  it("each field has a name a screen reader reads, and the eye is reachable by keyboard", () => {
    renderScreen();
    for (const n of ["סיסמה נוכחית", "סיסמה חדשה", "אימות סיסמה חדשה"]) {
      expect(screen.getByLabelText(n).tagName).toBe("INPUT");
    }
    expect(screen.getByRole("button", { name: "הציגו סיסמה" })).not.toHaveAttribute("tabindex", "-1");
  });

  it("a mismatch is an alert, tied to the field it is about", async () => {
    await changePassword({ next: "newpass1", confirm: "newpass2" });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("הסיסמאות אינן תואמות.");
    const field = screen.getByLabelText("אימות סיסמה חדשה");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAttribute("aria-describedby", alert.id);
  });
});

describe("the package section (192 ACC-14)", () => {
  it("counts the account's events without an account-wide limit", () => {
    renderScreen();
    expect(document.body.textContent).not.toMatch(/אירועים בשימוש/);
    expect(document.body.textContent).not.toMatch(/2\s*\/\s*1/);
    expect(document.body.textContent).toMatch(/אירועים בחשבון\s*2/);
  });
});
