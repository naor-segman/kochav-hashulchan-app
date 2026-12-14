import {
  createContext, createElement, useCallback, useContext,
  useEffect, useMemo, useRef, useState,
} from "react";
import { supabase } from "../lib/supabase.js";
import { resetAnalytics } from "../lib/analytics.js";
import { userStorageKey } from "../utils/storage.js";
import { pruneAccountFromDevice } from "../utils/accountLeftovers.js";
import { clearHostContactsDrafts } from "../utils/contactsDraft.js";
import { forgetDeviceOnServer, releaseDeviceSubscription } from "../utils/pushSubscription.js";

/** The service-worker cache that holds Supabase reads — see vite.config.js. */
const SUPABASE_CACHE = "supabase-api";

function clearSupabaseCache() {
  try {
    globalThis.caches?.delete(SUPABASE_CACHE)?.catch?.(() => {});
  } catch { /* no Cache API here — nothing was cached */ }
}

// Supabase v2 auth — null-safe when VITE_SUPABASE_* env vars are missing.
//
// This is a CONTEXT, not a plain hook. It used to be a plain hook and there are
// nine call sites; on /account four of them were mounted at once (App, usePlan,
// useSubscription, AccountScreen), so one page load made four getSession()
// round-trips and held four live onAuthStateChange subscriptions, each setting
// its own copy of the same user object. Measured before the change: 4 and 4.
// One provider now does it once and every consumer reads the same value.
//
// The file stays `.js` (no JSX, `createElement` instead) purely so the nine
// `import { useAuth } from ".../useAuth.js"` lines did not have to change.
//
// Provides:
//   user    — Supabase User object | null
//   loading — true only during initial session restore; false immediately when
//             Supabase is not configured
//   signIn(email, password) — throws on error
//   signUp(email, password, meta?) — resolves { needsConfirmation: bool }; throws on error
//   signOut()               — throws on error; no-op when not configured

const AuthContext = createContext(null);

/* ── Offline at the venue with a session that expired (second review, סב14) ──
   supabase-js holds the session in localStorage and refreshes the access token
   when it has expired (an hour, by default). With no network that refresh
   retries for ~50 seconds and then resolves with NO session — measured: a
   blank page for 52 s, then guest mode, the host's own events nowhere, on
   /app and on the door screen alike. The events were on the device the whole
   time, under this user's key.
   So when the restore is slow or fails for want of a network, the user in the
   stored session is used for what this device already holds. Nothing is
   widened: that bucket is readable to whoever holds the device anyway, cloud
   writes still need a live token (they fail and retry, as offline writes do),
   and a refresh token that the server has revoked still ends the session —
   supabase-js emits SIGNED_OUT and the handler below runs as usual. */
const RESTORE_WAIT_MS = 4000;

export function storedSessionUser(client = supabase, storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(client?.auth?.storageKey);
    const parsed = raw ? JSON.parse(raw) : null;
    const u = parsed?.user ?? parsed?.currentSession?.user ?? null;
    return u?.id ? u : null;
  } catch { return null; }
}

const isNetworkFailure = (error) =>
  !!error && (error.name === "AuthRetryableFetchError" || error.status === 0
    || /fetch|network/i.test(String(error.message || "")));

// The account this device was signed in to until the session ended WITHOUT the
// user choosing it (owner 11.12: a sign-out on the phone ended the computer's
// session too; the computer fell silently into signed-out mode, a new event
// was saved only there, and the two devices showed different events). Kept in
// storage so a reload still says so, until a sign-in or an explicit sign-out.
const SESSION_LOST_KEY = "unica_session_lost";
// "1" (the first version), or the account kept on screen as {id, email}.
const readLostRecord = () => {
  try {
    const v = localStorage.getItem(SESSION_LOST_KEY);
    if (!v) return null;
    if (v === "1") return {};
    const o = JSON.parse(v);
    return o && typeof o === "object" ? o : {};
  } catch { return null; }
};
const readSessionLost = () => readLostRecord() !== null;
// Set by signOut() for the length of the call: a SIGNED_OUT it causes is the
// user's own choice, every other one ended the session under them. Module
// scope — there is one AuthProvider, and a ref read inside the context value
// trips the React Compiler's refs rule.
let endingByUser = false;
// The same, across tabs: signOut() stamps the moment, so a tab that receives
// SIGNED_OUT because ANOTHER tab of this browser signed out deliberately does
// not take it for a lost session. Only an end the user did not choose keeps
// the account on screen (below).
const SIGNOUT_AT_KEY = "unica_signout_at";
// The account kept on screen after its session ended under the user — module
// scope for the same reason as endingByUser.
let lostUserId = null;
const markChosenSignOut = () => { try { localStorage.setItem(SIGNOUT_AT_KEY, String(Date.now())); } catch { /* blocked */ } };
const chosenSignOutJustNow = () => {
  // The admin panel signs out with supabase.auth.signOut() directly (its own
  // useAdminLogout, which this hook does not own) — that is the operator's
  // choice, not a lost session. Without this, leaving the panel kept the
  // account on screen with the "sign in again" banner and pruned nothing.
  try { if (window.location.pathname.startsWith("/admin")) return true; } catch { /* no window */ }
  try { return Date.now() - Number(localStorage.getItem(SIGNOUT_AT_KEY) || 0) < 15000; } catch { return false; }
};
const writeSessionLost = (on, who = null) => {
  try {
    if (on) localStorage.setItem(SESSION_LOST_KEY, who?.id ? JSON.stringify({ id: who.id, email: who.email || "" }) : "1");
    else localStorage.removeItem(SESSION_LOST_KEY);
  } catch { /* blocked */ }
};

/* What leaving an account removes from this device. Shared by a sign-out and
 * by another account signing in over this one. */
function leaveAccount(id) {
  try {
    // The sign-out prune, plus the family table / RSVP side keys of the
    // events it removed (audit G1-07).
    pruneAccountFromDevice(userStorageKey(id));
  } catch { /* storage blocked — the session still ends */ }
  // Contacts picked and not yet added (152) — a shared computer must not keep
  // someone's address book after they sign out.
  clearHostContactsDrafts();
  // The service worker keeps the account's Supabase reads for up to five
  // minutes (vite.config.js, cache "supabase-api"). On a shared or borrowed
  // device the next person could be served them — guest lists with phone
  // numbers — while the network is slow (102, 28.9).
  clearSupabaseCache();
  // The analytics keep the account id until told otherwise: without this,
  // whoever uses the device next was recorded as the account that just left
  // (second review, סב11 — nothing called it).
  resetAnalytics();
  // The evening summary (166): the browser lets this account's push
  // subscription go, so its event names and counts stop arriving on a phone
  // it has left — and the next account never inherits it. The server's row
  // was deleted by signOut() while the session still existed; when it could
  // not be (another tab, a lost session), the push service answers 404/410
  // at the next summary and the row is deleted then.
  releaseDeviceSubscription();
}

export function AuthProvider({ children }) {
  const [user,    setUser]    = useState(null);
  const [loading, setLoading] = useState(!!supabase);
  const [sessionLost, setSessionLost] = useState(() => !!supabase && readSessionLost());
  // The banner can be hidden; the lost session itself — and the pause of the
  // cloud that goes with it (useEvents) — cannot: a read without a session
  // returns nothing, which a merge would take as "every event was deleted".
  const [lostBannerHidden, setLostBannerHidden] = useState(false);

  // The id of whoever was signed in a moment ago. Needed because the SIGNED_OUT
  // event arrives with session === null and no hint of who just left.
  const prevUserIdRef = useRef(null);
  const userEmailRef  = useRef("");
  useEffect(() => { if (user?.email) userEmailRef.current = user.email; }, [user]);

  useEffect(() => {
    if (!supabase) return;

    let cancelled = false;
    let settled = false;
    const adoptStoredUser = () => {
      const stored = storedSessionUser();
      if (!stored) return false;
      prevUserIdRef.current = stored.id;
      setUser(stored);
      setLoading(false);
      return true;
    };
    // Slow restore: the stored user, now; the real answer replaces it below.
    const slow = setTimeout(() => { if (!cancelled && !settled) adoptStoredUser(); }, RESTORE_WAIT_MS);

    supabase.auth.getSession()
      .then(({ data: { session }, error }) => {
        if (cancelled) return;
        settled = true;
        clearTimeout(slow);
        if (!session && isNetworkFailure(error) && adoptStoredUser()) return;
        // A reload while the session is lost (resync check, 11.12): the
        // account stays on screen, as it did before the reload, instead of the
        // signed-out view — which filed new events in the logged-out bucket.
        const kept = !session ? readLostRecord() : null;
        if (kept?.id) {
          lostUserId = kept.id;
          prevUserIdRef.current = kept.id;
          setUser({ id: kept.id, email: kept.email || "" });
          setLoading(false);
          return;
        }
        prevUserIdRef.current = session?.user?.id ?? null;
        setUser(session?.user ?? null);
        setLoading(false);
      })
      .catch(() => {
        // Network error during session restore. The stored user if there is
        // one; otherwise logged-out, so the app never stays blank.
        if (cancelled) return;
        settled = true;
        clearTimeout(slow);
        if (!adoptStoredUser()) setLoading(false);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;

      // ── What signing out does to the copy on this device ──────────────────
      //
      // localStorage is the primary store and it is keyed per user, so ending
      // the session left every guest's name and phone number sitting in the
      // browser with no expiry and no way to remove it. On the venue tablet or
      // a borrowed laptop that is somebody else's personal data, still there.
      //
      // The obvious fix — wipe the bucket on logout — is the one thing this
      // codebase must not do. It has already been bitten by "took the cloud
      // copy wholesale, deleted newer local work, then persisted the deletion",
      // and a draft written on venue wifi that never reached the cloud exists
      // in exactly one place: here. Wiping it is unrecoverable, and logout is
      // not consent to destroy work.
      //
      // So sign-out removes exactly what it can prove is recoverable and not a
      // byte more: events with a cloudId whose syncedVersion still equals their
      // version, i.e. pushed and untouched since. Anything mid-debounce, any
      // failed push, anything edited offline, and every legacy event without a
      // syncedVersion all fail that test and stay. By construction the delete
      // set is empty of anything that exists only on this device.
      //
      // What stays is therefore never silent: it is the unsynced work, and the
      // account screen's explicit "clear local data" action is the deliberate,
      // confirmed way to remove that too — which is why it warns first.
      //
      // This lives on the auth event rather than inside signOut() so it also
      // covers the admin screens (they call supabase.auth.signOut() directly),
      // a sign-out performed in another tab, and a refresh token that expired.
      if (event === "SIGNED_OUT" && prevUserIdRef.current) {
        // Not the user's choice — an expired or revoked refresh token (owner
        // 11.12: the phone's sign-out revoked the computer's). The account
        // STAYS on screen (audit ACC-01): the host was thrown from the guest
        // list to an empty signed-out app, an edit half-typed was lost, and
        // what they did next went into the logged-out bucket — the computer
        // and the phone then showed different events. Now the screen, the
        // open form and the account's own bucket stay; nothing is pruned (it
        // is the same person's device); the cloud is paused (useEvents) and a
        // banner on every screen asks to sign in again. Signing back in as
        // the same account sends what was done meanwhile.
        if (!endingByUser && !chosenSignOutJustNow()) {
          lostUserId = prevUserIdRef.current;
          setSessionLost(true);
          setLostBannerHidden(false);
          writeSessionLost(true, { id: prevUserIdRef.current, email: userEmailRef.current });
          return;
        }
        setSessionLost(false);
        writeSessionLost(false);
        leaveAccount(prevUserIdRef.current);
      }

      // A DIFFERENT account signing in over this one — an email link for
      // account B opened while A is signed in (audit ACC-06). No SIGNED_OUT
      // fires for A, so A's synced events, side keys and analytics id stayed.
      // Leaving A is the same as signing A out. And the cache again (ב11,
      // 1.10): a read the previous account had in flight when it signed out
      // lands after the delete above and re-creates it.
      // PASSWORD_RECOVERY too: a reset link for another account signs THAT
      // account in with this event, not SIGNED_IN (resync check, 11.12).
      if ((event === "SIGNED_IN" || event === "PASSWORD_RECOVERY") && session?.user?.id && session.user.id !== prevUserIdRef.current) {
        if (prevUserIdRef.current) leaveAccount(prevUserIdRef.current);
        else clearSupabaseCache();
      }
      if ((event === "SIGNED_IN" || event === "PASSWORD_RECOVERY") && session?.user?.id) { lostUserId = null; setSessionLost(false); writeSessionLost(false); }

      // The first event after a failed offline refresh is INITIAL_SESSION with
      // no session — while the session is still in storage, to be refreshed
      // when the network returns. That is not a sign-out; keep the user.
      if (event === "INITIAL_SESSION" && !session && storedSessionUser()) return;
      // …and none after a reload while the session is lost: the account kept
      // on screen (restored from the lost record above) is not a sign-out.
      // Without this the handler set the user to null right after getSession()
      // had restored it (resync check round 3).
      if (event === "INITIAL_SESSION" && !session && readLostRecord()?.id) return;

      prevUserIdRef.current = session?.user?.id ?? null;
      setUser(session?.user ?? null);
    });

    return () => {
      cancelled = true;
      clearTimeout(slow);
      subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email, password) => {
    if (!supabase) throw new Error("Supabase not configured");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  // `meta` lands in the auth user's metadata — the signup records which
  // version of the terms was agreed to and when (checklist 103).
  const signUp = useCallback(async (email, password, meta) => {
    if (!supabase) throw new Error("Supabase not configured");
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: window.location.origin + "/auth/callback",
        ...(meta ? { data: meta } : {}),
      },
    });
    if (error) throw error;
    // session is null when email confirmation is required
    return { needsConfirmation: !data.session };
  }, []);

  // Throws when the server refused or could not be reached (37a). supabase-js
  // then KEEPS the session — it only clears it after a successful logout call,
  // and even `scope: "local"` makes that call first — so the caller must not
  // carry on as though the user had left: the next page would still be theirs.
  //
  // scope "local" — THIS device only (owner 11.12). The default is "global":
  // it revoked the account's refresh tokens everywhere, so signing out on the
  // phone ended the computer's session too, silently, on its next refresh.
  const signOut = useCallback(async () => {
    if (!supabase) return;
    // The session already ended under them (the account is still on screen,
    // see SIGNED_OUT above): there is nothing to end on the server, so leave
    // the account on this device directly.
    if (lostUserId) {
      const id = lostUserId;
      lostUserId = null;
      markChosenSignOut();
      leaveAccount(id);
      setUser(null);
      setSessionLost(false);
      writeSessionLost(false);
      try { await supabase.auth.signOut({ scope: "local" }); } catch { /* no session to end */ }
      return;
    }
    // While the session still exists: the server forgets this device for the
    // account that is leaving (166). Bounded at 3s, never throws.
    await forgetDeviceOnServer();
    endingByUser = true;
    markChosenSignOut();
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      setSessionLost(false);
      writeSessionLost(false);
    } finally {
      endingByUser = false;
    }
  }, []);
  // Hides the banner only (see lostBannerHidden). Without a kept account
  // (the old record, or nothing to keep) there is nothing paused, so the lost
  // state itself can go.
  const dismissSessionLost = useCallback(() => {
    setLostBannerHidden(true);
    if (!lostUserId) { setSessionLost(false); writeSessionLost(false); }
  }, []);

  const value = useMemo(
    () => ({ user, loading, signIn, signUp, signOut, dismissSessionLost,
             sessionLost: sessionLost && !lostBannerHidden,
             // The account is on screen without a session: nothing may go to
             // or come from the cloud until it signs back in.
             cloudPaused: sessionLost && !!user }),
    [user, loading, signIn, signUp, signOut, sessionLost, lostBannerHidden, dismissSessionLost],
  );

  return createElement(AuthContext.Provider, { value }, children);
}

// Consumer. Same shape the hook always returned, so no call site changed.
//
// Throws rather than falling back to a logged-out default: a component rendered
// outside the provider would otherwise silently show the signed-out UI to a
// signed-in user, which is the failure mode that is hardest to notice and worst
// to ship. Every current call site is inside <App>, which mounts the provider.
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
