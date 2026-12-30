// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";

/* Decisions 13b–13c — the server refuses a customer's delete of a paid event
 * (20261230100100, 'paid_event_locked'). The dashboard does not offer it, but
 * a device whose purchases had not loaded yet can still send one. Then:
 *   - the event comes straight back, with the server's reason;
 *   - the delete is NOT kept as owed — it would be re-sent on every load,
 *     refused every time, and the event hidden on this device for good;
 *   - any other failure (offline) is kept and re-sent, as before. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let refuse = null;
const calls = { deletes: [] };
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    fetchCloudEvents: async () => [actual.mapCloudEventToLocalEvent(row())],
    createCloudEvent: async () => ({ cloudId: "never", version: 1 }),
    updateCloudEvent: async (ev) => (ev.syncedVersion ?? 0) + 1,
    deleteCloudEvent: async (id) => { calls.deletes.push(id); if (refuse) throw refuse; },
  };
});
const { useEvents } = await import("./useEvents.js");
const { readPendingDeletes } = await import("../utils/pendingEventDeletes.js");

const ME = "me-uuid";
const row = () => ({ id: "c-paid", user_id: ME, name: "החתונה", type: "חתונה", version: 3,
  created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z",
  payload: { localId: "paid", guests: [], tables: [], updatedAt: 1, version: 3 } });
const HINT = "לאירוע הזה נרכשה חבילה, ולכן אי אפשר למחוק אותו. אפשר לשנות בו הכל.";

beforeEach(() => { calls.deletes = []; refuse = null; localStorage.clear(); });

async function mount() {
  vi.useFakeTimers();
  const h = renderHook(() => useEvents({ id: ME }));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  return h;
}

describe("a refused delete of a paid event", () => {
  it("brings the event back, says why, and is not re-sent", async () => {
    refuse = Object.assign(new Error("paid_event_locked: an event with a live package is not deleted by the customer"), { code: "P0001", hint: HINT });
    const h = await mount();
    expect(h.result.current.events.some(e => e.id === "paid")).toBe(true);
    await act(async () => { h.result.current.removeEvent("paid"); await vi.advanceTimersByTimeAsync(10); });
    expect(calls.deletes).toEqual(["c-paid"]);
    expect(h.result.current.events.some(e => e.id === "paid")).toBe(true);
    expect(h.result.current.syncNotice?.text).toBe(HINT);
    expect([...readPendingDeletes(ME)]).toEqual([]);
    vi.useRealTimers();
  });

  it("an offline failure is kept and re-sent, and the event stays gone", async () => {
    refuse = new Error("Failed to fetch");
    const h = await mount();
    await act(async () => { h.result.current.removeEvent("paid"); await vi.advanceTimersByTimeAsync(10); });
    expect(h.result.current.events.some(e => e.id === "paid")).toBe(false);
    expect([...readPendingDeletes(ME)]).toEqual(["c-paid"]);
    expect(h.result.current.syncNotice).toBeNull();
    vi.useRealTimers();
  });
});
