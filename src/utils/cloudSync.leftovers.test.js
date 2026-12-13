import { describe, it, expect, vi, beforeEach } from "vitest";

/* WORKPLAN 192 leftovers, at the level of the real request builders (the hook
 * tests mock this module whole, so they cannot see what reaches supabase-js). */

let chain, response;
const builder = {
  from(t)      { chain.push(["from", t]);      return this; },
  update(row)  { chain.push(["update", row]);  return this; },
  insert(row)  { chain.push(["insert", row]);  return this; },
  select(cols) { chain.push(["select", cols]); return this; },
  eq(col, val) { chain.push(["eq", col, val]); return this; },
  order(c, o)  { chain.push(["order", c, o]);  return this; },
  limit(n)     { chain.push(["limit", n]);     return this; },
  single()     { chain.push(["single"]);       return this; },
  abortSignal(s) { chain.push(["abortSignal", s]); return this; },
  then(res, rej) { return Promise.resolve(response).then(res, rej); },
};
vi.mock("../lib/supabase.js", () => ({ supabase: { from: (t) => builder.from(t) }, isSupabaseConfigured: true }));

const { createCloudEvent, updateCloudEvent, cloudRefusalNote, fetchCloudEvents } = await import("./cloudSync.js");

const event = (over = {}) => ({ id: "e1", cloudId: "cloud-1", name: "החתונה", type: "חתונה",
  guests: [], tables: [], seating: {}, constraints: [], version: 4, syncedVersion: 3, updatedAt: 1000, createdAt: 500, ...over });

beforeEach(() => { chain = []; response = { data: null, error: null }; });

describe("a refusal carries its HTTP status (supabase-js puts it beside the error)", () => {
  it("an update answered 403 with no Postgres code is still read as a refusal", async () => {
    response = { data: null, error: { message: "Forbidden", details: "", hint: "", code: "" }, status: 403 };
    const err = await updateCloudEvent(event(), "u1").catch(e => e);
    expect(err.status).toBe(403);
    expect(cloudRefusalNote(err)).toBeTruthy();
  });

  it("a create answered 403 the same", async () => {
    response = { data: null, error: { message: "Forbidden", code: "" }, status: 403 };
    const err = await createCloudEvent(event({ cloudId: null }), "u1").catch(e => e);
    expect(err.status).toBe(403);
    expect(cloudRefusalNote(err)).toBeTruthy();
  });

  it("an ordinary failure is not a refusal", async () => {
    response = { data: null, error: { message: "FetchError: Failed to fetch", code: "" }, status: 0 };
    const err = await updateCloudEvent(event(), "u1").catch(e => e);
    expect(cloudRefusalNote(err)).toBeNull();
  });
});

describe("the account read can be aborted by its caller", () => {
  it("passes the caller's signal to the request", async () => {
    response = { data: [], error: null };
    const ctrl = new AbortController();
    await fetchCloudEvents("u1", { signal: ctrl.signal });
    expect(chain.find(c => c[0] === "abortSignal")?.[1]).toBe(ctrl.signal);
  });

  it("and without one builds the same request as before", async () => {
    response = { data: [], error: null };
    await fetchCloudEvents("u1");
    expect(chain.some(c => c[0] === "abortSignal")).toBe(false);
  });
});
