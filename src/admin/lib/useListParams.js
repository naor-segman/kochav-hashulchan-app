import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * A list screen's search, chips, sort and filters, kept in the URL
 * (WORKPLAN 176, spec D6): a filtered view can be bookmarked, sent, and
 * survives a refresh; "back" undoes a filter change. The loaded depth ("הצגת
 * עוד" three times) is deliberately NOT in the URL (spec D6, accepted).
 *
 *   const [params, set] = useListParams({ q: "", f: "all", sort: "created" });
 *   params.f           → the value, or its default
 *   set({ f: "week" }) → writes the URL (a default value is removed from it)
 *
 * replace: a keystroke in the search box must not leave a history entry per
 * letter; chips and sorts are pushed so "back" walks them.
 */
export function useListParams(defaults) {
  const [search, setSearch] = useSearchParams();
  const defaultsKey = JSON.stringify(defaults);

  const params = useMemo(() => {
    const d = JSON.parse(defaultsKey);
    const out = {};
    for (const k of Object.keys(d)) out[k] = search.get(k) ?? d[k];
    return out;
  }, [search, defaultsKey]);

  const set = useCallback((patch, { replace = false } = {}) => {
    const d = JSON.parse(defaultsKey);
    setSearch((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === "" || v === d[k]) next.delete(k);
        else next.set(k, String(v));
      }
      return next;
    }, { replace });
  }, [setSearch, defaultsKey]);

  /** True when anything other than the defaults is applied (for "filtered-empty"). */
  const filtered = useMemo(() => {
    const d = JSON.parse(defaultsKey);
    return Object.keys(d).some((k) => k !== "sort" && params[k] !== d[k]);
  }, [params, defaultsKey]);

  return [params, set, filtered];
}

/** Search text below this length is not sent (spec D8: one character matches everything). */
export const MIN_QUERY = 2;
export const SEARCH_DEBOUNCE_MS = 300;

/** What the server receives for a typed query: trimmed, or "" when too short. */
export function effectiveQuery(raw) {
  const q = String(raw ?? "").trim();
  return q.length >= MIN_QUERY ? q : "";
}
