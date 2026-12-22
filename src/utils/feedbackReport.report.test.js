import { describe, it, expect, vi } from "vitest";

/* 195.7b — the signed-in report: the function first, and when it cannot be
 * reached the report still lands (the RPC, then the plain feedback path).
 * "Received" is said only when something stored it. */
vi.mock("../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: true }));
const { submitProblemReport, describeDevice } = await import("./feedbackReport.js");

const EV = "11111111-1111-4111-8111-111111111111";
const httpErr = (status) => ({ name: "FunctionsHttpError", context: { status } });
function client({ invoke, rpc } = {}) {
  const calls = [];
  return {
    calls,
    functions: { invoke: async (name, opts) => { calls.push(["invoke", name, opts.body]); return invoke ? invoke() : { data: { ok: true, mail: { customer: "sent" } }, error: null }; } },
    rpc: async (fn, args) => { calls.push(["rpc", fn, args]); return rpc ? rpc(fn, args) : { data: { ok: true }, error: null }; },
  };
}
const R = { kind: "bug", message: " השולחנות נעלמו ", eventId: EV, from: "/events/loc-1/seating?t=SECRET" };

describe("submitProblemReport", () => {
  it("goes to report-problem with the event, the scrubbed screen and the device", async () => {
    const c = client();
    const r = await submitProblemReport(R, { client: c });
    expect(r).toEqual({ ok: true, mailed: true });
    const [, name, body] = c.calls[0];
    expect(name).toBe("report-problem");
    expect(body).toMatchObject({ kind: "bug", message: "השולחנות נעלמו", event_id: EV });
    expect(body.route).not.toContain("SECRET");
    expect(c.calls.length).toBe(1);
  });
  it("an event id that is not a uuid is not sent", async () => {
    const c = client();
    await submitProblemReport({ ...R, eventId: "loc-1" }, { client: c });
    expect(c.calls[0][2].event_id).toBeNull();
  });
  it("the function not deployed (404) → the RPC stores it; received, not mailed", async () => {
    const c = client({ invoke: () => ({ data: null, error: httpErr(404) }) });
    const r = await submitProblemReport(R, { client: c });
    expect(r).toEqual({ ok: true, mailed: false });
    expect(c.calls.map((x) => x[1])).toEqual(["report-problem", "submit_problem_report"]);
    expect(c.calls[1][2]).toMatchObject({ p_event: EV, p_kind: "bug" });
  });
  it("throttled by the function → said so, and NOT retried through the RPC", async () => {
    const c = client({ invoke: () => ({ data: null, error: httpErr(429) }) });
    expect(await submitProblemReport(R, { client: c })).toEqual({ ok: false, reason: "throttled" });
    expect(c.calls.length).toBe(1);
  });
  it("function and RPC both failing → the plain feedback path, still stored", async () => {
    const c = client({ invoke: () => { throw new Error("offline"); }, rpc: (fn) => (fn === "submit_feedback" ? { data: true, error: null } : { data: null, error: { code: "PGRST202" } }) });
    const r = await submitProblemReport(R, { client: c });
    expect(r.ok).toBe(true);
  });
  it("empty → not sent at all", async () => {
    const c = client();
    expect(await submitProblemReport({ ...R, message: "  " }, { client: c })).toEqual({ ok: false, reason: "empty" });
    expect(c.calls).toEqual([]);
  });
});

describe("describeDevice", () => {
  it("names the phone, the browser and the size — nothing else", () => {
    const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(describeDevice(ua, 390, 844)).toBe("iPhone · Safari · 390×844");
    expect(describeDevice("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36", 412, 915)).toBe("Android · Chrome · 412×915");
  });
});
