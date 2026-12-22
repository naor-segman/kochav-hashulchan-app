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
const UNKNOWN = { ready: false, plan: null, purchased: null, override: null };
const SIGNED_OUT = { ready: true, plan: "free", purchased: null, override: null };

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
    };
  } catch {
    return UNKNOWN;
  }
}

export function usePackageRecords(ev) {
  const { user, loading } = useAuth();
  const cloudId = user ? ev?.cloudId || null : null;
  // Tagged with the event it belongs to, so a switch of event never shows the
  // previous event's numbers while the new ones load.
  const [state, setState] = useState({ id: null, value: UNKNOWN });
  useEffect(() => {
    if (!cloudId) return undefined;
    let cancelled = false;
    fetchEventRecords(cloudId).then((value) => { if (!cancelled) setState({ id: cloudId, value }); });
    return () => { cancelled = true; };
  }, [cloudId]);

  if (loading) return UNKNOWN;
  if (!user) return SIGNED_OUT;
  if (!cloudId || state.id !== cloudId) return UNKNOWN;
  return state.value;
}
