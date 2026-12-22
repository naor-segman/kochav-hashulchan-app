// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { STORAGE_KEY } from "../data/constants.js";

/* 195.7a — a restore on the server (the host's "שחזור לגרסה הזו", or the
 * admin's) must win over the copy this device holds. The device's next
 * debounced save carries the OLD base version, so the server refuses it and
 * the conflict recovery merges — and every merge keeps "this device's work",
 * which is exactly what the restore undid; the tombstones then drop the guests
 * it brought back. Driven through the hook against an in-memory server that
 * refuses a stale base the way updateCloudEvent's version predicate does. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
const log = [];
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return { ...actual,
    fetchCloudEvents: vi.fn(async () => server.map(e => structuredClone(e))),
    fetchCloudEvent: vi.fn(async (cloudId) => { const r = server.find(e => e.cloudId === cloudId); return r ? structuredClone(r) : null; }),
    createCloudEvent: vi.fn(async () => { throw new Error("not in this test"); }),
    updateCloudEvent: vi.fn(async (ev) => {
      const i = server.findIndex(e => e.cloudId === ev.cloudId);
      log.push(`update base=${ev.syncedVersion} guests=${(ev.guests || []).map(g => g.id).join("")}`);
      if (i < 0) throw new actual.CloudRowMissingError();
      if (ev.syncedVersion !== server[i].version) throw new actual.CloudConflictError();
      const v = server[i].version + 1;
      // What the server would hand back on the next read: the sent copy, as a row.
      server[i] = actual.mapCloudEventToLocalEvent({
        ...actual.mapLocalEventToCloudPayload({ ...ev, version: v }, "u1"), id: ev.cloudId, version: v,
        created_at: "2026-12-01T10:00:00Z",
      });
      return v;
    }),
    deleteCloudEvent: vi.fn(async () => {}),
  };
});
const { useEvents } = await import("./useEvents.js");
const actual = await vi.importActual("../utils/cloudSync.js");
const userKey = (id) => `${STORAGE_KEY}::u_${id}`;
const TOKENS = { rsvp: "t-r1234567", invite: "t-i1234567", gift: "t-g1234567", album: "t-a1234567", hostess: "t-h1234567", collab: "t-c1234567" };
const g = (id) => ({ id, name: "אורח " + id, count: 1, side: "bride", group: "", rsvp: "pending" });
/* A row as the server holds it, mapped to the local shape (what fetch returns). */
function row(over, version, restoredAt = null) {
  const local = { id: "E", name: "החתונה", type: "חתונה", date: "2027-06-01", guests: [], tables: [], seating: {},
    constraints: [], tokens: { ...TOKENS }, createdAt: 1000, updatedAt: 1000, version, restoredAt, ...over };
  return actual.mapCloudEventToLocalEvent({
    ...actual.mapLocalEventToCloudPayload(local, "u1"), id: "c-E", version, created_at: "2026-12-01T10:00:00Z",
  });
}
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });
const ids = (ev) => (ev?.guests || []).map(x => x.id).join("");

beforeEach(() => { localStorage.clear(); server = []; log.length = 0; vi.clearAllMocks(); vi.useFakeTimers(); });

describe("a restore on the server wins over this device's copy (195.7a)", () => {
  it("the next debounced save does not undo it — the conflict recovery takes the restored copy whole", async () => {
    // Synced at v5 with g1 g2 g3 — g4 was deleted on this device earlier (a tombstone).
    server = [row({ guests: [g("1"), g("2"), g("3")], deletedRows: { guests: { 4: Date.now() - 1000 } }, updatedAt: 5000 }, 5)];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle(); await settle();
    expect(ids(h.result.current.events[0])).toBe("123");
    // The admin restores the version from before the delete: g1..g4, v6, stamped.
    const stamp = Date.now() + 10;
    server = [row({ guests: [g("1"), g("2"), g("3"), g("4")], updatedAt: stamp, deletedRows: {} }, 6, stamp)];
    // Meanwhile the host keeps working on the old copy: removes g1.
    act(() => { h.result.current.patchEventById("E", (e) => ({ ...e, guests: e.guests.filter(x => x.id !== "1") })); });
    for (let i = 0; i < 40; i++) await settle();
    const ev = h.result.current.events.find(e => e.id === "E");
    expect(ids(ev)).toBe("1234");                       // the restore's guests, g4 back, g1 not removed
    expect(ev.restoredAt).toBe(stamp);
    expect(ev.version).toBe(ev.syncedVersion);          // nothing owed: not pushed back over the restore
    expect(ids(server[0])).toBe("1234");                // and the server still holds the restore
    expect(log).toEqual(["update base=5 guests=23"]);   // the stale save, refused — and no second push
    expect(h.result.current.syncNotice?.text).toMatch(/שוחזר לגרסה קודמת/);
    // After it, this device edits as usual: the next save goes out on the new base.
    act(() => { h.result.current.patchEventById("E", (e) => ({ ...e, venue: "אולם חדש" })); });
    for (let i = 0; i < 40; i++) await settle();
    expect(log.at(-1)).toBe("update base=6 guests=1234");
    expect(server[0].venue).toBe("אולם חדש");
    vi.useRealTimers();
  });

  it("adoptRestored takes the restored row in at once and drops the save still waiting on the debounce", async () => {
    server = [row({ guests: [g("1"), g("2")], updatedAt: 5000 }, 5)];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle(); await settle();
    act(() => { h.result.current.patchEventById("E", (e) => ({ ...e, guests: [] })); });   // waiting 1.5 s
    const stamp = Date.now() + 10;
    server = [row({ guests: [g("1"), g("2"), g("3")], updatedAt: stamp }, 6, stamp)];
    await act(async () => { await h.result.current.adoptRestored("c-E"); });
    expect(ids(h.result.current.events[0])).toBe("123");
    for (let i = 0; i < 60; i++) await settle();
    expect(log).toEqual([]);                            // the emptied list was never sent
    expect(ids(server[0])).toBe("123");
    vi.useRealTimers();
  });

  it("an event deleted here and taken straight back out of the bin stays on the list", async () => {
    server = [row({ guests: [g("1")], updatedAt: 5000 }, 5)];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle(); await settle();
    // Deleted on this device — the delete lands (soft, on the server) …
    act(() => { h.result.current.removeEvent("E"); });
    await settle();
    expect(h.result.current.events).toEqual([]);
    expect(JSON.parse(localStorage.getItem("kh_pending_event_deletes:u1"))["c-E"]).toBeGreaterThan(0);
    // … and a few seconds later "החזירו" in the bin.
    server = [row({ guests: [g("1")], updatedAt: 5000 }, 6)];
    await act(async () => { await h.result.current.adoptRestored("c-E"); });
    expect(h.result.current.events.map(e => e.id)).toEqual(["E"]);
    // The next full read still has it: the landed delete no longer hides the row.
    await act(async () => { await vi.advanceTimersByTimeAsync(25000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(50); });
    expect(h.result.current.events.map(e => e.id)).toEqual(["E"]);
    vi.useRealTimers();
  });

  it("the stored copy keeps the stamp, so the NEXT load does not take the cloud whole again", async () => {
    const stamp = 1797955218686;
    server = [row({ guests: [g("1")], updatedAt: 9000 }, 6, stamp)];
    localStorage.setItem(userKey("u1"), JSON.stringify({ events: [{ ...row({ guests: [g("1"), g("2")], updatedAt: 9500 }, 6, stamp), version: 7 }] }));
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle(); await settle();
    // Same stamp: an ordinary merge — this device's newer, unpushed g2 stays.
    expect(ids(h.result.current.events[0])).toBe("12");
    vi.useRealTimers();
  });
});
