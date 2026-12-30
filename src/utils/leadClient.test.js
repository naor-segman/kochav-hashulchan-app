import { describe, it, expect, vi } from "vitest";

/* 195 (17) — a lead from the site: the function first; when it cannot be
 * reached the lead still lands through the submit_lead RPC. "Received" is
 * said only when something stored it. */
vi.mock("../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: true }));
const { submitLead } = await import("./leadClient.js");

const httpErr = (status) => ({ name: "FunctionsHttpError", context: { status } });
function client({ invoke, rpc } = {}) {
  const calls = [];
  return {
    calls,
    functions: { invoke: async (name, opts) => { calls.push(["invoke", name, opts.body]); return invoke ? invoke() : { data: { ok: true, id: "l1", mail: "skipped" }, error: null }; } },
    rpc: async (fn, args) => { calls.push(["rpc", fn, args]); return rpc ? rpc(fn, args) : { data: { ok: true, id: "l1", fresh: true }, error: null }; },
  };
}
const L = { source: "bot", contact: " 050-1234567 ", message: "כמה עולה?", context: { type: "חתונה" }, consent: true };

describe("submitLead", () => {
  it("goes to submit-lead with the fields, trimmed", async () => {
    const c = client();
    expect(await submitLead(L, { client: c })).toEqual({ ok: true });
    expect(c.calls).toEqual([["invoke", "submit-lead", { source: "bot", contact: "050-1234567", message: "כמה עולה?", context: { type: "חתונה" }, consent: true }]]);
  });
  it("not deployed (404) or a server error → the RPC stores it", async () => {
    for (const status of [404, 500, 403]) {
      const c = client({ invoke: () => ({ data: null, error: httpErr(status) }) });
      expect(await submitLead(L, { client: c })).toEqual({ ok: true });
      expect(c.calls[1]).toEqual(["rpc", "submit_lead", { p_source: "bot", p_contact: "050-1234567", p_message: "כמה עולה?", p_context: { type: "חתונה" }, p_consent: true }]);
    }
  });
  it("429 → throttled, 400 → invalid; neither tries the RPC", async () => {
    const t = client({ invoke: () => ({ data: null, error: httpErr(429) }) });
    expect(await submitLead(L, { client: t })).toEqual({ ok: false, reason: "throttled" });
    const i = client({ invoke: () => ({ data: null, error: httpErr(400) }) });
    expect(await submitLead(L, { client: i })).toEqual({ ok: false, reason: "invalid" });
    expect([...t.calls, ...i.calls].some(c => c[0] === "rpc")).toBe(false);
  });
  it("the RPC refuses too → its reason; nothing stored anywhere → error", async () => {
    const thr = client({ invoke: () => ({ data: null, error: httpErr(404) }), rpc: () => ({ data: { ok: false, reason: "throttled" }, error: null }) });
    expect(await submitLead(L, { client: thr })).toEqual({ ok: false, reason: "throttled" });
    const down = client({ invoke: () => { throw new Error("offline"); }, rpc: () => ({ data: null, error: { message: "x" } }) });
    expect(await submitLead(L, { client: down })).toEqual({ ok: false, reason: "error" });
  });
  it("no contact → empty; no Supabase → offline", async () => {
    expect(await submitLead({ ...L, contact: "  " }, { client: client() })).toEqual({ ok: false, reason: "empty" });
    expect(await submitLead(L, { client: null })).toEqual({ ok: false, reason: "offline" });
  });
});

describe("isReachableContact — the server's rule for a lead (review of 30.12 #7)", async () => {
  const { isReachableContact } = await import("./leadClient.js");
  it("an address or 9–15 digits is a way back; anything else is not", () => {
    expect(isReachableContact("dana@example.com")).toBe(true);
    expect(isReachableContact("050-1234567")).toBe(true);
    expect(isReachableContact("+972 50 123 4567")).toBe(true);
    expect(isReachableContact("בבית")).toBe(false);
    expect(isReachableContact("dana@")).toBe(false);
    expect(isReachableContact("12345")).toBe(false);
    expect(isReachableContact("")).toBe(false);
  });
});
