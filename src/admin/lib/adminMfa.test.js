import { describe, it, expect, vi } from "vitest";
import { COMPANY } from "../../data/company.js";
import { startEnrol, factorName, needsChallenge, removeFactor, mfaErrorMessage, MFA_MESSAGES, MFA_ISSUER } from "./adminMfa.js";

/* Second factor helpers (176, spec night2 §5) against a stubbed auth.mfa. */
function stub({ all = [], enrollErr = null } = {}) {
  const calls = [];
  const verified = all.filter((f) => f.status === "verified");
  const client = {
    calls,
    auth: {
      refreshSession: vi.fn(async () => { calls.push("refresh"); return { data: {}, error: null }; }),
      mfa: {
        listFactors: async () => ({ data: { all, totp: verified }, error: null }),
        unenroll: async ({ factorId }) => { calls.push(`unenroll:${factorId}`); return { data: {}, error: null }; },
        enroll: async (p) => {
          calls.push(`enroll:${p.friendlyName}:${p.issuer}`);
          if (enrollErr) { const e = enrollErr; enrollErr = null; return { data: null, error: e }; }
          return { data: { id: "new", type: "totp", totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>", secret: "JBSWY3DP", uri: "otpauth://x" } }, error: null };
        },
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null }),
      },
    },
  };
  return client;
}

describe("enrol", () => {
  it("removes unverified leftovers FIRST, then enrols TOTP with the issuer and a numbered name", async () => {
    const c = stub({ all: [{ id: "v1", status: "verified" }, { id: "u1", status: "unverified" }, { id: "u2", status: "unverified" }] });
    const r = await startEnrol(c, new Date(2026, 11, 14, 0, 30));
    expect(c.calls).toEqual(["unenroll:u1", "unenroll:u2", `enroll:מכשיר 2 · 2026-12-14:${MFA_ISSUER}`]);
    expect(MFA_ISSUER).toBe(COMPANY.name);
    expect(r).toEqual({ factorId: "new", qr: "data:image/svg+xml;utf-8,<svg/>", secret: "JBSWY3DP" });
  });
  it("a name conflict retries once with the time", async () => {
    const c = stub({ enrollErr: { code: "mfa_factor_name_conflict" } });
    await startEnrol(c, new Date(2026, 11, 14, 9, 5));
    expect(c.calls.at(-1)).toBe(`enroll:מכשיר 1 · 2026-12-14 09:05:${MFA_ISSUER}`);
  });
  it("the name uses the local calendar day, not UTC (bug class 2)", () => {
    expect(factorName(0, new Date(2026, 11, 14, 0, 10))).toBe("מכשיר 1 · 2026-12-14");
  });
  it("TOTP disabled on the server throws, and says so", async () => {
    const c = stub({ enrollErr: { code: "mfa_totp_enroll_not_enabled", message: "MFA enroll is disabled for TOTP" } });
    await expect(startEnrol(c)).rejects.toMatchObject({ code: "mfa_totp_enroll_not_enabled" });
    expect(mfaErrorMessage({ code: "mfa_totp_enroll_not_enabled" })).toBe(MFA_MESSAGES.disabled);
  });
});

describe("the rest", () => {
  it("needsChallenge: aal1 → aal2 only; no mfa API or an error → false", async () => {
    expect(await needsChallenge(stub())).toBe(true);
    expect(await needsChallenge({ auth: {} })).toBe(false);
    expect(await needsChallenge({ auth: { mfa: { getAuthenticatorAssuranceLevel: async () => { throw new Error("x"); } } } })).toBe(false);
    expect(await needsChallenge({ auth: { mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2", nextLevel: "aal2" } }) } } })).toBe(false);
  });
  it("removeFactor unenrolls, then refreshes the session", async () => {
    const c = stub();
    await removeFactor(c, "v1");
    expect(c.calls).toEqual(["unenroll:v1", "refresh"]);
  });
  it("messages: a wrong code, a rate limit, offline, anything else — never English", () => {
    expect(mfaErrorMessage({ code: "mfa_verification_failed", message: "Invalid TOTP code entered" })).toBe(MFA_MESSAGES.badCode);
    expect(mfaErrorMessage({ message: "Invalid TOTP code entered", status: 422 })).toBe(MFA_MESSAGES.badCode);
    expect(mfaErrorMessage({ code: "over_request_rate_limit", status: 429 })).toBe(MFA_MESSAGES.rate);
    expect(mfaErrorMessage({ name: "AuthRetryableFetchError", message: "{}" })).toBe(MFA_MESSAGES.network);
    expect(mfaErrorMessage({ message: "Something odd" })).toBe(MFA_MESSAGES.other);
    for (const v of Object.values(MFA_MESSAGES)) expect(v).not.toMatch(/[A-Za-z]/);
  });
});
