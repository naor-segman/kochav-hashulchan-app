// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { STORAGE_KEY } from "../data/constants.js";

/* Another tab of this browser signs a different account in (B) while this tab
 * still shows A (review 13.12). supabase-js reads the token from storage on
 * every request, so until this tab hears about it — the cross-tab message, or
 * the next time the tab is shown — A's writes go out with B's token. The
 * server refuses them (row-level security), and B was then told "the server
 * refuses to save this event… sign out and in", about an event of A's, and
 * that refusal could replace B's one-time note. Worse, a re-read in that
 * window comes back empty (B cannot see A's rows) and looked like every event
 * of A's deleted on another device. Now: nothing of A's is sent with B's
 * session, a refusal is not blamed on the server, A's events are not dropped,
 * and what is said is the true sentence — once. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
let stored = null;                    // whose session is in storage (another tab may change it)
const refused = () => Object.assign(new Error("new row violates row-level security policy"), { code: "42501", status: 403 });
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return { ...actual,
    storedSessionUserId: vi.fn(() => stored),
    fetchCloudEvents: vi.fn(async () => server.map(e => ({ ...e }))),
    fetchCloudEvent: vi.fn(async () => null),
    createCloudEvent: vi.fn(async (ev) => ({ cloudId: "c-" + ev.id, version: 1 })),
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
const row = (id) => ({ ...ev(id), cloudId: "c-" + id, version: 1, syncedVersion: 1 });
const A = { id: "uA", email: "dana@example.com" };

beforeEach(() => { localStorage.clear(); server = []; stored = null; vi.clearAllMocks(); vi.useFakeTimers(); });

describe("another tab signs a different account in (WORKPLAN 192, review 13.12)", () => {
  it("an edit of A's is not sent with B's session, and the sentence says what happened", async () => {
    server = [row("a1")];
    stored = "uA";
    const h = renderHook(() => useEvents(A));
    await settle();
    stored = "uB";                                        // the other tab signed B in
    act(() => { h.result.current.patchEventById("a1", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(cloud.updateCloudEvent, "sent A's event with B's session").not.toHaveBeenCalled();
    expect(h.result.current.syncNote).toBeNull();
    expect(h.result.current.syncNotice?.text || "").toMatch(/בלשונית אחרת/);
    const a = h.result.current.events.find(e => e.id === "a1");
    expect(a.venue).toBe("אולם");                          // kept, still owed
    h.unmount(); vi.useRealTimers();
  });

  it("a new event of A's is not created with B's session either", async () => {
    stored = "uB";
    const h = renderHook(() => useEvents(A));
    await settle();
    act(() => { h.result.current.addEvent(ev("fresh")); });
    await settle();
    expect(cloud.createCloudEvent).not.toHaveBeenCalled();
    expect(h.result.current.events.map(e => e.id)).toEqual(["fresh"]);
    h.unmount(); vi.useRealTimers();
  });

  it("a write already out when the session changed: refused, but not blamed on the server, and sent later", async () => {
    server = [row("a1")];
    stored = "uA";
    const h = renderHook(() => useEvents(A));
    await settle();
    cloud.updateCloudEvent.mockImplementationOnce(async () => { stored = "uB"; throw refused(); });
    act(() => { h.result.current.patchEventById("a1", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(1);
    expect(h.result.current.syncNote, "told the server refuses A's event").toBeNull();
    expect(h.result.current.syncNotice?.text || "").toMatch(/בלשונית אחרת/);
    // Not marked refused: back on A's session (the other tab signed out), it goes.
    stored = "uA";
    await act(async () => { window.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(50); });
    expect(cloud.updateCloudEvent).toHaveBeenCalledTimes(2);
    h.unmount(); vi.useRealTimers();
  });

  it("A's refusal landing after B is on screen says nothing to B", async () => {
    server = [row("a1")];
    let user = A;
    const h = renderHook(() => useEvents(user));
    await settle();
    let reject;
    cloud.updateCloudEvent.mockImplementationOnce(() => new Promise((_, rej) => { reject = rej; }));
    act(() => { h.result.current.patchEventById("a1", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });   // A's push is out
    server = [];
    user = { id: "uB", email: "yossi@example.com" };                        // B, by an emailed link
    h.rerender(); await settle(); await settle();
    const bNote = h.result.current.syncNotice;
    expect(bNote?.text || "").toMatch(/בחשבון הקודם/);
    await act(async () => { reject(refused()); await vi.advanceTimersByTimeAsync(50); });
    expect(h.result.current.syncNote, "B told about A's refusal").toBeNull();
    expect(h.result.current.syncStatus).not.toBe("error");
    expect(h.result.current.syncNotice).toBe(bNote);
    h.unmount(); vi.useRealTimers();
  });

  it("a re-read in that window is not taken as every event deleted", async () => {
    server = [row("a1"), row("a2")];
    stored = "uA";
    const h = renderHook(() => useEvents(A));
    await settle();
    // B's session sees none of A's rows: the read comes back empty.
    cloud.fetchCloudEvents.mockImplementationOnce(async () => { stored = "uB"; return []; });
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(21000); });
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(50); });
    expect(cloud.fetchCloudEvents).toHaveBeenCalledTimes(2);
    expect(h.result.current.events.map(e => e.id).sort(), "A's events dropped").toEqual(["a1", "a2"]);
    expect(h.result.current.syncNotice?.text || "").not.toMatch(/נמחק/);
    expect(JSON.parse(localStorage.getItem(userKey("uA"))).events.map(e => e.id).sort()).toEqual(["a1", "a2"]);
    h.unmount(); vi.useRealTimers();
  });

  it("says it once, not on every edit", async () => {
    server = [row("a1")];
    stored = "uB";
    const h = renderHook(() => useEvents(A));
    await settle();
    act(() => { h.result.current.patchEventById("a1", { venue: "1" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    const first = h.result.current.syncNotice;
    expect(first?.text || "").toMatch(/בלשונית אחרת/);
    act(() => { h.result.current.patchEventById("a1", { venue: "2" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(h.result.current.syncNotice).toBe(first);
    h.unmount(); vi.useRealTimers();
  });
});
