import { useEffect, useState } from "react";
import { useAuth } from "./useAuth.js";
import { supabase } from "../lib/supabase.js";

/**
 * The numbers an event's package is measured by (WORKPLAN 195.8):
 * { plan, purchased, override } from the server's event_records(), the same
 * entitlement rule as event_entitlement_plan. Pass the EVENT, not an id — the
 * purchase references `ev.cloudId` (see usePlan).
 *
 *   ready: true  → the numbers are known (signed out: a draft is free)
 *   ready: false → not known — loading, an event not in the cloud yet, the
 *                  migration not applied, any error. The notice shows NOTHING
 *                  then: a paid event must never be measured as free.
 */
const UNKNOWN = { ready: false, plan: null, purchased: null, override: null, paid: null, usedIds: [] };
const SIGNED_OUT = { ready: true, plan: "free", purchased: null, override: null, paid: null, usedIds: [] };

export async function fetchEventRecords(cloudId, client = supabase) {
  if (!client || !cloudId) return UNKNOWN;
  try {
    const { data, error } = await client.rpc("event_records", { p_event: cloudId });
    if (error || !data || typeof data !== "object") return UNKNOWN;
    return {
      ready: true,
      plan: typeof data.plan === "string" ? data.plan : "free",
      purchased: Number.isInteger(data.purchased) ? data.purchased : null,
      override: Number.isInteger(data.override) ? data.override : null,
      // 195 decision 28: what the purchase cost, in agorot (null until the
      // payment webhook writes it) — the upgrade is priced against it.
      paid: Number.isInteger(data.paid) && data.paid >= 0 ? data.paid : null,
      // 27b: rows the system sent a message to — they count even once deleted.
      usedIds: Array.isArray(data.used_ids) ? data.used_ids.filter((x) => typeof x === "string" && x) : [],
    };
  } catch {
    return UNKNOWN;
  }
}

/* One read per event for a short while: the guest screen, its notice and the
   family-table sync each ask for the same event, and one answer serves them
   all. 30 seconds — an admin change shows on the next visit to the screen. */
const TTL_MS = 30_000;
const cache = new Map();   // cloudId → { at, promise }
/** The cached read, for code that is not a component (useCollabSync's pull). */
export function readCached(cloudId) {
  const hit = cache.get(cloudId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = fetchEventRecords(cloudId).then((v) => {
    if (!v.ready) cache.delete(cloudId);   // a failure is not kept
    return v;
  });
  cache.set(cloudId, { at: Date.now(), promise });
  return promise;
}
/** Tests only. */
export function _clearPackageRecordsCache() { cache.clear(); }

export function usePackageRecords(ev) {
  const { user, loading } = useAuth();
  const cloudId = user ? ev?.cloudId || null : null;
  // Tagged with the event it belongs to, so a switch of event never shows the
  // previous event's numbers while the new ones load.
  const [state, setState] = useState({ id: null, value: UNKNOWN });
  useEffect(() => {
    if (!cloudId) return undefined;
    let cancelled = false;
    readCached(cloudId).then((value) => { if (!cancelled) setState({ id: cloudId, value }); });
    return () => { cancelled = true; };
  }, [cloudId]);

  if (loading) return UNKNOWN;
  if (!user) return SIGNED_OUT;
  if (!cloudId || state.id !== cloudId) return UNKNOWN;
  return state.value;
}
