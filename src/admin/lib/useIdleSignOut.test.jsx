// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "../../test/dom.js";
import { useIdleSignOut, markAdminActive, IDLE_MS, IDLE_KEY } from "./useIdleSignOut.js";

/* 8 hours without interaction → sign out (spec §4.17, §9.9). */
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-13T08:00:00Z")); localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); });

describe("useIdleSignOut", () => {
  it("fires after 8 hours of nothing, not before", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleSignOut(onIdle));
    act(() => { vi.advanceTimersByTime(IDLE_MS - 60_000); });
    expect(onIdle).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
  it("any interaction restarts the clock", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleSignOut(onIdle));
    act(() => { vi.advanceTimersByTime(7 * 3600e3); });
    act(() => { window.dispatchEvent(new Event("keydown")); });
    act(() => { vi.advanceTimersByTime(7 * 3600e3); });
    expect(onIdle).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(3600e3 + 60_000); });
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
  it("a tab opened after a night away signs out at once (the clock is shared)", () => {
    localStorage.setItem(IDLE_KEY, String(Date.now() - IDLE_MS - 1000));
    const onIdle = vi.fn();
    renderHook(() => useIdleSignOut(onIdle));
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
  it("activity in ANOTHER tab keeps this one signed in", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleSignOut(onIdle));
    act(() => { vi.advanceTimersByTime(7 * 3600e3); });
    localStorage.setItem(IDLE_KEY, String(Date.now()));
    act(() => { vi.advanceTimersByTime(2 * 3600e3); });
    expect(onIdle).not.toHaveBeenCalled();
  });
  it("a fresh sign-in is not undone by yesterday's timestamp", () => {
    localStorage.setItem(IDLE_KEY, String(Date.now() - 2 * IDLE_MS));
    markAdminActive();
    const onIdle = vi.fn();
    renderHook(() => useIdleSignOut(onIdle));
    expect(onIdle).not.toHaveBeenCalled();
  });
  it("disabled → nothing", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleSignOut(onIdle, { enabled: false }));
    act(() => { vi.advanceTimersByTime(IDLE_MS * 2); });
    expect(onIdle).not.toHaveBeenCalled();
  });
});
