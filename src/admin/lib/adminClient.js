import { createClient } from "@supabase/supabase-js";
// Records the address the page was OPENED with before createClient below reads
// and wipes an emailed link's fragment — the reset screen needs to know a
// recovery link brought it (AdminResetPasswordScreen). Only the capture; none
// of the customer app's redirect addresses.
import "../../lib/authRedirect.js";

/**
 * The admin site's own Supabase client (WORKPLAN 176, spec §6.1).
 *
 * vite.admin.config.js aliases every `…/lib/supabase.js` import to this file,
 * so the panel's screens keep importing `{ supabase, isSupabaseConfigured }`
 * exactly as they do inside the customer app — same shape, different client.
 *
 * What is different, and why:
 *   • storageKey 'unica-admin-auth' — the operator's session never shares a
 *     localStorage key with a customer session. On its own origin that is
 *     already true; the key makes it true on localhost and in the transition
 *     while the same AdminApp also runs at plan…/admin.
 *   • a flat 15-second deadline on every request. The customer client grants
 *     uploads and big event bodies more; the panel sends neither — every call
 *     is a small RPC, and a hung one should become "נסו שוב", not a spinner.
 *   • authRedirect.js only for its capture of the address the page was opened
 *     with (the import above); none of the customer app's link addresses.
 *
 * Null when the env vars are missing, like the customer client: every screen
 * already renders its "not configured" branch for that.
 */
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = !!(url && key);

export const ADMIN_AUTH_STORAGE_KEY = "unica-admin-auth";
export const ADMIN_FETCH_DEADLINE_MS = 15_000;

export function adminFetch(input, init = {}) {
  if (typeof AbortSignal?.timeout !== "function") return fetch(input, init);
  const timeout = AbortSignal.timeout(ADMIN_FETCH_DEADLINE_MS);
  if (!init.signal) return fetch(input, { ...init, signal: timeout });
  if (typeof AbortSignal.any !== "function") return fetch(input, init);
  return fetch(input, { ...init, signal: AbortSignal.any([init.signal, timeout]) });
}

export const supabase = isSupabaseConfigured
  ? createClient(url, key, {
      auth: {
        storageKey: ADMIN_AUTH_STORAGE_KEY,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      global: { fetch: adminFetch },
    })
  : null;
