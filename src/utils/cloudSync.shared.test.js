import { describe, it, expect, vi, beforeEach } from "vitest";

// 195.7c — an event SHARED with this account (its second manager). The cloud
// row stays its owner's, so the save must name the owner — and two managers
// saving from the same base must meet the existing conflict path
// (CloudConflictError → re-read and merge), never overwrite each other.
//
// Stubs the query builder (as cloudSyncWrite.test.js does) and records every
// chain; each table answers from its own queue.

let chains;     // one array of calls per query
let answers;    // table → [responses, in order]
function makeBuilder() {
  const calls = [];
  chains.push(calls);
  const b = {
    from(t)      { calls.push(["from", t]); b.table = t; return b; },
    update(row)  { calls.push(["update", row]); return b; },
    select(cols) { calls.push(["select", cols]); return b; },
    eq(col, val) { calls.push(["eq", col, val]); return b; },
    in(col, val) { calls.push(["in", col, val]); return b; },
    order(c, o)  { calls.push(["order", c, o]); return b; },
    limit(n)     { calls.push(["limit", n]); return b; },
    abortSignal() { return b; },
    then(res, rej) {
      const q = answers[b.table] || [];
      const r = q.length ? q.shift() : { data: [], error: null };
      return Promise.resolve(r).then(res, rej);
    },
  };
  return b;
}
vi.mock("../lib/supabase.js", () => ({
  supabase: { from: (t) => makeBuilder().from(t) },
  isSupabaseConfigured: true,
}));

const { updateCloudEvent, fetchCloudEvents, mapCloudEventToLocalEvent, CloudConflictError, CLOUD_EVENTS_LIMIT } = await import("./cloudSync.js");
const { normalizeEvent, duplicateEvent } = await import("./eventHelpers.js");

const OWNER = "owner-uuid", ME = "me-uuid";
const row = (over = {}) => ({ id: "cloud-1", user_id: OWNER, name: "החתונה", type: "חתונה", version: 7,
  payload: { localId: "loc-1", guests: [], tables: [] }, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", ...over });
const updateChain = () => chains.find(c => c.some(x => x[0] === "update"));
const eqOf = (c, col) => c.find(x => x[0] === "eq" && x[1] === col);

beforeEach(() => { chains = []; answers = {}; });

describe("whose event it is", () => {
  it("the row's user_id comes down as ownerId, and survives normalizeEvent", () => {
    const ev = mapCloudEventToLocalEvent(row());
    expect(ev.ownerId).toBe(OWNER);
    expect(normalizeEvent(ev).ownerId).toBe(OWNER);
    expect(normalizeEvent({ ...ev, ownerId: 42 }).ownerId).toBeNull();
  });
  it("a copy of a shared event is this account's own", () => {
    const ev = normalizeEvent(mapCloudEventToLocalEvent(row()));
    expect(duplicateEvent(ev).ownerId).toBeNull();
  });
});

describe("updateCloudEvent on a shared event", () => {
  it("names the owner — in the row and in the filter — not the signed-in account", async () => {
    answers.events = [{ data: [{ version: 8 }], error: null }];
    const ev = { ...normalizeEvent(mapCloudEventToLocalEvent(row())), version: 8 };
    await updateCloudEvent(ev, ME);
    const c = updateChain();
    expect(c.find(x => x[0] === "update")[1].user_id).toBe(OWNER);
    expect(eqOf(c, "user_id")).toEqual(["eq", "user_id", OWNER]);
    expect(eqOf(c, "version")).toEqual(["eq", "version", 7]);
  });
  it("the account's own event still names the account", async () => {
    answers.events = [{ data: [{ version: 8 }], error: null }];
    const ev = { ...normalizeEvent(mapCloudEventToLocalEvent(row({ user_id: ME }))), version: 8 };
    await updateCloudEvent(ev, ME);
    expect(eqOf(updateChain(), "user_id")).toEqual(["eq", "user_id", ME]);
  });
  it("two managers from the same base: the second save matches nothing and raises CloudConflictError", async () => {
    // The owner's save landed first (version 7 → 8); the co-manager still
    // holds base 7. The server's answer to `... and version = 7` is no row.
    answers.events = [{ data: [], error: null }];
    const mine = { ...normalizeEvent(mapCloudEventToLocalEvent(row())), version: 8 };
    await expect(updateCloudEvent(mine, ME)).rejects.toBeInstanceOf(CloudConflictError);
  });
});

describe("fetchCloudEvents — the account's events and the ones shared with it", () => {
  it("reads the memberships, then those events by id, and counts only the own rows against the limit", async () => {
    answers.events = [
      { data: [row({ id: "own-1", user_id: ME, payload: { localId: "o1" } })], error: null },
      { data: [row()], error: null },
    ];
    answers.event_managers = [{ data: [{ event_id: "cloud-1" }], error: null }];
    const out = await fetchCloudEvents(ME);
    expect(out.map(e => e.cloudId)).toEqual(["own-1", "cloud-1"]);
    expect(out.find(e => e.cloudId === "cloud-1").ownerId).toBe(OWNER);
    expect(out.ownCount).toBe(1);
    const byId = chains.find(c => c.some(x => x[0] === "in"));
    expect(byId.find(x => x[0] === "in")).toEqual(["in", "id", ["cloud-1"]]);
    expect(eqOf(chains[0], "user_id")).toEqual(["eq", "user_id", ME]);
  });
  it("no memberships: one read, as before", async () => {
    answers.events = [{ data: [row({ user_id: ME })], error: null }];
    const out = await fetchCloudEvents(ME);
    expect(out).toHaveLength(1);
    expect(chains.filter(c => c[0][1] === "events")).toHaveLength(1);
  });
  it("a server without the table: the account's own events stand", async () => {
    answers.events = [{ data: [row({ user_id: ME })], error: null }];
    answers.event_managers = [{ data: null, error: { code: "PGRST205", message: "no table" } }];
    await expect(fetchCloudEvents(ME)).resolves.toHaveLength(1);
  });
  it("any other error on the memberships fails the read (an absence must be trustworthy)", async () => {
    answers.events = [{ data: [row({ user_id: ME })], error: null }];
    answers.event_managers = [{ data: null, error: { code: "08006", message: "connection" } }];
    await expect(fetchCloudEvents(ME)).rejects.toBeTruthy();
  });
  it("CLOUD_EVENTS_LIMIT is still one past the server's 500", () => {
    expect(CLOUD_EVENTS_LIMIT).toBe(501);
  });
});
