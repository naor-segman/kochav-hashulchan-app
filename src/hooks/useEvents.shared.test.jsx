// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";

/* 195.7c — an event shared with this account (its second manager).
 *   - "delete" on it is LEAVING it: the leave call goes out, never a DELETE;
 *   - a complete read that no longer holds it drops it, and says it is no
 *     longer shared (not "deleted on another device");
 *   - the shared rows ride along in a read without making it look cut off. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
const calls = { deletes: [], leaves: [] };
let server = [];
let ownCount = null;
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    fetchCloudEvents: async () => {
      const out = server.map(r => actual.mapCloudEventToLocalEvent(r));
      if (ownCount !== null) out.ownCount = ownCount;
      return out;
    },
    createCloudEvent: async () => ({ cloudId: "never", version: 1 }),
    updateCloudEvent: async (ev) => (ev.syncedVersion ?? 0) + 1,
    deleteCloudEvent: async (id) => { calls.deletes.push(id); },
  };
});
vi.mock("../utils/eventManagers.js", async (orig) => ({
  ...(await orig()),
  leaveEvent: async (id) => { calls.leaves.push(id); return true; },
}));
const { useEvents, droppedNotice, mergeCloudWithLocal } = await import("./useEvents.js");

const ME = "me-uuid", OWNER = "owner-uuid";
const row = (id, user_id, localId, name) => ({ id, user_id, name, type: "חתונה", version: 3,
  created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z",
  payload: { localId, guests: [], tables: [], updatedAt: 1, version: 3 } });

beforeEach(() => {
  calls.deletes = []; calls.leaves = [];
  ownCount = null;
  server = [row("c-own", ME, "own", "שלי"), row("c-shared", OWNER, "shared", "החתונה של דנה")];
  localStorage.clear();
});

async function mount() {
  vi.useFakeTimers();
  const h = renderHook(() => useEvents({ id: ME }));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  return h;
}

describe("useEvents and an event shared with this account", () => {
  it("loads it with its owner", async () => {
    const h = await mount();
    const shared = h.result.current.events.find(e => e.id === "shared");
    expect(shared?.ownerId).toBe(OWNER);
    expect(h.result.current.events.find(e => e.id === "own")?.ownerId).toBe(ME);
    vi.useRealTimers();
  });

  it("removing it leaves it — no DELETE is sent", async () => {
    const h = await mount();
    await act(async () => { h.result.current.removeEvent("shared"); await vi.advanceTimersByTimeAsync(10); });
    expect(calls.leaves).toEqual(["c-shared"]);
    expect(calls.deletes).toEqual([]);
    expect(h.result.current.events.some(e => e.id === "shared")).toBe(false);
    // The account's own event is still deleted as before.
    await act(async () => { h.result.current.removeEvent("own"); await vi.advanceTimersByTimeAsync(10); });
    expect(calls.deletes).toEqual(["c-own"]);
    vi.useRealTimers();
  });

  it("localOnly sends nothing at all", async () => {
    const h = await mount();
    await act(async () => { h.result.current.removeEvent("shared", { localOnly: true }); await vi.advanceTimersByTimeAsync(10); });
    expect(calls.leaves).toEqual([]);
    expect(calls.deletes).toEqual([]);
    expect(h.result.current.events.some(e => e.id === "shared")).toBe(false);
    vi.useRealTimers();
  });

  it("a read is cut off only by the OWN count — the shared rows do not make it look full", async () => {
    // The account's 500 (the server's ceiling) and one shared: 501 rows, which
    // by length alone reads as "older events not loaded".
    server = [...Array.from({ length: 500 }, (_, i) => row(`c${i}`, ME, `own${i}`, `אירוע ${i}`)), row("c-shared", OWNER, "shared", "משותף")];
    ownCount = 500;
    const h = await mount();
    expect(h.result.current.events).toHaveLength(501);
    expect(h.result.current.cloudCapped).toBe(false);
    vi.useRealTimers();
  });
});

describe("droppedNotice for a shared event", () => {
  const shared = { id: "s", name: "החתונה של דנה", cloudId: "c", ownerId: OWNER, version: 3, syncedVersion: 3 };
  it("says it is no longer shared — not deleted on another device", () => {
    expect(droppedNotice([shared], ME)).toMatch(/כבר לא משותף איתכם/);
    expect(droppedNotice([{ ...shared, ownerId: ME }], ME)).toMatch(/נמחק במכשיר אחר/);
    expect(droppedNotice([shared])).toMatch(/נמחק במכשיר אחר/);
  });
});

describe("the merge takes the owner from the cloud row", () => {
  it("also when this device's copy is the newer one (local wins on content)", async () => {
    const { mapCloudEventToLocalEvent } = await import("../utils/cloudSync.js");
    const cloud = mapCloudEventToLocalEvent(row("c-shared", OWNER, "shared", "החתונה"));
    const local = { ...cloud, ownerId: null, updatedAt: cloud.updatedAt + 60000, venue: "חדש" };
    const [merged] = mergeCloudWithLocal([local], [cloud]);
    expect(merged.venue).toBe("חדש");
    expect(merged.ownerId).toBe(OWNER);
  });
});
