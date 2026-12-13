// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { STORAGE_KEY } from "../data/constants.js";

/* WORKPLAN 192, a leftover of the sync round: a save the server refuses on
 * permission grounds (Postgres 42501 → HTTP 403 — row-level security, a
 * missing grant) was sent again on every retry step and every two-minute
 * re-read, and each one toasted "sync failed" again. The same request cannot
 * pass, so it is said once and not sent again — until the account is entered
 * again (a new session may well be allowed), or the page is reloaded. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
const refused = () => Object.assign(new Error("new row violates row-level security policy for table \"events\""),
  { code: "42501", details: null, hint: null, status: 403 });
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return { ...actual,
    fetchCloudEvents: vi.fn(async () => server.map(e => ({ ...e }))),
    fetchCloudEvent: vi.fn(async () => null),
    createCloudEvent: vi.fn(async () => { throw refused(); }),
    updateCloudEvent: vi.fn(async () => { throw refused(); }),
    deleteCloudEvent: vi.fn(async () => {}),
  };
});
const cloud = await import("../utils/cloudSync.js");
const { useEvents } = await import("./useEvents.js");
const userKey = (id) => `${STORAGE_KEY}::u_${id}`;
const TOKENS = { rsvp: "t-r", invite: "t-i", gift: "t-g", album: "t-a", hostess: "t-h", collab: "t-c" };
const ev = (id, over = {}) => ({ id, name: "אירוע " + id, type: "חתונה", date: "2027-06-01", guests: [], tables: [], seating: {},
  constraints: [], tokens: { ...TOKENS }, createdAt: 1000, updatedAt: 1000, version: 1, cloudId: null, ...over });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });
const tenMinutes = async () => {
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  for (let i = 0; i < 20; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(10); });
  }
};

beforeEach(() => { localStorage.clear(); server = []; vi.clearAllMocks(); vi.useFakeTimers(); });

describe("cloudRefusalNote", () => {
  it("names a permission refusal (42501, or a bare 403), and nothing else", () => {
    expect(cloud.cloudRefusalNote(refused())).toMatch(/במכשיר הזה בלבד/);
    expect(cloud.cloudRefusalNote({ message: "Forbidden", status: 403 })).toMatch(/היכנסו שוב/);
    expect(cloud.cloudRefusalNote({ message: "permission denied for table events", code: "42501" })).toBeTruthy();
    expect(cloud.cloudRefusalNote(new Error("Failed to fetch"))).toBeNull();
    expect(cloud.cloudRefusalNote({ message: "JWT expired", code: "PGRST301", status: 401 })).toBeNull();
    expect(cloud.cloudRefusalNote({ message: "event_quota:count", code: "P0001", status: 400 })).toBeNull();
    expect(cloud.cloudRefusalNote(null)).toBeNull();
  });
});

describe("a save the server always refuses (WORKPLAN 192 leftover)", () => {
  it("an update refused on permission is sent once, said once, and not re-sent every two minutes", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(1);
    expect(h.result.current.syncStatus).toBe("error");
    expect(h.result.current.syncNote).toMatch(/לא מאשר לשמור/);
    await tenMinutes();
    expect(cloud.updateCloudEvent, "re-sent a write the server refuses").toHaveBeenCalledTimes(1);
    // Nothing lost: the edit is on the device, still owed to the cloud.
    const a = h.result.current.events.find(e => e.id === "A");
    expect(a.venue).toBe("אולם");
    expect(a.version).not.toBe(a.syncedVersion);
    h.unmount();
    vi.useRealTimers();
  });

  it("a create refused on permission is not retried either", async () => {
    localStorage.setItem(userKey("u1"), JSON.stringify({ events: [ev("only-here")] }));
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle(); await settle();
    expect(cloud.createCloudEvent).toHaveBeenCalledTimes(1);
    expect(h.result.current.syncNote).toMatch(/לא מאשר לשמור/);
    await tenMinutes();
    expect(cloud.createCloudEvent).toHaveBeenCalledTimes(1);
    expect(h.result.current.events.map(e => e.id)).toEqual(["only-here"]);
    h.unmount();
    vi.useRealTimers();
  });

  it("is tried again once the account is entered again (the session lost and back)", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    let paused = false;
    const h = renderHook(() => useEvents({ id: "u1" }, { paused }));
    await settle();
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(1);
    paused = true; h.rerender(); await settle();
    paused = false; h.rerender(); await settle(); await settle();
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(2);
    h.unmount();
    vi.useRealTimers();
  });

  it("is tried again after signing out and in again — the advice the sentence gives", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    let user = { id: "u1" };
    const h = renderHook(() => useEvents(user));
    await settle();
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(1);
    expect(h.result.current.syncNote).toMatch(/צאו מהחשבון והיכנסו שוב/);
    user = null; h.rerender(); await settle();          // "צאו מהחשבון"
    // The edit is still owed in the account's own bucket (it is not cloud-backed).
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    user = { id: "u1" }; h.rerender(); await settle(); await settle();   // "והיכנסו שוב"
    expect(cloud.updateCloudEvent, "the event stayed refused after signing in again").toHaveBeenCalledTimes(2);
    h.unmount();
    vi.useRealTimers();
  });

  it("an ordinary failure is still retried on its own", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    cloud.updateCloudEvent.mockRejectedValueOnce(new Error("Failed to fetch"));
    cloud.updateCloudEvent.mockImplementationOnce(async (e) => e.syncedVersion + 1);
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(2);
    expect(h.result.current.syncStatus).toBe("synced");
    h.unmount();
    vi.useRealTimers();
  });
});
