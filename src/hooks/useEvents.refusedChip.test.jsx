// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { renderHook, act, render } from "../test/dom.js";
import { eventSaveState } from "../utils/saveState.js";

/* WORKPLAN 192, two leftovers of the sync round (13.12):
 *
 * (a) Event A's save was refused on permission (not sent again, by design);
 *     then event B saved fine. The account status went SYNCED, and A's header
 *     chip said "ממתין לשמירה — … יישמרו בעוד רגע", which is false: A is on
 *     this device only until the account is entered again.
 * (b) A server ceiling (event_quota) was re-sent on every two-minute re-read
 *     and every return to the app — right, a count limit clears after a
 *     delete — and TOASTED on each one. Now: retried, said once, said again
 *     only when something changed (an edit of that event, an event deleted). */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
let createImpl, updateImpl;
const refused = () => Object.assign(new Error("new row violates row-level security policy for table \"events\""),
  { code: "42501", details: null, hint: null, status: 403 });
const quota = () => Object.assign(new Error("event_quota:count — at most 500 events per account"), { code: "P0001", hint: "x" });
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return { ...actual,
    fetchCloudEvents: vi.fn(async () => server.map(e => ({ ...e }))),
    fetchCloudEvent: vi.fn(async () => null),
    createCloudEvent: vi.fn((...a) => createImpl(...a)),
    updateCloudEvent: vi.fn((...a) => updateImpl(...a)),
    deleteCloudEvent: vi.fn(async (cloudId) => { server = server.filter(e => e.cloudId !== cloudId); }),
  };
});
let auth;
vi.mock("../hooks/useAuth.js", async (orig) => ({ ...(await orig()), useAuth: () => auth }));
const cloud = await import("../utils/cloudSync.js");
const { useEvents } = await import("./useEvents.js");
const { useSyncErrorToast } = await import("./useSyncErrorToast.js");
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("../components/layout/Shell.jsx")).default;

const TOKENS = { rsvp: "t-r", invite: "t-i", gift: "t-g", album: "t-a", hostess: "t-h", collab: "t-c" };
const ev = (id, over = {}) => ({ id, name: "אירוע " + id, type: "חתונה", date: "2027-06-01", guests: [], tables: [], seating: {},
  constraints: [], tokens: { ...TOKENS }, createdAt: 1000, updatedAt: 1000, version: 1, cloudId: null, ...over });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });
const visible = () => Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
const tenMinutes = async () => {
  visible();
  for (let i = 0; i < 20; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(10); });
  }
};

beforeEach(() => {
  localStorage.clear(); server = []; vi.clearAllMocks(); vi.useFakeTimers();
  createImpl = async () => ({ cloudId: "c-new", version: 1 });
  updateImpl = async (e) => (e.syncedVersion ?? 0) + 1;
  auth = { user: { id: "u1", email: "dana@example.com" }, loading: false, sessionLost: false, cloudPaused: false };
});

describe("(a) a refused event keeps saying it is on this device only", () => {
  it("after ANOTHER event saves fine, the refused one is not 'ממתין לשמירה… בעוד רגע'", async () => {
    server = [{ ...ev("A"), cloudId: "c-A", version: 1, syncedVersion: 1 }, { ...ev("B"), cloudId: "c-B", version: 1, syncedVersion: 1 }];
    updateImpl = async (e) => { if (e.cloudId === "c-A") throw refused(); return (e.syncedVersion ?? 0) + 1; };
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    act(() => { h.result.current.patchEventById("A", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(h.result.current.syncStatus).toBe("error");
    act(() => { h.result.current.patchEventById("B", { venue: "גן" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(h.result.current.syncStatus).toBe("synced");          // B's save
    expect(h.result.current.refusedIds).toEqual(["A"]);

    const A = h.result.current.events.find(e => e.id === "A");
    const B = h.result.current.events.find(e => e.id === "B");
    const chipOf = (e) => eventSaveState({ signedIn: true, syncStatus: h.result.current.syncStatus,
      refused: h.result.current.refusedIds.includes(e.id), event: e });
    expect(chipOf(A).key).toBe("error");
    expect(chipOf(A).label).toMatch(/רק במכשיר הזה/);
    expect(chipOf(A).label).not.toMatch(/בעוד רגע/);
    expect(chipOf(B).key).toBe("synced");
    h.unmount();
    vi.useRealTimers();
  });

  it("the header chip draws it — even while another event's write is in flight", () => {
    const A = { ...ev("A"), cloudId: "c-A", version: 2, syncedVersion: 1 };
    for (const syncStatus of ["synced", "syncing"]) {
      const { unmount } = render(<MemoryRouter><Shell screen="guests" activeEvent={A} go={vi.fn()} syncStatus={syncStatus} saveRefused showToast={vi.fn()}><p /></Shell></MemoryRouter>);
      const chip = document.querySelector("header [data-save]");
      expect(chip.dataset.save).toBe("error");
      expect(chip.getAttribute("aria-label")).toMatch(/רק במכשיר הזה/);
      unmount();
    }
    vi.useRealTimers();
  });
});

describe("(b) a server ceiling is retried, and said once", () => {
  const mount = () => {
    const toast = vi.fn();
    const h = renderHook(() => {
      const r = useEvents({ id: "u1" });
      useSyncErrorToast(r.syncStatus, r.syncNote, r.syncErrorSaid, toast);
      return r;
    });
    return { h, toast };
  };
  const quotaToasts = (toast) => toast.mock.calls.filter(([t]) => /מספר האירועים המרבי/.test(t)).length;

  it("re-reads and returns to the app retry it without toasting again; an edit says it again", async () => {
    // Answered a moment later, as a network does: "שומרים…" renders between.
    createImpl = () => new Promise((_, rej) => setTimeout(() => rej(quota()), 200));
    server = [{ ...ev("old"), cloudId: "c-old", version: 1, syncedVersion: 1 }];
    const { h, toast } = mount();
    await settle();
    act(() => { h.result.current.addEvent(ev("E", { name: "האירוע ה-501" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(h.result.current.syncStatus).toBe("error");
    expect(quotaToasts(toast)).toBe(1);

    await tenMinutes();
    expect(cloud.createCloudEvent.mock.calls.length, "still retried — a count limit can clear").toBeGreaterThan(2);
    expect(quotaToasts(toast), "toasted again on a retry that changed nothing").toBe(1);

    // The host edits the refused event: told again, once.
    act(() => { h.result.current.patchEventById("E", { venue: "אולם" }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(quotaToasts(toast)).toBe(2);
    await tenMinutes();
    expect(quotaToasts(toast)).toBe(2);

    // Another event deleted — the count dropped, and the next refusal is news.
    act(() => { h.result.current.removeEvent("old"); });
    await tenMinutes();
    expect(h.result.current.events.map(e => e.id)).toEqual(["E"]);
    expect(quotaToasts(toast)).toBe(3);

    // …and once the ceiling clears, it goes up.
    createImpl = async (e) => { server = [...server, { ...e, cloudId: "c-E", version: 1, syncedVersion: 1 }]; return { cloudId: "c-E", version: 1 }; };
    await tenMinutes();
    expect(h.result.current.events.find(e => e.id === "E").cloudId).toBe("c-E");
    expect(h.result.current.syncStatus).toBe("synced");
    h.unmount();
    vi.useRealTimers();
  });
});
