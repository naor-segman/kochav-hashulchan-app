// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";

/* WORKPLAN 192, a leftover of the sync round: a cloud read that hung was only
 * COUNTED as failed after 20 s — the request itself stayed open (up to the
 * client's 60 s deadline) while the retry 5 s later opened another, and so on.
 * Now the request is aborted at the deadline, and a re-read is not started
 * while one is still out. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
const hangs = (signals) => (_uid, opts) => new Promise((_res, rej) => {
  signals.push(opts?.signal);
  opts?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
});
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
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });

beforeEach(() => { localStorage.clear(); server = []; vi.clearAllMocks(); vi.useFakeTimers(); });

describe("a cloud read that hangs (WORKPLAN 192 leftover)", () => {
  it("the first read is aborted at its 20 s deadline, not just counted as failed", async () => {
    const signals = [];
    cloud.fetchCloudEvents.mockImplementationOnce(hangs(signals));
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    expect(signals).toHaveLength(1);
    expect(signals[0], "the read was given no way to be cancelled").toBeInstanceOf(AbortSignal);
    expect(signals[0].aborted).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(20100); });
    expect(h.result.current.loadFailed).toBe(true);
    expect(signals[0].aborted, "still open after the deadline").toBe(true);
    h.unmount();
    vi.useRealTimers();
  });

  it("a re-read is not started while the last one is still out", async () => {
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    const n = cloud.fetchCloudEvents.mock.calls.length;
    cloud.fetchCloudEvents.mockImplementation(() => new Promise(() => {}));   // the venue wifi
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    for (let i = 0; i < 6; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(21000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(10); });
    }
    expect(cloud.fetchCloudEvents.mock.calls.length, "reads piled up").toBe(n + 1);
    h.unmount();
    vi.useRealTimers();
  });

  it("once the read is back, the next one goes out as before", async () => {
    const h = renderHook(() => useEvents({ id: "u1" }));
    await settle();
    const n = cloud.fetchCloudEvents.mock.calls.length;
    let answer;
    cloud.fetchCloudEvents.mockImplementationOnce(() => new Promise((res) => { answer = res; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(21000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(10); });
    expect(cloud.fetchCloudEvents.mock.calls.length).toBe(n + 1);
    await act(async () => { answer([]); await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(21000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(10); });
    expect(cloud.fetchCloudEvents.mock.calls.length).toBe(n + 2);
    h.unmount();
    vi.useRealTimers();
  });
});
