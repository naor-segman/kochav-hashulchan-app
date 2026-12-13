import { useEffect, useRef, useState } from "react";
import { rpc } from "./adminRpc.js";

/* The state behind the top-bar search (AdminSearch.jsx, WORKPLAN 176): the
   words wait 300 ms, need 2 characters (the server ignores one), and only the
   latest request may land — an earlier, slower answer never overwrites the
   current words' result. */
export const SEARCH_DEBOUNCE_MS = 300;
export const SEARCH_MIN = 2;

/** The search state for `q`: idle | short | loading | done | error. */
export function useAdminSearch(q) {
  const [res, setRes] = useState({ status: "idle", q: "", data: null, error: null });
  const seq = useRef(0);
  const term = q.trim();
  useEffect(() => {
    const my = ++seq.current;
    if (term.length < SEARCH_MIN) return undefined;
    const t = setTimeout(() => {
      setRes((r) => ({ ...r, status: "loading", q: term }));
      rpc("admin_search", { p_q: term }).then(
        (data) => { if (my === seq.current) setRes({ status: "done", q: term, data: data ?? { users: [], events: [] }, error: null }); },
        (error) => { if (my === seq.current) setRes({ status: "error", q: term, data: null, error }); },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [term]);
  if (term.length === 0) return { status: "idle", q: "", data: null, error: null };
  if (term.length < SEARCH_MIN) return { status: "short", q: term, data: null, error: null };
  // A new term whose request has not started yet still shows "מחפשים…",
  // never the previous term's answer under the new words.
  if (res.q !== term) return { status: "loading", q: term, data: null, error: null };
  return res;
}

