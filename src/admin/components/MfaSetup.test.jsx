// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";
import { AdminSessionContext } from "../lib/adminSession.js";
import { SECOND_DEVICE, MFA_MESSAGES } from "../lib/adminMfa.js";

vi.mock("../../lib/supabase.js", () => ({ supabase: null }));
const { default: MfaSetup } = await import("./MfaSetup.jsx");

/* Settings → כניסה בשני שלבים (176, spec night2 §5.1) on a stubbed auth.mfa
   that keeps state like GoTrue: enrol adds an unverified factor, a right code
   verifies it and lifts the session to aal2. */
function fakeAuth({ factors = [], aal = "aal1", enrollError = null } = {}) {
  const st = { factors: factors.map((f) => ({ ...f })), aal, seq: 0, log: [] };
  const client = {
    st,
    auth: {
      refreshSession: async () => { st.log.push("refresh"); return { data: {}, error: null }; },
      mfa: {
        listFactors: async () => ({ data: { all: st.factors, totp: st.factors.filter((f) => f.status === "verified") }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: st.aal, nextLevel: st.factors.some((f) => f.status === "verified") ? "aal2" : "aal1" }, error: null }),
        unenroll: async ({ factorId }) => { st.log.push(`unenroll:${factorId}`); st.factors = st.factors.filter((f) => f.id !== factorId); return { data: {}, error: null }; },
        enroll: async (p) => {
          st.log.push("enroll");
          if (enrollError) return { data: null, error: enrollError };
          const id = `f${++st.seq}`;
          st.factors.push({ id, status: "unverified", friendly_name: p.friendlyName, created_at: "2026-12-14T07:00:00Z" });
          return { data: { id, type: "totp", totp: { qr_code: "data:image/svg+xml;utf-8,<svg xmlns='http://www.w3.org/2000/svg'/>", secret: "JBSWY3DPEHPK3PXP" } }, error: null };
        },
        challengeAndVerify: async ({ factorId, code }) => {
          st.log.push(`verify:${code}`);
          if (code !== "123456") return { data: null, error: { code: "mfa_verification_failed", message: "Invalid TOTP code entered", status: 422 } };
          st.factors = st.factors.map((f) => (f.id === factorId ? { ...f, status: "verified" } : f));
          st.aal = "aal2";
          return { data: { access_token: "x" }, error: null };
        },
      },
    },
  };
  return client;
}
const session = () => ({ userId: "a", email: "o@example.com", role: "admin", migrated: true, signOut: vi.fn(), aal: "aal1", mfaEnrolled: false, refresh: vi.fn(async () => null) });
const open = (client, me = session()) => ({ me, ...render(<AdminSessionContext.Provider value={me}><MfaSetup client={client} /></AdminSessionContext.Provider>) });
const V = (id, name) => ({ id, status: "verified", friendly_name: name, created_at: "2026-12-01T07:00:00Z" });

describe("MfaSetup", () => {
  it("off: the intro and 'הפעלה'; enrol cleans a leftover first, then shows the QR and the secret", async () => {
    const c = fakeAuth({ factors: [{ id: "old", status: "unverified", friendly_name: "x" }] });
    open(c);
    expect(await screen.findByText(/Google Authenticator, Microsoft Authenticator או 1Password/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הפעלה" }));
    const qr = await screen.findByAltText("קוד QR לסריקה באפליקציה");
    expect(qr.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    expect(c.st.log.slice(0, 2)).toEqual(["unenroll:old", "enroll"]);
    expect(screen.getByTestId("mfa-secret").textContent).toBe("JBSWY3DPEHPK3PXP");
    expect(screen.getByTestId("mfa-secret").getAttribute("dir")).toBe("ltr");
    const input = screen.getByLabelText("הקוד מהאפליקציה");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
    expect(input).toHaveAttribute("dir", "ltr");
    expect(input).toHaveAttribute("maxlength", "6");
  });

  it("a wrong code says so and clears; the right one (auto-submitted at 6 digits) turns it on, refreshes whoami, pushes a second device", async () => {
    const c = fakeAuth();
    const { me } = open(c);
    fireEvent.click(await screen.findByRole("button", { name: "הפעלה" }));
    const input = await screen.findByLabelText("הקוד מהאפליקציה");
    fireEvent.change(input, { target: { value: "11 11 11" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(MFA_MESSAGES.badCode);
    expect(c.st.log).toContain("verify:111111");
    expect(screen.getByLabelText("הקוד מהאפליקציה").value).toBe("");
    fireEvent.change(screen.getByLabelText("הקוד מהאפליקציה"), { target: { value: "123456" } });
    expect(await screen.findByText(/^מופעל ✓/)).toBeTruthy();
    expect(me.refresh).toHaveBeenCalled();
    expect(screen.getByText(SECOND_DEVICE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "הוספת מכשיר נוסף" })).toBeTruthy();
  });

  it("TOTP switched off on the server: the one-time technical step sentence", async () => {
    const c = fakeAuth({ enrollError: { code: "mfa_totp_enroll_not_enabled", message: "MFA enroll is disabled for TOTP", status: 422 } });
    open(c);
    fireEvent.click(await screen.findByRole("button", { name: "הפעלה" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("האפשרות כבויה בהגדרות השרת — זה שלב טכני שנעשה פעם אחת");
  });

  it("cancelling an enrolment drops the unverified factor", async () => {
    const c = fakeAuth();
    open(c);
    fireEvent.click(await screen.findByRole("button", { name: "הפעלה" }));
    await screen.findByAltText("קוד QR לסריקה באפליקציה");
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    await waitFor(() => expect(c.st.factors).toHaveLength(0));
    expect(await screen.findByRole("button", { name: "הפעלה" })).toBeTruthy();
  });

  it("'הסרה' only at aal2", async () => {
    open(fakeAuth({ factors: [V("a", "מכשיר 1 · 2026-12-01"), V("b", "מכשיר 2 · 2026-12-01")], aal: "aal1" }));
    expect(await screen.findByText("מכשיר 1 · 2026-12-01")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "הסרה" })).toBeNull();
    expect(screen.getByText(/כדי להסיר מכשיר צריך להיכנס עם קוד/)).toBeTruthy();
  });

  it("with two devices removing one is tier 1 (inline confirm), then the session and whoami refresh", async () => {
    const c = fakeAuth({ factors: [V("a", "מכשיר 1"), V("b", "מכשיר 2")], aal: "aal2" });
    const { me } = open(c);
    fireEvent.click((await screen.findAllByRole("button", { name: "הסרה" }))[1]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("להסיר את „מכשיר 2”?")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "הסרה" }).at(-1));
    await waitFor(() => expect(c.st.factors.map((f) => f.id)).toEqual(["a"]));
    expect(c.st.log).toEqual(["unenroll:b", "refresh"]);
    expect(me.refresh).toHaveBeenCalled();
  });

  it("the LAST device needs 'הסרה' typed, and says the login becomes password only", async () => {
    const c = fakeAuth({ factors: [V("a", "מכשיר 1")], aal: "aal2" });
    open(c);
    expect(await screen.findByText(SECOND_DEVICE)).toBeTruthy();   // one device → the push stays
    fireEvent.click(screen.getByRole("button", { name: "הסרה" }));
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg).toHaveTextContent("בלי מכשיר — הכניסה תהיה בסיסמה בלבד.");
    const go = screen.getByRole("button", { name: "הסרת המכשיר" });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "הסרה" } });
    fireEvent.click(go);
    await waitFor(() => expect(c.st.factors).toHaveLength(0));
    expect(await screen.findByRole("button", { name: "הפעלה" })).toBeTruthy();
  });
});
