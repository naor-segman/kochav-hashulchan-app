import { describe, it, expect, vi, beforeEach } from "vitest";

// 195 follow-up (owner's decision 20, 30.12) — the second manager's address
// is the invitation: every read of the account's events first claims the
// open invitations to its confirmed address (claim_my_manager_invites), so an
// event added by its owner simply appears. The claim never fails the read.

let order;      // what was asked, in order
let answers;    // table → [responses]
let rpcAnswer;  // the claim's answer
function makeBuilder() {
  const b = {
    from(t)      { b.table = t; order.push(`from:${t}`); return b; },
    select()     { return b; },
    eq()         { return b; },
    in()         { return b; },
    order()      { return b; },
    limit()      { return b; },
    abortSignal() { return b; },
    then(res, rej) {
      const q = answers[b.table] || [];
      return Promise.resolve(q.length ? q.shift() : { data: [], error: null }).then(res, rej);
    },
  };
  return b;
}
vi.mock("../lib/supabase.js", () => ({
  supabase: {
    from: (t) => makeBuilder().from(t),
    rpc: (fn, args) => {
      order.push(`rpc:${fn}`);
      const r = { args, then: (res, rej) => Promise.resolve(typeof rpcAnswer === "function" ? rpcAnswer() : rpcAnswer).then(res, rej),
        abortSignal() { return r; } };
      return r;
    },
  },
  isSupabaseConfigured: true,
}));

const { fetchCloudEvents } = await import("./cloudSync.js");

const ME = "me-uuid", OWNER = "owner-uuid";
const row = (over = {}) => ({ id: "cloud-1", user_id: OWNER, name: "החתונה", type: "חתונה", version: 7,
  payload: { localId: "loc-1", guests: [], tables: [] }, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", ...over });

beforeEach(() => { order = []; answers = {}; rpcAnswer = { data: null, error: null }; });

describe("fetchCloudEvents claims this account's invitations first", () => {
  it("claims BEFORE reading the memberships, so the claimed event is in this very read", async () => {
    rpcAnswer = { data: { claimed: [{ event_id: "cloud-1", name: "החתונה" }], shared: ["cloud-1"], capped: 0 }, error: null };
    answers.events = [{ data: [], error: null }, { data: [row()], error: null }];
    answers.event_managers = [{ data: [{ event_id: "cloud-1" }], error: null }];
    const out = await fetchCloudEvents(ME);
    expect(order.indexOf("rpc:claim_my_manager_invites")).toBeGreaterThan(-1);
    expect(order.indexOf("rpc:claim_my_manager_invites")).toBeLessThan(order.indexOf("from:event_managers"));
    expect(out.map(e => e.cloudId)).toEqual(["cloud-1"]);
    expect(out.claimed).toEqual([{ event_id: "cloud-1", name: "החתונה" }]);
    expect(out.sharedIds).toEqual(["cloud-1"]);
  });
  it("the server's `shared` includes MY events that have a second manager", async () => {
    rpcAnswer = { data: { claimed: [], shared: ["own-1"], capped: 0 }, error: null };
    answers.events = [{ data: [row({ id: "own-1", user_id: ME })], error: null }];
    const out = await fetchCloudEvents(ME);
    expect(out.sharedIds).toEqual(["own-1"]);
    expect(out.claimed).toEqual([]);
  });
  it("a server without the function: the read stands, the shared ids come from the memberships", async () => {
    rpcAnswer = { data: null, error: { code: "PGRST202", message: "no function" } };
    answers.events = [{ data: [row({ id: "own-1", user_id: ME })], error: null }, { data: [row()], error: null }];
    answers.event_managers = [{ data: [{ event_id: "cloud-1" }], error: null }];
    const out = await fetchCloudEvents(ME);
    expect(out).toHaveLength(2);
    expect(out.sharedIds).toEqual(["cloud-1"]);
    expect(out.claimed).toEqual([]);
  });
  it("a claim that throws never fails the read", async () => {
    rpcAnswer = () => Promise.reject(new Error("network"));
    answers.events = [{ data: [row({ id: "own-1", user_id: ME })], error: null }];
    await expect(fetchCloudEvents(ME)).resolves.toHaveLength(1);
  });
  it("junk in the answer is dropped", async () => {
    rpcAnswer = { data: { claimed: [null, { name: "x" }, { event_id: "c2", name: "y" }], shared: ["c2", 5, null] }, error: null };
    answers.events = [{ data: [], error: null }];
    const out = await fetchCloudEvents(ME);
    expect(out.claimed).toEqual([{ event_id: "c2", name: "y" }]);
    expect(out.sharedIds).toEqual(["c2"]);
  });
});
