// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { useSiteNotice, fetchSiteNotice, NOTICE_TIMEOUT_MS, NOTICE_IDLE_FALLBACK_MS } from "./useSiteNotice.js";
import { NOTICE_CACHE_KEY, NOTICE_CACHE_MS } from "../utils/siteNotice.js";

/* The customer app's reader of the owner's notice (176, spec night2 §6.2):
   after the first paint, one POST, 4 s, any failure is "no notice" — never an
   error report, never a console line. */

const NOTICE = { version: 2, kind: "warning", message: "עבודות תחזוקה הלילה", link_url: null, link_label: null, ends_at: null };

const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};

/** A supabase-like client whose rpc() returns a thenable builder with abortSignal(). */
function client(answer) {
  const calls = [];
  return {
    calls,
    rpc: vi.fn((name, args) => {
      calls.push({ name, args });
      const p = typeof answer === "function" ? answer() : answer;
      const b = { abortSignal: vi.fn(() => b), then: (res, rej) => Promise.resolve(p).then(res, rej) };
      return b;
    }),
  };
}

let errSpy;
beforeEach(() => {
  vi.useFakeTimers();
  errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  expect(errSpy).not.toHaveBeenCalled();
  errSpy.mockRestore();
});

const afterPaint = async (ms = NOTICE_IDLE_FALLBACK_MS) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe("useSiteNotice", () => {
  it("asks only after the first paint, by POST rpc (no {get:true}), with an abort signal", async () => {
    const c = client({ data: NOTICE, error: null });
    const st = memStore();
    const { result } = renderHook(() => useSiteNotice({ client: c, session: st }));
    expect(c.rpc).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
    await afterPaint();
    expect(c.calls).toEqual([{ name: "site_notice", args: undefined }]);
    expect(result.current).toMatchObject({ version: 2, kind: "warning", message: "עבודות תחזוקה הלילה" });
    expect(JSON.parse(st.m.get(NOTICE_CACHE_KEY)).data).toEqual(NOTICE);
  });

  it("a rejection is null, silently", async () => {
    const c = client(() => Promise.reject(new TypeError("Failed to fetch")));
    const { result } = renderHook(() => useSiteNotice({ client: c, session: memStore() }));
    await afterPaint();
    expect(result.current).toBeNull();
  });

  it("a server without the function (PGRST202) is null — and that answer is cached", async () => {
    const c = client({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const st = memStore();
    const { result } = renderHook(() => useSiteNotice({ client: c, session: st }));
    await afterPaint();
    expect(result.current).toBeNull();
    expect(JSON.parse(st.m.get(NOTICE_CACHE_KEY)).data).toBeNull();
  });

  it("a 500 is null and is NOT cached (asked again next time)", async () => {
    const c = client({ data: null, error: { code: "XX000", message: "boom" } });
    const st = memStore();
    renderHook(() => useSiteNotice({ client: c, session: st }));
    await afterPaint();
    expect(st.m.has(NOTICE_CACHE_KEY)).toBe(false);
  });

  it("a hang ends at the deadline as null", async () => {
    const c = client(() => new Promise(() => {}));
    const { result } = renderHook(() => useSiteNotice({ client: c, session: memStore() }));
    await afterPaint();
    await act(async () => { await vi.advanceTimersByTimeAsync(NOTICE_TIMEOUT_MS + 300); });
    expect(result.current).toBeNull();
  });

  it("a fresh cache is used at once and no call is made", async () => {
    const st = memStore();
    st.setItem(NOTICE_CACHE_KEY, JSON.stringify({ at: Date.now(), data: NOTICE }));
    const c = client({ data: null, error: null });
    const { result } = renderHook(() => useSiteNotice({ client: c, session: st }));
    expect(result.current?.version).toBe(2);
    await afterPaint();
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("an old cache is not shown, and a stale one is re-asked when the tab comes back", async () => {
    const st = memStore();
    st.setItem(NOTICE_CACHE_KEY, JSON.stringify({ at: Date.now() - NOTICE_CACHE_MS - 1, data: NOTICE }));
    const c = client({ data: null, error: null });
    const { result } = renderHook(() => useSiteNotice({ client: c, session: st }));
    expect(result.current).toBeNull();
    await afterPaint();
    expect(c.rpc).toHaveBeenCalledTimes(1);
    // Five minutes later the tab is shown again → one more ask.
    await act(async () => { await vi.advanceTimersByTimeAsync(NOTICE_CACHE_MS + 1); });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
    expect(c.rpc).toHaveBeenCalledTimes(2);
    // …but not while the cache is fresh.
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
    expect(c.rpc).toHaveBeenCalledTimes(2);
  });

  it("no client configured is null and no throw", async () => {
    const { result } = renderHook(() => useSiteNotice({ client: null, session: memStore() }));
    await afterPaint();
    expect(result.current).toBeNull();
  });

  it("storage that throws breaks nothing", async () => {
    const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); } };
    const c = client({ data: NOTICE, error: null });
    const { result } = renderHook(() => useSiteNotice({ client: c, session: throwing }));
    await afterPaint();
    expect(result.current?.kind).toBe("warning");
  });
});

describe("fetchSiteNotice never rejects", () => {
  it("a client whose rpc throws synchronously", async () => {
    await expect(fetchSiteNotice({ rpc() { throw new Error("x"); } })).resolves.toEqual({ ok: false, data: null });
  });
  it("a hang settles at the deadline even if the abort signal is ignored", async () => {
    const c = client(() => new Promise(() => {}));
    let settled = null;
    fetchSiteNotice(c, 1000).then((v) => { settled = v; });
    await vi.advanceTimersByTimeAsync(1000 + 300);
    expect(settled).toEqual({ ok: false, data: null });
    expect(c.rpc.mock.results[0].value.abortSignal).toHaveBeenCalledTimes(1);
  });
  it("no client", async () => {
    await expect(fetchSiteNotice(null)).resolves.toEqual({ ok: false, data: null });
  });
});
