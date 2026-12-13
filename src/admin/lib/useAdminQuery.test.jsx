// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "../../test/dom.js";

/* useAdminQuery (176, spec D9, §10.5): poll every 60 s while the tab is
 * visible, pause while hidden, catch up at once on return, never let an old
 * answer overwrite a newer one. */
vi.mock("../../lib/supabase.js", () => ({ supabase: null }));
const { useAdminQuery } = await import("./useAdminQuery.js");

let visibility = "visible";
beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});
afterEach(() => { vi.useRealTimers(); });

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
const setHidden = async (h) => { visibility = h ? "hidden" : "visible"; await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await flush(); };
const counter = () => { let n = 0; return { rpc: vi.fn(async () => ({ data: { n: ++n }, error: null, status: 200 })) }; };

describe("useAdminQuery", () => {
  it("loads once, then shows the data with updatedAt", async () => {
    const client = counter();
    const { result } = renderHook(() => useAdminQuery("admin_overview", {}, { client }));
    expect(result.current.loading).toBe(true);
    await flush();
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual({ n: 1 });
    expect(result.current.updatedAt).toBeInstanceOf(Date);
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it("polls every 60 seconds while visible", async () => {
    const client = counter();
    const { result } = renderHook(() => useAdminQuery("admin_overview", {}, { client }));
    await flush();
    await act(async () => { vi.advanceTimersByTime(60_000); }); await flush();
    await act(async () => { vi.advanceTimersByTime(60_000); }); await flush();
    expect(client.rpc).toHaveBeenCalledTimes(3);
    expect(result.current.data).toEqual({ n: 3 });
  });

  it("does not poll while the tab is hidden, and catches up at once when it returns", async () => {
    const client = counter();
    renderHook(() => useAdminQuery("admin_overview", {}, { client }));
    await flush();
    await setHidden(true);
    await act(async () => { vi.advanceTimersByTime(10 * 60_000); }); await flush();
    expect(client.rpc).toHaveBeenCalledTimes(1);
    await setHidden(false);
    expect(client.rpc).toHaveBeenCalledTimes(2);
    await act(async () => { vi.advanceTimersByTime(60_000); }); await flush();
    expect(client.rpc).toHaveBeenCalledTimes(3);
  });

  it("a short hide does not refetch on return (the data is still fresh)", async () => {
    const client = counter();
    renderHook(() => useAdminQuery("admin_overview", {}, { client }));
    await flush();
    await setHidden(true);
    await act(async () => { vi.advanceTimersByTime(5_000); });
    await setHidden(false);
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it("pollMs 0 fetches once and never polls", async () => {
    const client = counter();
    renderHook(() => useAdminQuery("admin_caps", {}, { client, pollMs: 0 }));
    await flush();
    await act(async () => { vi.advanceTimersByTime(10 * 60_000); }); await flush();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it("enabled:false fetches nothing and is not loading", async () => {
    const client = counter();
    const { result } = renderHook(() => useAdminQuery("admin_event_detail", { p_id: null }, { client, enabled: false }));
    await flush();
    expect(client.rpc).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
  });

  it("reload() fetches now and marks refreshing, keeping the old data meanwhile", async () => {
    let release;
    const client = { rpc: vi.fn()
      .mockResolvedValueOnce({ data: { v: 1 }, error: null })
      .mockImplementationOnce(() => new Promise(r => { release = () => r({ data: { v: 2 }, error: null }); })) };
    const { result } = renderHook(() => useAdminQuery("admin_overview", {}, { client, pollMs: 0 }));
    await flush();
    await act(async () => { result.current.reload(); }); await flush();
    expect(result.current.refreshing).toBe(true);
    expect(result.current.data).toEqual({ v: 1 });
    await act(async () => { release(); }); await flush();
    expect(result.current.refreshing).toBe(false);
    expect(result.current.data).toEqual({ v: 2 });
  });

  it("an error is kept with the previous data, and typed", async () => {
    const client = { rpc: vi.fn()
      .mockResolvedValueOnce({ data: { v: 1 }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "x" }, status: 404 }) };
    const { result } = renderHook(() => useAdminQuery("admin_overview", {}, { client, pollMs: 0 }));
    await flush();
    await act(async () => { result.current.reload(); }); await flush();
    expect(result.current.error.kind).toBe("notMigrated");
    expect(result.current.data).toEqual({ v: 1 });
  });

  it("an answer that arrives after a newer request is dropped", async () => {
    const resolvers = [];
    const client = { rpc: vi.fn(() => new Promise(r => resolvers.push(r))) };
    const { result, rerender } = renderHook(({ q }) => useAdminQuery("admin_list_users", { p_q: q }, { client, pollMs: 0 }), { initialProps: { q: "a" } });
    await flush();
    rerender({ q: "ab" });
    await flush();
    expect(client.rpc).toHaveBeenCalledTimes(2);
    await act(async () => { resolvers[1]({ data: { q: "ab" }, error: null }); }); await flush();
    await act(async () => { resolvers[0]({ data: { q: "a" }, error: null }); }); await flush();
    expect(result.current.data).toEqual({ q: "ab" });
  });

  it("an inline args object does not refetch on every render (compared by value)", async () => {
    const client = counter();
    const { rerender } = renderHook(() => useAdminQuery("admin_list_users", { p_filter: "all" }, { client, pollMs: 0 }));
    await flush();
    rerender(); rerender(); await flush();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it("stops polling when unmounted", async () => {
    const client = counter();
    const { unmount } = renderHook(() => useAdminQuery("admin_overview", {}, { client }));
    await flush();
    unmount();
    await act(async () => { vi.advanceTimersByTime(5 * 60_000); }); await flush();
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });
});
