// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { STORAGE_KEY } from "../data/constants.js";

/* Owner 11.12: "אין סנכרון בין המחשב לטלפון באותו משתמש" — the computer showed
 * one event and the phone another, on one account. Production logs: a sign-out
 * on the phone (global by default) revoked the computer's session; the
 * computer slipped into signed-out mode; an event made there reached the cloud
 * only at the next sign-in. Two things in this hook made it worse:
 *   • an event of the account with no cloud row was uploaded only on its NEXT
 *     EDIT — one the host only looked at stayed on one device;
 *   • the account's events were read once per sign-in or page load — a phone
 *     left open never saw an event added on the computer. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return { ...actual,
    fetchCloudEvents: vi.fn(async () => server.map(e => ({ ...e }))),
    fetchCloudEvent: vi.fn(async (cloudId) => { const r = server.find(e => e.cloudId === cloudId); return r ? { ...r } : null; }),
    createCloudEvent: vi.fn(async (ev) => { server.push({ ...ev, cloudId: "c-" + ev.id, version: 1, syncedVersion: 1 }); return { cloudId: "c-" + ev.id, version: 1 }; }),
    updateCloudEvent: vi.fn(async (ev) => ev.syncedVersion + 1),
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

beforeEach(() => { localStorage.clear(); server = []; vi.clearAllMocks(); vi.useFakeTimers(); });

describe("one account, two devices (11.12)", () => {
  it("an event of the account with no cloud row is uploaded when the app loads — not only on its next edit", async () => {
    localStorage.setItem(userKey("u1"), JSON.stringify({ events: [ev("only-here")] }));
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle(); await settle();
    expect(cloud.createCloudEvent).toHaveBeenCalledTimes(1);
    expect(server.map(e => e.id)).toEqual(["only-here"]);
    expect(h.result.current.events.find(e => e.id === "only-here").cloudId).toBe("c-only-here");
    vi.useRealTimers();
  });

  it("back in the foreground, the phone reads the cloud again and shows the event added on the computer", async () => {
    server = [{ ...ev("A", { name: "החתונה", updatedAt: 2000 }), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    expect(h.result.current.events.map(e => e.id)).toEqual(["A"]);
    // The computer adds an event; the phone is in a pocket.
    server.push({ ...ev("B", { name: "החתונה של נאור וירדן", updatedAt: 3000 }), cloudId: "c-B", version: 1, syncedVersion: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(25000); });
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(50); });
    expect(h.result.current.events.map(e => e.id).sort()).toEqual(["A", "B"]);
    vi.useRealTimers();
  });

  it("does not re-read more than every 20 seconds", async () => {
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    const n = cloud.fetchCloudEvents.mock.calls.length;
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(50); });
    expect(cloud.fetchCloudEvents.mock.calls.length).toBe(n);
    await act(async () => { await vi.advanceTimersByTimeAsync(21000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(50); });
    expect(cloud.fetchCloudEvents.mock.calls.length).toBe(n + 1);
    h.unmount();
    vi.useRealTimers();
  });
});

describe("failures are retried on their own (audit PWA-02, SY-03, SY-07)", () => {
  it("a push that failed on broken wifi is sent again a few seconds later, with no new edit", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    cloud.updateCloudEvent.mockRejectedValueOnce(new Error("Failed to fetch"));
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(h.result.current.syncStatus).toBe("error");
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(2);
    expect(h.result.current.syncStatus).toBe("synced");
    const a = h.result.current.events.find(e => e.id === "A");
    expect(a.version).toBe(a.syncedVersion);
    h.unmount();
    vi.useRealTimers();
  });

  it("a first load that failed is retried, and says so meanwhile instead of looking empty", async () => {
    server = [{ ...ev("A", { name: "החתונה של דנה ויוסי" }), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    cloud.fetchCloudEvents.mockRejectedValueOnce(new Error("Failed to fetch"));
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    expect(h.result.current.loadFailed).toBe(true);
    expect(h.result.current.events).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    expect(h.result.current.loadFailed).toBe(false);
    expect(h.result.current.events.map(e => e.name)).toEqual(["החתונה של דנה ויוסי"]);
    h.unmount();
    vi.useRealTimers();
  });

  it("back in front within the 20 s window, what is owed is still sent", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    // An edit that is owed (version ahead) but has no debounce running.
    cloud.updateCloudEvent.mockRejectedValueOnce(new Error("Failed to fetch"));
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(50); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(2);
    h.unmount();
    vi.useRealTimers();
  });
});

describe("a conflict reads one row, not the account (audit G1-09)", () => {
  it("re-reads only the event that conflicted, merges, and pushes", async () => {
    server = [{ ...ev("A", { venue: "v0" }), cloudId: "c-A", version: 1, syncedVersion: 1 },
              { ...ev("B"), cloudId: "c-B", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    const before = cloud.fetchCloudEvents.mock.calls.length;
    // The other device renamed A meanwhile.
    server[0] = { ...server[0], name: "שם מהמחשב", version: 2, syncedVersion: 2, updatedAt: 5000 };
    cloud.updateCloudEvent.mockRejectedValueOnce(new cloud.CloudConflictError("c-A"));
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    await settle();
    expect(cloud.fetchCloudEvent).toHaveBeenCalledWith("c-A");
    expect(cloud.fetchCloudEvents.mock.calls.length).toBe(before);
    const a = h.result.current.events.find(e => e.id === "A");
    expect([a.name, a.venue]).toEqual(["שם מהמחשב", "אולם"]);
    expect(h.result.current.events.map(e => e.id).sort()).toEqual(["A", "B"]);
    h.unmount();
    vi.useRealTimers();
  });
});

describe("the host is told what the merge did behind their back (audit SY-09, G1-08)", () => {
  it("an event deleted on the other device: a sentence, not a silent jump to the start form", async () => {
    server = [{ ...ev("A", { name: "החתונה של דנה" }), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    expect(h.result.current.syncNotice).toBeNull();
    server = [];   // deleted on the computer
    await act(async () => { await vi.advanceTimersByTimeAsync(25000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(50); });
    expect(h.result.current.events).toEqual([]);
    expect(h.result.current.syncNotice.text).toBe('האירוע "החתונה של דנה" נמחק במכשיר אחר.');
    h.unmount();
    vi.useRealTimers();
  });
});

describe("retries back off, and an open app keeps reading (resync check, 11.12)", () => {
  it("a server that keeps refusing is asked at 5 s, 15 s, 60 s… — not every 5 s for ever", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    // Refused after a round trip, as a real server does — so the app renders
    // "syncing" in between, which is what restarted the old count.
    cloud.updateCloudEvent.mockImplementation(() => new Promise((_, rej) => setTimeout(() => rej(new Error("500")), 300)));
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    // Second by second, so React runs its effects between the attempts as a
    // browser would.
    for (let i = 0; i < 100; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    // The edit's own push, then retries 5 s, 15 s and 60 s apart — four in
    // 100 s. The bug sent one every 5 s: twenty.
    expect(cloud.updateCloudEvent.mock.calls.length).toBe(4);
    cloud.updateCloudEvent.mockReset();
    cloud.updateCloudEvent.mockImplementation(async (e) => e.syncedVersion + 1);
    h.unmount();
    vi.useRealTimers();
  });

  it("an app left open in front reads the cloud again every two minutes", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    const n = cloud.fetchCloudEvents.mock.calls.length;
    server[0] = { ...server[0], name: "שם מהטלפון", version: 2, syncedVersion: 2, updatedAt: 9000 };
    await act(async () => { await vi.advanceTimersByTimeAsync(121000); });
    expect(cloud.fetchCloudEvents.mock.calls.length).toBe(n + 1);
    expect(h.result.current.events[0].name).toBe("שם מהטלפון");
    h.unmount();
    vi.useRealTimers();
  });
});

describe("the session ended under the user (audit ACC-01)", () => {
  it("nothing is read or sent while paused — an unauthenticated read returns nothing and would look like 'all deleted'", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    const h = renderHook(({ paused }) => useEvents({ id: "u1" }, { paused }), { initialProps: { paused: false } });
    await settle();
    const reads = cloud.fetchCloudEvents.mock.calls.length;
    h.rerender({ paused: true });
    server = [];   // what RLS answers without a session
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(25000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(130000); });
    expect(cloud.fetchCloudEvents.mock.calls.length).toBe(reads);
    expect(cloud.updateCloudEvent).not.toHaveBeenCalled();
    expect(h.result.current.events.map(e => e.venue)).toEqual(["אולם"]);
    // Signed back in: what was done meanwhile is sent.
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }];
    h.rerender({ paused: false });
    await settle(); await settle();
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(1);
    expect(cloud.updateCloudEvent.mock.calls[0][0].venue).toBe("אולם");
    h.unmount();
    vi.useRealTimers();
  });
});

describe("a first read that never answers (resync check)", () => {
  it("counts as failed after 20 s, so the host is told instead of waiting minutes", async () => {
    cloud.fetchCloudEvents.mockImplementationOnce(() => new Promise(() => {}));
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    expect(h.result.current.loadFailed).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(20100); });
    expect(h.result.current.loadFailed).toBe(true);
    h.unmount();
    vi.useRealTimers();
  });
});

