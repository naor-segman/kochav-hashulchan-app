// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route, Link, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";
import { useAdminSession } from "./lib/adminSession.js";
import { COMPANY } from "../data/company.js";

/* AdminGuard (176, spec §4.17 / §6.3 / §10.5): every login state, the
 * admin_whoami → profiles.role fallback, and never a redirect to `/`. */
let session, whoami, profile, signOut, rpcCalls, fromCalls, verify;
const err = (code, message = "") => ({ data: null, error: { code, message }, status: code === "PGRST202" ? 404 : 403 });
vi.mock("../lib/supabase.js", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: (...a) => signOut(...a),
      mfa: {
        listFactors: async () => ({ data: { all: [{ id: "f1", status: "verified", friendly_name: "מכשיר 1" }], totp: [{ id: "f1", status: "verified", friendly_name: "מכשיר 1" }] }, error: null }),
        challengeAndVerify: (...a) => verify(...a),
      },
    },
    rpc: async (name) => { rpcCalls.push(name); return whoami(); },
    from: (table) => {
      fromCalls.push(table);
      const b = { select: () => b, eq: () => b, maybeSingle: async () => profile() };
      return b;
    },
  },
}));
const { default: AdminGuard } = await import("./AdminGuard.jsx");

let loc;
function Probe() { loc = useLocation(); return null; }
function Inside() { const s = useAdminSession(); return <><p>inside {s.email} migrated={String(s.migrated)}</p><Link to="/admin/customers">to customers</Link></>; }
const open = (entry = "/admin/dashboard") => render(
  <MemoryRouter initialEntries={[entry]}>
    <Probe />
    <Routes>
      <Route path="/admin/login" element={<p>login page</p>} />
      <Route path="/" element={<p>customer home</p>} />
      <Route path="/admin" element={<AdminGuard />}>
        <Route path="dashboard" element={<Inside />} />
        <Route path="customers" element={<Inside />} />
      </Route>
    </Routes>
  </MemoryRouter>);
const ME = { user: { id: "u1", email: "owner@example.com" } };

beforeEach(() => {
  session = ME;
  whoami = async () => ({ data: { role: "admin", email: "owner@example.com", aal: "aal1", mfa_enrolled: false }, error: null, status: 200 });
  profile = async () => ({ data: { role: "admin" }, error: null });
  signOut = vi.fn(async () => ({ error: null }));
  rpcCalls = []; fromCalls = [];
});

describe("AdminGuard — the states of §4.17", () => {
  it("'בודק הרשאות…' first, then the panel for an admin (admin_whoami, no table read)", async () => {
    open();
    expect(screen.getByRole("status").textContent).toContain("בודק הרשאות…");
    expect(await screen.findByText("inside owner@example.com migrated=true")).toBeTruthy();
    expect(rpcCalls).toEqual(["admin_whoami"]);
    expect(fromCalls).toEqual([]);
  });

  it("no session → the login screen, remembering where they were going", async () => {
    session = null;
    open("/admin/customers?f=week");
    expect(await screen.findByText("login page")).toBeTruthy();
    expect(loc.state).toEqual({ from: "/admin/customers?f=week" });
  });

  it("whoami not on the server yet → falls back to profiles.role, and says migrated=false", async () => {
    whoami = async () => err("PGRST202", "Could not find the function public.admin_whoami");
    open();
    expect(await screen.findByText("inside owner@example.com migrated=false")).toBeTruthy();
    expect(fromCalls).toEqual(["profiles"]);
  });

  it("not an admin → names the account, offers sign-out and the customer site, and NEVER goes to /", async () => {
    whoami = async () => err("42501", "admin only");
    open();
    expect(await screen.findByText(/אינו חשבון מנהל/)).toBeTruthy();
    expect(screen.getByText("owner@example.com")).toBeTruthy();
    expect(screen.getByRole("link", { name: `לאתר של ${COMPANY.name}` }).getAttribute("href")).toBe("https://plan.unica-events.co.il");
    expect(loc.pathname).toBe("/admin/dashboard");
    fireEvent.click(screen.getByRole("button", { name: "יציאה והתחברות עם חשבון אחר" }));
    expect(await screen.findByText("login page")).toBeTruthy();
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("fallback says 'user' (or no profile row) → not an admin, not an error", async () => {
    whoami = async () => err("PGRST202");
    profile = async () => ({ data: null, error: null });
    open();
    expect(await screen.findByText(/אינו חשבון מנהל/)).toBeTruthy();
  });

  it("mfa required → the code from the app (replaces the 'בקרוב' dead end); a right code lets them in", async () => {
    let n = 0;
    whoami = async () => (++n === 1 ? err("42501", "mfa required") : { data: { role: "admin", email: "owner@example.com", aal: "aal2", mfa_enrolled: true }, error: null, status: 200 });
    verify = vi.fn(async () => ({ data: { access_token: "x" }, error: null }));
    open();
    expect(await screen.findByText("הקלידו את הקוד מאפליקציית האימות")).toBeTruthy();
    expect(screen.queryByText(/בקרוב/)).toBeNull();
    fireEvent.change(await screen.findByLabelText("הקוד מהאפליקציה"), { target: { value: "123456" } });
    expect(await screen.findByText(/^inside/)).toBeTruthy();
    expect(verify).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
    expect(rpcCalls).toHaveLength(2);
  });

  it("mfa required → 'יציאה' signs out this device only", async () => {
    whoami = async () => err("42501", "mfa required");
    open();
    fireEvent.click(await screen.findByRole("button", { name: "יציאה" }));
    expect(await screen.findByText("login page")).toBeTruthy();
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("the session carries aal and mfa_enrolled from whoami", async () => {
    let seen;
    function Peek() { seen = useAdminSession(); return <p>peek</p>; }
    render(<MemoryRouter initialEntries={["/admin/dashboard"]}><Routes><Route path="/admin" element={<AdminGuard />}><Route path="dashboard" element={<Peek />} /></Route></Routes></MemoryRouter>);
    await screen.findByText("peek");
    expect(seen).toMatchObject({ aal: "aal1", mfaEnrolled: false });
    expect(typeof seen.refresh).toBe("function");
  });

  it("the check failed → 'נסו שוב' retries WITHOUT signing out", async () => {
    let n = 0;
    whoami = async () => (++n === 1 ? { data: null, error: { message: "Failed to fetch" }, status: 0 } : { data: { role: "admin", email: "owner@example.com" }, error: null, status: 200 });
    open();
    expect(await screen.findByText("לא הצלחנו לבדוק הרשאות. נסו שוב.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "נסו שוב" }));
    expect(await screen.findByText(/^inside/)).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("the fallback read failing is 'failed', not 'not an admin'", async () => {
    whoami = async () => err("PGRST202");
    profile = async () => ({ data: null, error: { message: "boom" } });
    open();
    expect(await screen.findByText("לא הצלחנו לבדוק הרשאות. נסו שוב.")).toBeTruthy();
  });

  it("mounted once: moving between screens does not check again", async () => {
    open();
    await screen.findByText(/^inside/);
    fireEvent.click(screen.getByRole("link", { name: "to customers" }));
    await act(async () => { await Promise.resolve(); });
    expect(loc.pathname).toBe("/admin/customers");
    expect(screen.getByText(/^inside/)).toBeTruthy();
    expect(rpcCalls).toHaveLength(1);
  });
});
