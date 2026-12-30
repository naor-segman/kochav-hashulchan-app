import { useState, useEffect, useCallback } from "react";
import { useAuth } from "./useAuth.js";
import { supabase } from "../lib/supabase.js";
import { getPlanLimits } from "../admin/lib/planConfig.js";
import { planForEvent, bestPlanOnAccount, unpaidEventCount } from "../utils/entitlement.js";

// ── usePlan ───────────────────────────────────────────────────────────────────
//
// Resolves the effective plan key FOR ONE EVENT.
//
// It used to resolve it for the ACCOUNT — one row, `.limit(1)`, "does this user
// have a subscription" — and that is the bug this hook now exists to not have.
// The price is ₪690 לאירוע, so one payment unlocked every event the host would
// ever create: buy the package for your wedding and the bar mitzvah two years
// later came pre-paid. The page said per-event, the code said per-account, and
// nothing in the app could show the difference because no limit is enforced yet.
//
// USAGE
//   usePlan(ev)   → the package for THAT event. This is what a gate asks, always.
//   usePlan()     → the best package anywhere on the account. Only for the
//                   screens that genuinely have no event in scope (the account
//                   screen). Asking this at a gate re-creates the original bug.
//
// ⚠️ PASS THE EVENT OBJECT, NOT AN ID. An event has two ids: `ev.id` is minted
// client-side, is what the URL carries and what every screen holds; `ev.cloudId`
// is the real events.id and the only one a purchase can reference. Handing this
// hook `ev.id` matches no purchase, so every event reads free and the only
// symptom is a paying customer seeing the free tier.
//
// Rules:
//  - Not logged in / Supabase not configured  → "free", no network call
//  - No purchase covering the event           → "free"
//  - Any fetch error                          → "free" silently
//
// Returns { plan, limits, loading, purchases, planFor, unpaidEvents }.
//   purchases    — every live purchase row, so a screen can list them
//   planFor(ev)  — resolve another event without a second query
//   unpaidEvents(events) — how many of the host's events are still unpaid, which
//                  is what the event-creation allowance counts now
// ─────────────────────────────────────────────────────────────────────────────

async function fetchPurchases(userId) {
  if (!supabase) return [];
  try {
    // event_id is the column this whole change is about. `expires_at` comes
    // with it because a refund revokes by setting it, and a row can still say
    // status "active" at that moment. `scope` (20261230100500) tells an admin
    // comp for the whole account from a package for an event that was
    // deleted; a server without the column refuses the read, and the read
    // without it stands (entitlement.js keeps the old rule for such rows).
    const read = (cols) => supabase
      .from("subscriptions")
      .select(cols)
      .eq("user_id", userId)
      .in("status", ["active", "trialing"])
      // No `.limit(1)`. A host with three events can hold three purchases, and
      // taking the newest one was exactly how a per-event model got flattened
      // into a per-account one.
      .order("started_at", { ascending: false });
    const COLS = "plan, event_id, status, expires_at, started_at, is_manually_managed";
    let { data, error } = await read(`${COLS}, scope`);
    if (error) ({ data } = await read(COLS));
    const own = Array.isArray(data) ? data : [];
    // 195.7c — the package of an event SHARED with this account belongs to
    // its owner's account; the server hands the plan over (never the owner's
    // payment details). A server without the function answers an error: none.
    let shared = [];
    try {
      const r = await supabase.rpc("shared_event_plans");
      shared = Array.isArray(r?.data) ? r.data.map(row => ({ ...row, shared: true })) : [];
    } catch { /* none */ }
    return shared.length ? own.concat(shared) : own;
  } catch {
    return [];
  }
}

export function usePlan(ev) {
  const { user, loading: authLoading } = useAuth();
  const [purchases, setPurchases] = useState([]);
  const [loading,   setLoading]   = useState(false);

  useEffect(() => {
    if (!user) {
      // Covers both "not logged in" and "auth still loading" cases.
      // When auth resolves to a user, user?.id changes and re-triggers this effect.
      setPurchases([]);
      return;
    }

    let cancelled = false;
    setLoading(true);

    fetchPurchases(user.id).then(rows => {
      if (!cancelled) setPurchases(rows);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => { cancelled = true; };
    // Keyed on identity, not on the user object: Supabase hands back a new
    // object reference on every token refresh, and depending on it would
    // re-query the plan roughly every hour for no reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // An event argument means "this event's package". No argument means the
  // account's best, and that is only ever right where there is no event.
  const plan = ev === undefined
    // The account's own packages: one bought for an event shared with it is
    // its owner's (195.7c).
    ? bestPlanOnAccount(purchases.filter(p => !p.shared))
    : planForEvent(purchases, ev);

  /* Memoised on `purchases`, not re-created every render. These end up in
     useCallback dependency arrays in App.jsx, and a fresh function identity on
     each render would rebuild every callback that depends on it — including
     startEvent, which is passed down to three screens. */
  const planFor      = useCallback((other)  => planForEvent(purchases, other), [purchases]);
  const unpaidEvents = useCallback((events) => unpaidEventCount(purchases, events), [purchases]);

  /* Re-read the purchases now, without the loading flag (the card that asks
     must not blink out while it waits). For the return from checkout, where
     the redirect usually beats the webhook (29.9 review). Returns the rows. */
  const userId = user?.id;
  const refresh = useCallback(async () => {
    if (!userId) return [];
    const rows = await fetchPurchases(userId);
    setPurchases(rows);
    return rows;
  }, [userId]);

  return {
    plan,
    limits:  getPlanLimits(plan),
    loading: authLoading || loading,
    purchases,
    planFor,
    unpaidEvents,
    refresh,
  };
}
