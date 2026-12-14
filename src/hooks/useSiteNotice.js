import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase.js";
import { parseNotice, readNoticeCache, writeNoticeCache, safeSession } from "../utils/siteNotice.js";

/**
 * The owner's site-wide notice, for the customer app (WORKPLAN 176, spec
 * night2 §6.2). Returns the parsed notice or null.
 *
 * It must never cost the customer anything:
 *   - it asks AFTER the first paint (requestIdleCallback, or 1.5 s), so the
 *     first screen never waits for it;
 *   - one POST to `site_notice` (never a GET, which the service worker could
 *     cache), cut off after 4 s;
 *   - ANY failure — offline, a timeout, a 500, a server that does not have the
 *     function yet (PGRST202) — is simply "no notice": no error report, no
 *     console line, nothing on screen. A broken courtesy line must not become
 *     an outage, or noise in the owner's error queue;
 *   - the answer is cached for five minutes in sessionStorage, and re-asked
 *     when the tab comes back after that.
 */
export const NOTICE_TIMEOUT_MS = 4000;
export const NOTICE_IDLE_FALLBACK_MS = 1500;

function timeoutSignal(ms) {
  try {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  } catch { /* fall through */ }
  if (typeof AbortController === "undefined") return undefined;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

/**
 * One ask. Resolves `{ ok, data }` and never rejects: `ok` is false when the
 * answer is not worth caching (a network failure or a timeout — try again on
 * the next visit to the tab).
 */
export async function fetchSiteNotice(client = supabase, ms = NOTICE_TIMEOUT_MS) {
  if (!client || typeof client.rpc !== "function") return { ok: false, data: null };
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, data: null }), ms + 250); });
  const ask = (async () => {
    try {
      let q = client.rpc("site_notice");
      const signal = timeoutSignal(ms);
      if (signal && q && typeof q.abortSignal === "function") q = q.abortSignal(signal);
      const { data, error } = (await q) ?? {};
      if (error) {
        // "The server does not have it yet" is a real answer: cache it.
        const missing = error.code === "PGRST202" || error.code === "42883";
        return { ok: missing, data: null };
      }
      return { ok: true, data: data ?? null };
    } catch {
      return { ok: false, data: null };
    }
  })();
  try {
    return await Promise.race([ask, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function afterPaint(fn) {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout: 3000 });
    return () => window.cancelIdleCallback?.(id);
  }
  const id = setTimeout(fn, NOTICE_IDLE_FALLBACK_MS);
  return () => clearTimeout(id);
}

export function useSiteNotice({ client = supabase, session } = {}) {
  const store = session === undefined ? safeSession() : session;
  // Only a fresh cached answer is shown before the first ask; an old one could
  // be a notice the owner has since switched off.
  const [raw, setRaw] = useState(() => { const c = readNoticeCache(store); return c.fresh ? c.data : null; });

  useEffect(() => {
    if (!client) return undefined;
    let alive = true;
    let busy = false;
    const refresh = async () => {
      if (busy || readNoticeCache(store).fresh) return;
      busy = true;
      const res = await fetchSiteNotice(client);
      busy = false;
      if (!alive) return;
      if (res.ok) writeNoticeCache(res.data, store);
      setRaw(res.ok ? res.data : null);
    };
    const cancel = afterPaint(() => { refresh(); });
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      cancel();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client, store]);

  return parseNotice(raw);
}
