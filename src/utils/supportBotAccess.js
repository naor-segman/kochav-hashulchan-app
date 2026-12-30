import { supabase } from "../lib/supabase.js";

/**
 * May this account use "שאלו את העוזר"? (WORKPLAN 195 round 3, owner 30.12:
 * "support bot only for accounts with a paid package + accounts the admin
 * opens from the panel. Free accounts get only the contact form.")
 *
 * The server answers (my_support_bot_access, 20261230100600_round3) with the
 * same rule its gate holds — claim_support_turn refuses everyone else, so this
 * only decides whether the menu SHOWS the assistant. Anything that is not a
 * clear yes — no Supabase in this build, the migration not applied, an
 * error — hides it: "פנייה לתמיכה" is always there.
 *
 * Asked when the "?" menu first opens, once per account for a few minutes:
 * the menu is on every screen, and most visits never open it.
 */
const TTL_MS = 5 * 60_000;
const cache = new Map();   // userId → { at, promise }

export async function fetchSupportBotAccess(client = supabase) {
  if (!client?.rpc) return false;
  try {
    const { data, error } = await client.rpc("my_support_bot_access");
    return !error && data?.allowed === true;
  } catch {
    return false;
  }
}

/** The cached answer for `userId` (a failure is not kept). */
export function readSupportBotAccess(userId, client = supabase) {
  if (!userId) return Promise.resolve(false);
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = fetchSupportBotAccess(client).then((ok) => {
    if (!ok) cache.delete(userId);
    return ok;
  });
  cache.set(userId, { at: Date.now(), promise });
  return promise;
}

/** Tests only. */
export function _clearSupportBotAccess() { cache.clear(); }
