// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { useGuestRetry } from "./useGuestRetry.js";

/* 192 G-12: a server that answers 500 never fires 'online', so an unreachable
 * guest page also retries on a timer — and only while it is unreachable. */
afterEach(() => vi.useRealTimers());

describe("useGuestRetry", () => {
  it("retries every interval and on 'online' while active, never while not", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ active }) => useGuestRetry(active, 15_000), { initialProps: { active: false } });
    act(() => { vi.advanceTimersByTime(60_000); window.dispatchEvent(new Event("online")); });
    expect(result.current[0]).toBe(0);
    rerender({ active: true });
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(result.current[0]).toBe(1);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(result.current[0]).toBe(2);
    act(() => { result.current[1](); });
    expect(result.current[0]).toBe(3);
    rerender({ active: false });
    act(() => { vi.advanceTimersByTime(60_000); window.dispatchEvent(new Event("online")); });
    expect(result.current[0]).toBe(3);
  });
});
