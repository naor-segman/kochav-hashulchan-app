// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { STORAGE_KEY } from "../data/constants.js";

/* WORKPLAN 192, a leftover of the sync round: account A has edits not yet in
 * the cloud, A's session is lost (the account kept on screen, the cloud
 * paused — ACC-01), and account B signs in on the same device. A's edits stay
 * in A's bucket on this device — nothing is lost — but they are sent only when
 * A signs in here again, and nobody was told. Now B's sign-in says so once,
 * without naming A, and A's bucket is left exactly as it was. Nothing of A's goes to
 * B's account. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return { ...actual,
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
const A = { id: "uA", email: "dana@example.com" };
const B = { id: "uB", email: "yossi@example.com" };

beforeEach(() => { localStorage.clear(); server = []; vi.clearAllMocks(); vi.useFakeTimers(); });

describe("another account signs in over one with unsent edits (WORKPLAN 192 leftover)", () => {
  it("says so once, without naming the account, and leaves its edits on the device", async () => {
    localStorage.setItem(userKey("uA"), JSON.stringify({ events: [
      ev("synced", { cloudId: "c-synced", version: 3, syncedVersion: 3 }),
      ev("edited", { cloudId: "c-edited", version: 4, syncedVersion: 3, venue: "אולם חדש" }),
    ] }));
    let user = A, paused = true;          // A's session was lost — the account kept on screen
    const h = renderHook(() => useEvents(user, { paused }));
    await settle();
    expect(h.result.current.syncNotice).toBeNull();
    user = B; paused = false;             // B signs in on this device
    h.rerender(); await settle(); await settle();
    const text = h.result.current.syncNotice?.text || "";
    expect(text, "no word to anyone").toMatch(/בחשבון הקודם/);
    // Not WHICH account: on a shared or borrowed device (33d) that would show
    // the next person A's email and that A has unsent events here.
    expect(text, "showed the previous account's email to the next one").not.toMatch(/dana|@/);
    expect(text).toMatch(/אירוע אחד/);
    expect(text).toMatch(/היכנסו שוב/);
    // A's unsent edit is still in A's bucket, untouched.
    const kept = JSON.parse(localStorage.getItem(userKey("uA"))).events.find(e => e.id === "edited");
    expect([kept.venue, kept.version, kept.syncedVersion]).toEqual(["אולם חדש", 4, 3]);
    // And none of A's events was written to B's account.
    for (const call of [...cloud.createCloudEvent.mock.calls, ...cloud.updateCloudEvent.mock.calls]) {
      expect(call[1]).not.toBe("uB");
    }
    // Once: nothing new is said on later renders or reads.
    const at = h.result.current.syncNotice.at;
    await act(async () => { await vi.advanceTimersByTimeAsync(130000); });
    expect(h.result.current.syncNotice.at).toBe(at);
    h.unmount();
    vi.useRealTimers();
  });

  it("an edit of A's still waiting to be sent is not sent under B", async () => {
    server = [{ ...ev("a1"), cloudId: "c-a1", version: 1, syncedVersion: 1 }];
    let user = A, paused = false;
    const h = renderHook(() => useEvents(user, { paused }));
    await settle();
    act(() => { h.result.current.patchEventById("a1", { venue: "אולם" }); });   // the 1.5 s debounce is running
    server = [];
    user = B;
    h.rerender(); await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(cloud.updateCloudEvent.mock.calls.filter(c => c[1] === "uB")).toEqual([]);
    expect(h.result.current.syncNotice?.text || "").toMatch(/בחשבון הקודם/);
    h.unmount();
    vi.useRealTimers();
  });

  it("B signing in a moment after an edit of A's (lost session) sends none of A's events to B", async () => {
    localStorage.setItem(userKey("uA"), JSON.stringify({ events: [
      ev("a-draft"),                                                      // never reached the cloud
      ev("a-edited", { cloudId: "c-a-edited", version: 2, syncedVersion: 1 }),
    ] }));
    let user = A, paused = true;
    const h = renderHook(() => useEvents(user, { paused }));
    await settle();
    act(() => { h.result.current.patchEventById("a-edited", { venue: "אולם" }); });
    user = B; paused = false;            // within the 1.5 s debounce
    h.rerender(); await settle(); await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    const toB = [...cloud.createCloudEvent.mock.calls, ...cloud.updateCloudEvent.mock.calls]
      .filter(c => c[1] === "uB").map(c => c[0].id);
    expect(toB, "A's events sent under B's account").toEqual([]);
    h.unmount();
    vi.useRealTimers();
  });

  it("says nothing when everything of A's is in the cloud", async () => {
    localStorage.setItem(userKey("uA"), JSON.stringify({ events: [ev("synced", { cloudId: "c-synced", version: 3, syncedVersion: 3 })] }));
    let user = A;
    const h = renderHook(() => useEvents(user, { paused: true }));
    await settle();
    user = B; h.rerender(); await settle();
    expect(h.result.current.syncNotice).toBeNull();
    h.unmount();
    vi.useRealTimers();
  });

  it("and nothing on an ordinary sign-in, with nobody before", async () => {
    let user = null;
    const h = renderHook(() => useEvents(user));
    await settle();
    user = B; h.rerender(); await settle();
    expect(h.result.current.syncNotice).toBeNull();
    h.unmount();
    vi.useRealTimers();
  });
});
