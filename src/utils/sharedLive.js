import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

/* 195 follow-up (owner's decision 20, 30.12) — an event with two managers
 * updates live: when one saves, the other's open app picks it up within a
 * few seconds ("סנכרון בזמן אמת לאירועים משותפים").
 *
 * The server keeps one small row per SHARED event, event_sync_pings (version,
 * who saved, when), written by a trigger on every save of an event that has
 * a second manager (migration 20261230100300_comanager_simple). This file
 * listens to those rows over Supabase Realtime for the account's shared
 * events only — an account with no shared event opens no channel. The ping is
 * a signal, not the data: useEvents re-reads the one row and merges it
 * through mergeCloudWithLocal, the same path as every other read. */

/** Ids per `in.(…)` filter — Realtime's limit on one filter's list. */
export const PING_FILTER_MAX = 100;

let seq = 0;

/**
 * Listen to the pings of `cloudIds`. Returns the unsubscribe function — a
 * no-op when there is nothing to listen to or no cloud configured.
 *
 * @param {string[]} cloudIds
 * @param {(ping: {event_id: string, version: number, updated_by: string|null}) => void} onPing
 */
export function subscribeSharedPings(cloudIds, onPing) {
  const ids = [...new Set((cloudIds || []).filter(id => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))].sort();
  if (!ids.length || !isSupabaseConfigured || !supabase || typeof supabase.channel !== "function") return () => {};
  let channel = supabase.channel(`shared-pings:${++seq}`);
  for (let i = 0; i < ids.length; i += PING_FILTER_MAX) {
    const filter = `event_id=in.(${ids.slice(i, i + PING_FILTER_MAX).join(",")})`;
    for (const event of ["INSERT", "UPDATE"]) {
      channel = channel.on("postgres_changes", { event, schema: "public", table: "event_sync_pings", filter },
        (payload) => { const p = toPing(payload?.new); if (p) onPing(p); });
    }
  }
  channel.subscribe();
  return () => { try { supabase.removeChannel(channel); } catch { /* already gone */ } };
}

/** A realtime record as a ping, or null when it is not one. */
export function toPing(row) {
  if (!row || typeof row.event_id !== "string") return null;
  const version = Number(row.version);
  return {
    event_id: row.event_id,
    version: Number.isFinite(version) ? version : null,
    updated_by: typeof row.updated_by === "string" && row.updated_by ? row.updated_by : null,
  };
}

/**
 * Does this ping say something this device does not have yet?
 * Not when the device already synced that version or a later one (its own
 * save echoed back, or a ping older than a read that already came).
 */
export function pingIsNews(ping, localEvent) {
  if (!ping) return false;
  if (!localEvent) return true;                       // not in the list yet: read it in
  if (!Number.isFinite(ping.version)) return true;
  if (!Number.isFinite(localEvent.syncedVersion)) return true;
  return ping.version > localEvent.syncedVersion;
}

/** The same set of ids, whatever the order. */
export function sameIds(a, b) {
  const x = [...new Set(a || [])].sort(), y = [...new Set(b || [])].sort();
  return x.length === y.length && x.every((id, i) => id === y[i]);
}

/** "dana@gmail.com עדכנ/ה את האירוע" — or, when who is unknown, without a name. */
export function updatedByText(who) {
  const w = typeof who === "string" ? who.trim() : "";
  return w ? `${w} עדכנ/ה את האירוע` : "המנהל/ת השני/ה עדכנ/ה את האירוע";
}

/** Said once when an event shared with this account arrived by itself. */
export function claimedText(claimed) {
  const list = (claimed || []).filter(c => c && typeof c.event_id === "string");
  if (!list.length) return null;
  if (list.length === 1) return `נוסף לכם אירוע לניהול משותף: "${list[0].name || "אירוע ללא שם"}"`;
  return `נוספו לכם ${list.length} אירועים לניהול משותף`;
}
