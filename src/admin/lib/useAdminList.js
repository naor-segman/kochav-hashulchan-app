import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "./adminRpc.js";

/**
 * One server-paged admin list (WORKPLAN 176, spec D6 / D7 / §5.2).
 *
 *   const list = useAdminList("admin_list_users", { p_q, p_filter });
 *   list.rows · list.total · list.totalCapped · list.hasMore · list.loadMore()
 *
 * The list contract every admin_list_* function keeps:
 *   { rows, next_cursor, total, total_capped }
 * `total` is computed only for the first page (p_cursor null), as a count over
 * `limit 10001`; past 10,000 the server says total_capped and the footer says
 * "יותר מ־10,000". Keyset paging: "הצגת עוד 50" sends the server's own
 * next_cursor back, so a page never repeats or skips a row even when 1,000
 * rows share a timestamp (proved in qa/adminRpcSql.mjs).
 *
 * States, as the table renders them:
 *   status 'loading'  first page in flight, nothing to show yet
 *   status 'error'    first page failed (error.kind 'notMigrated' → the calm box)
 *   status 'ready'    rows (possibly none) are the answer to the CURRENT args
 *   refreshing        a new first page is in flight while older rows are shown
 *   loadingMore       "הצגת עוד" in flight
 *   moreError         "הצגת עוד" failed — the rows already shown stay (partial)
 *
 * Answers that arrive after the args changed are dropped (only the newest
 * request writes), the same rule useAdminQuery keeps.
 */
export const PAGE_SIZE = 50;

export function useAdminList(name, args = {}, { pageSize = PAGE_SIZE, enabled = true, client } = {}) {
  const key = JSON.stringify(args ?? {});
  const [state, setState] = useState({
    rows: [], next: null, total: null, totalCapped: false, summary: null,
    status: "loading", error: null, refreshing: false,
    loadingMore: false, moreError: null, updatedAt: null, forKey: null,
  });
  const seq = useRef(0);
  const live = useRef(true);
  const opts = client ? { client } : undefined;

  const loadFirst = useCallback(async () => {
    const mine = ++seq.current;
    await Promise.resolve();
    if (!live.current || mine !== seq.current) return;
    setState((s) => ({ ...s, refreshing: s.status !== "loading", moreError: null, loadingMore: false }));
    try {
      const data = await rpc(name, { ...JSON.parse(key), p_cursor: null, p_limit: pageSize }, opts);
      if (!live.current || mine !== seq.current) return;
      setState({
        rows: Array.isArray(data?.rows) ? data.rows : [],
        next: data?.next_cursor ?? null,
        total: typeof data?.total === "number" ? data.total : null,
        totalCapped: !!data?.total_capped,
        // A screen-specific extra some lists send with the FIRST page only
        // (admin_list_purchases: the live counts for the header line).
        summary: data?.summary ?? null,
        status: "ready", error: null, refreshing: false,
        loadingMore: false, moreError: null, updatedAt: new Date(), forKey: key,
      });
    } catch (error) {
      if (!live.current || mine !== seq.current) return;
      setState((s) => ({ ...s, status: s.forKey === key && s.status === "ready" ? "ready" : "error",
        error, refreshing: false, rows: s.forKey === key ? s.rows : [] }));
    }
    // `opts` is derived from `client` alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, key, pageSize, client]);

  useEffect(() => {
    live.current = true;
    if (enabled) loadFirst();
    return () => { live.current = false; };
  }, [loadFirst, enabled]);

  const loadMore = useCallback(async () => {
    const cursor = state.next;
    if (!cursor || state.loadingMore) return;
    const mine = seq.current;
    setState((s) => ({ ...s, loadingMore: true, moreError: null }));
    try {
      const data = await rpc(name, { ...JSON.parse(key), p_cursor: cursor, p_limit: pageSize }, opts);
      if (!live.current || mine !== seq.current) return;
      setState((s) => {
        const seen = new Set(s.rows.map((r) => r.id));
        const more = (Array.isArray(data?.rows) ? data.rows : []).filter((r) => !seen.has(r.id));
        return { ...s, rows: [...s.rows, ...more], next: data?.next_cursor ?? null, loadingMore: false };
      });
    } catch (error) {
      if (!live.current || mine !== seq.current) return;
      setState((s) => ({ ...s, loadingMore: false, moreError: error }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, key, pageSize, client, state.next, state.loadingMore]);

  // Rows from an older set of args are never presented as the answer to the
  // new one: while the new first page loads they are marked stale.
  const stale = state.forKey !== null && state.forKey !== key;
  return {
    rows: state.rows,
    total: stale ? null : state.total,
    totalCapped: stale ? false : state.totalCapped,
    summary: stale ? null : state.summary,
    hasMore: !!state.next && !stale,
    status: state.status,
    error: state.error,
    refreshing: state.refreshing || stale,
    loadingMore: state.loadingMore,
    moreError: state.moreError,
    updatedAt: state.updatedAt,
    loadMore,
    reload: loadFirst,
  };
}
