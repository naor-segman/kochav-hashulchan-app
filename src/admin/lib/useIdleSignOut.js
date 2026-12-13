import { useEffect, useRef } from "react";

/**
 * Sign out after 8 hours with no interaction (spec §4.17, §9.9).
 *
 * The last interaction is kept in localStorage, so two tabs of the panel
 * share one clock: working in one tab keeps the other signed in, and a tab
 * left open overnight signs out even if it was never touched. Checked once a
 * minute and whenever the tab becomes visible again (a laptop waking up does
 * not run timers it missed).
 */
export const IDLE_MS = 8 * 60 * 60 * 1000;
export const IDLE_KEY = "unica-admin-last-activity";
const EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"];

function readLast() {
  try { const v = Number(localStorage.getItem(IDLE_KEY)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}
function writeLast(t) {
  try { localStorage.setItem(IDLE_KEY, String(t)); } catch { /* private mode: the in-memory clock still runs */ }
}

/** Call on a successful sign-in: yesterday's last activity must not sign out a fresh login. */
export function markAdminActive(t = Date.now()) { writeLast(t); }

export function useIdleSignOut(onIdle, { enabled = true, idleMs = IDLE_MS, checkMs = 60_000 } = {}) {
  const last = useRef(0);
  const fired = useRef(false);
  const cb = useRef(onIdle);
  useEffect(() => { cb.current = onIdle; }, [onIdle]);

  useEffect(() => {
    if (!enabled) return undefined;
    fired.current = false;
    const stored = readLast();
    last.current = stored ?? Date.now();
    if (!stored) writeLast(last.current);

    const check = () => {
      if (fired.current) return;
      const shared = readLast();
      if (shared && shared > last.current) last.current = shared;
      if (Date.now() - last.current >= idleMs) { fired.current = true; cb.current?.(); }
    };
    let lastWrite = 0;
    const touch = () => {
      const t = Date.now();
      last.current = t;
      if (t - lastWrite > 15_000) { lastWrite = t; writeLast(t); }
    };
    check();
    const timer = setInterval(check, checkMs);
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(timer);
      EVENTS.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [enabled, idleMs, checkMs]);
}
