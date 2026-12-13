import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "./adminRpc.js";

/**
 * Read one admin RPC, keep it fresh while someone is looking (WORKPLAN 176,
 * spec D9 and §6.1).
 *
 *   const { data, error, loading, refreshing, updatedAt, reload } =
 *     useAdminQuery("admin_overview", {}, { pollMs: 60_000 });
 *
 * Polling, not Realtime: `events` churns with every host's 1.5 s debounced
 * sync, so a Realtime channel would cost the customers; one admin polling is
 * about one query a minute. The poll PAUSES while the tab is hidden and, when
 * it becomes visible again, refetches at once if the data is older than the
 * interval — so a tab left open overnight costs nothing, and coming back to it
 * shows today's numbers.
 *
 *   loading     true until the first answer (or error) arrives
 *   refreshing  true while a later fetch (poll, reload) is in flight
 *   error       the AdminRpcError of the LAST fetch; the previous data stays
 *   updatedAt   Date of the last successful answer ("עודכן לפני X")
 *
 * Answers that arrive out of order are dropped: only the newest request may
 * write. `args` are compared by value (JSON), so an inline object is fine.
 * `enabled: false` fetches nothing (a screen waiting for an id).
 */
export function useAdminQuery(name, args = {}, { pollMs = 60_000, enabled = true, client } = {}) {
  const key = JSON.stringify(args ?? {});
  const [state, setState] = useState({ data: undefined, error: null, refreshing: false, updatedAt: null });
  const seq = useRef(0);
  const lastOk = useRef(0);
  const live = useRef(true);

  const run = useCallback(async () => {
    const mine = ++seq.current;
    // After a microtask, so no setState runs synchronously inside an effect.
    await Promise.resolve();
    if (!live.current || mine !== seq.current) return;
    setState((s) => ({ ...s, refreshing: s.updatedAt !== null || s.error !== null }));
    try {
      const data = await rpc(name, JSON.parse(key), client ? { client } : undefined);
      if (!live.current || mine !== seq.current) return;
      lastOk.current = Date.now();
      setState({ data, error: null, refreshing: false, updatedAt: new Date(lastOk.current) });
    } catch (error) {
      if (!live.current || mine !== seq.current) return;
      setState((s) => ({ ...s, error, refreshing: false }));
    }
  }, [name, key, client]);

  useEffect(() => {
    live.current = true;
    if (!enabled) return () => { live.current = false; };
    run();
    let timer = null;
    const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    const schedule = () => {
      clearInterval(timer);
      timer = null;
      if (pollMs > 0 && !hidden()) timer = setInterval(() => { if (!hidden()) run(); }, pollMs);
    };
    const onVisibility = () => {
      if (hidden()) { clearInterval(timer); timer = null; return; }
      if (pollMs > 0 && Date.now() - lastOk.current >= pollMs) run();
      schedule();
    };
    schedule();
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    return () => {
      live.current = false;
      clearInterval(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [run, enabled, pollMs]);

  const loading = !!enabled && state.updatedAt === null && state.error === null;
  return { ...state, loading, reload: run };
}
