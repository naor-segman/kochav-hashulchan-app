import { useEffect, useRef, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { isGuestRoute } from "../utils/guestRoutes.js";
import { hasUnsavedWork } from "../utils/unsavedWork.js";

/**
 * Keep the running app on the deployed version, without interrupting anyone.
 *
 * THE PROBLEM THIS SOLVES
 * The owner opened the site on his phone twice after a deploy and saw the old
 * version — old colours, missing screens — and reasonably concluded the deploy
 * had failed. It had not. `registerType: 'autoUpdate'` only takes effect once
 * the browser bothers to CHECK for a new service worker, and a phone tab that
 * is restored from memory rather than loaded fresh may not check for hours. So
 * the person holding the link is stranded on whatever build they first opened.
 *
 * That is a product problem, not a caching curiosity: an RSVP link handed to
 * 300 guests must not serve half of them a build from last week.
 *
 * HOW
 *   1. Ask far more often than the browser would on its own — on an interval,
 *      when the tab comes back to the foreground, and when the network returns.
 *      Those are exactly the moments a stale tab wakes up.
 *   2. Apply the update the moment it is SAFE, not the moment it arrives.
 *
 * WHY THE SAFETY RULE
 * `updateServiceWorker(true)` reloads the page. Doing that while somebody is
 * typing a guest's name throws away the half-typed field — this app persists on
 * a 1500ms debounce, so the last keystrokes are genuinely not saved yet. So the
 * reload waits for the tab to be hidden, or for nothing to be focused. In
 * practice that means it lands the instant they put the phone down, and they
 * come back to the current version having never seen it happen.
 */

/** How often to ask the server whether a newer build exists. */
const CHECK_EVERY_MS = 60_000;

/* ── The reload that never asked (second review 29.9, סב13) ─────────────────
   Everything above described what SHOULD happen, and none of it ran. With
   `registerType: 'autoUpdate'` the plugin itself calls
   `window.location.reload()` the moment the new service worker activates —
   `needRefresh` never becomes true in that mode, so the safety rule below was
   never consulted. Measured: a field focused, "half-typed-addr@exam" typed, a
   new build deployed, the hourly check fired — the page reloaded and the field
   was empty. The plugin takes an `onNeedReload` that replaces its reload; that
   is where the rule now sits.

   And a guest's form lives only in memory. A guest who typed into the RSVP or
   the blessing and switched to WhatsApp came back to a blank form, because a
   hidden tab counted as safe. So once a guest page has had anything typed into
   it, it is never reloaded for an update: the guest finishes on this build, and
   the next visit opens the new one. */

/* ── Typed and not sent: every host form, not only the setup screen (192 CD-05,
   PWA-03) ─────────────────────────────────────────────────────────────────
   71d protected the one screen that registers its unsaved work (event setup).
   Every other form keeps what was typed in component state until its button:
   a guest's name half-typed, a new task, a table's new name in its sheet. A
   hidden tab, or a tap outside the field, counted as safe — measured, each of
   those reloaded into the new build within 9 s with the text gone, the
   table sheet closed and its rename unsaved.

   So the reload now also waits for any text field that was TYPED INTO and
   still holds text, wherever it is. A field stops counting when its form is
   submitted, when it is emptied (an add form resets after "הוסיפו"), or when
   it leaves the page (a sheet or an edit row closes). A search box is not
   work — a filter left in it must not hold an update back for the session.
   A screen that saves on every keystroke keeps its fields counted until the
   host leaves it: the update then waits for the next screen, which costs
   nothing. */
const typed = new Set();
const TEXT_TYPES = new Set(["", "text", "email", "tel", "number", "url", "password",
  "date", "time", "datetime-local", "month", "week"]);

function isTextField(el) {
  if (!el || el.disabled || el.readOnly) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  return el.tagName === "INPUT" && TEXT_TYPES.has((el.getAttribute("type") || "").toLowerCase());
}

function isSearchField(el) {
  if (el.getAttribute?.("type") === "search" || el.getAttribute?.("role") === "searchbox") return true;
  if (el.closest?.("[data-update-safe]")) return true;
  const name = `${el.getAttribute?.("aria-label") || ""} ${el.getAttribute?.("placeholder") || ""}`.trim();
  return /^(חיפוש|חפשו|סינון)/.test(name);
}

/** An `input` event: remember a text field the person typed into. */
export function noteTyping(e) {
  const el = e?.target;
  if (isTextField(el) && !isSearchField(el)) typed.add(el);
}

/** A form was sent (or reset): what was typed in it is no longer pending. */
export function noteFormDone(e) {
  const form = e?.target;
  if (!form?.contains) return;
  for (const el of typed) if (form.contains(el)) typed.delete(el);
}

/** Is a field holding typed text that nothing has taken yet? */
export function hasTypedWork() {
  for (const el of [...typed]) {
    const value = el.isContentEditable ? el.textContent : el.value;
    if (!el.isConnected || String(value ?? "").trim() === "") { typed.delete(el); continue; }
    return true;
  }
  return false;
}

/** Tests only. */
export function forgetTyping() { typed.clear(); }

/** Is a reload safe right now — i.e. would it interrupt anybody? */
export function isSafeToReload(doc = document, guestFormTouched = false) {
  if (guestFormTouched) return false;                  // a guest's unsent form
  if (hasUnsavedWork()) return false;                  // a host's unsaved form (71d), even hidden
  if (hasTypedWork()) return false;                    // typed into any form and not sent (192), even hidden
  if (doc.visibilityState === "hidden") return true;   // nobody is looking
  const el = doc.activeElement;
  if (!el) return true;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return false;
  if (el.isContentEditable) return false;
  return true;
}

/* What a page needs to survive a deploy whether or not the service worker
   runs on it: the failed-chunk reload, and the guest page's "in use" mark that
   holds it back. Shared by useAppUpdate (every host page) and
   useGuestPageUpdate (a guest page on a device that never installed the app). */
function usePageKeeping(touchedRef) {
  /* ── While the reload waits, the OLD build's files are gone (סב47) ─────────
     Holding the reload back (above) had a cost the first version missed: the
     new worker is already in control and has dropped the old build's chunks,
     and Netlify answers a request for a missing file with index.html. A screen
     this tab had not opened yet then failed to load — "Failed to fetch
     dynamically imported module" and the error page, measured with two real
     builds; on a typed-into guest page, for good (third review 30.9).
     Vite reports exactly that failure as `vite:preloadError`: reload then —
     the user just asked for another screen, so nothing typed is being
     interrupted. Once per 10 seconds, so a real outage cannot become a reload
     loop. (A reload on every navigation while one is pending was tried too; it
     cannot run when the failing import takes the router down with it.) */
  // When the address last changed to another screen — what tells a failed
  // screen from a failed library (above). The router moves through
  // history.pushState / replaceState, which fire no event of their own.
  const navAtRef = useRef(0);
  useEffect(() => {
    const mark = () => { navAtRef.current = Date.now(); };
    const wrap = (k) => {
      const orig = window.history[k];
      window.history[k] = function (...args) {
        const before = window.location.pathname;
        const out = orig.apply(this, args);
        if (window.location.pathname !== before) mark();
        return out;
      };
      return () => { window.history[k] = orig; };
    };
    const undoPush = wrap("pushState"), undoReplace = wrap("replaceState");
    window.addEventListener("popstate", mark);
    return () => { undoPush(); undoReplace(); window.removeEventListener("popstate", mark); };
  }, []);

  useEffect(() => {
    const onChunkFail = (e) => {
      // Offline, a reload cannot fetch anything new — it only throws away the
      // page; the caller says what happened instead (192, PWA-05).
      if (navigator.onLine === false) return;
      // Not every lazy chunk is a screen: analytics, the Excel export and the
      // door's QR decoder load the same way, at any moment. A failure there
      // reloaded a guest's half-typed form and a focused field away (fourth
      // review 30.9, a regression from this very fix). So: right after a
      // navigation, the failed chunk is the screen that was asked for, and the
      // page being left is going anyway — reload. Otherwise the update rule
      // applies (a failed analytics or export load is then just an error).
      const navigating = Date.now() - navAtRef.current < 10_000;
      if (!navigating && !isSafeToReload(document, touchedRef.current)) return;
      let last = 0;
      try { last = Number(sessionStorage.getItem("kh_chunk_reload") || 0); } catch { /* blocked */ }
      if (Date.now() - last < 10_000) return;           // already tried; let the error show
      try { sessionStorage.setItem("kh_chunk_reload", String(Date.now())); } catch { /* blocked */ }
      e.preventDefault?.();
      window.location.reload();
    };
    window.addEventListener("vite:preloadError", onChunkFail);
    return () => window.removeEventListener("vite:preloadError", onChunkFail);
  }, [touchedRef]);   // a ref object: stable, never re-runs

  // A guest page is "in use" once anything is typed OR tapped on it. Typing
  // alone missed the pages used by tapping: an update reloaded the RSVP page
  // after "כן" back to the choice step, cleared the gift amount chosen with a
  // chip, and wiped the greeter's queued retries (fifth review 30.9).
  useEffect(() => {
    const onUse = (e) => {
      if (!isGuestRoute(window.location.pathname)) return;
      if (e.type === "input" || e.target?.closest?.("button, a, input, select, textarea, label, [role='button'], [role='radio'], [role='tab']")) {
        touchedRef.current = true;
      }
    };
    document.addEventListener("input", onUse, true);
    document.addEventListener("click", onUse, true);
    return () => {
      document.removeEventListener("input", onUse, true);
      document.removeEventListener("click", onUse, true);
    };
  }, [touchedRef]);
}

export function useAppUpdate() {
  const registrationRef = useRef(null);
  const pendingRef      = useRef(false);
  const touchedRef      = useRef(false);
  const [needReload, setNeedReload] = useState(false);

  const { needRefresh, updateServiceWorker } = useRegisterSW({
    // autoUpdate mode: the new worker is already in control; only the reload
    // is left, and it waits for the same safe moment as everything else.
    onNeedReload() { setNeedReload(true); },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      registrationRef.current = registration;
      // This worker was placed by the site's own pages, not by a guest link of
      // an earlier build: a guest page must leave it alone (see below).
      try { globalThis.localStorage?.setItem(SITE_WORKER_MARK, "1"); } catch { /* blocked */ }
      // The browser's own update check is far too lazy for a link handed out to
      // hundreds of people. `registration.update()` is cheap — one conditional
      // request for the service worker file.
      const ask = () => { registration.update().catch(() => {}); };
      // Clear first. The unmount cleanup below already clears this timer — a
      // review reported it as never cleared, which is not what the code does —
      // but nothing stops `onRegisteredSW` from firing twice for the same
      // registration, and the second call would orphan the first interval with
      // no handle left to clear it.
      if (registration.__kochavTimer) clearInterval(registration.__kochavTimer);
      registration.__kochavTimer = setInterval(ask, CHECK_EVERY_MS);
    },
    onRegisterError() {},
  });

  usePageKeeping(touchedRef);

  // What a host has typed and not sent, on any screen (see hasTypedWork).
  useEffect(() => {
    document.addEventListener("input", noteTyping, true);
    document.addEventListener("submit", noteFormDone, true);
    document.addEventListener("reset", noteFormDone, true);
    return () => {
      document.removeEventListener("input", noteTyping, true);
      document.removeEventListener("submit", noteFormDone, true);
      document.removeEventListener("reset", noteFormDone, true);
    };
  }, []);

  useEffect(() => {
    if (!needRefresh[0] && !needReload) return undefined;
    pendingRef.current = true;

    const applyIfSafe = () => {
      if (!pendingRef.current) return;
      if (!isSafeToReload(document, touchedRef.current)) return;
      pendingRef.current = false;
      if (needReload) window.location.reload();
      else updateServiceWorker(true);   // reloads
    };

    applyIfSafe();
    // If it was not safe, wait for a moment when it is — putting the phone
    // down, or simply clicking out of the field.
    document.addEventListener("visibilitychange", applyIfSafe);
    window.addEventListener("blur", applyIfSafe);
    const poll = setInterval(applyIfSafe, 3000);
    return () => {
      document.removeEventListener("visibilitychange", applyIfSafe);
      window.removeEventListener("blur", applyIfSafe);
      clearInterval(poll);
    };
  }, [needRefresh, needReload, updateServiceWorker]);

  // Ask again whenever the tab wakes up or the network comes back — the two
  // states a phone spends most of its life transitioning between.
  useEffect(() => {
    const ask = () => registrationRef.current?.update().catch(() => {});
    const onVisible = () => { if (document.visibilityState === "visible") ask(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", ask);
    window.addEventListener("focus", ask);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", ask);
      window.removeEventListener("focus", ask);
      const reg = registrationRef.current;
      if (reg?.__kochavTimer) clearInterval(reg.__kochavTimer);
    };
  }, []);
}

/* ── A guest page does not install the app (192 PWA-07) ─────────────────────
   One RSVP visit registered the service worker, which then downloaded the
   whole host app into the guest's phone in the background: 187 requests and
   2.1 MB, against 21 requests and 568 KB for the page itself — for every guest
   of every event, on cellular data, for an app they will never open.

   A guest page on a device where the app is not installed now registers
   nothing: it loads from the network every time, so it is always the current
   build (the stale-guest-link concern this file was written for, gone at the
   root). It still reloads on a failed chunk and still holds that reload while
   the guest is mid-form. A device that DOES run the app (the host opening
   their own link) keeps its worker and its update checks — and a worker that
   an earlier guest visit installed, on a device holding no host data at all,
   is removed. */

/** Does this device hold the host app — an event of its own or a session? */
export function holdsHostApp(storage = globalThis.localStorage) {
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (/^sb-.+-auth-token$/.test(k)) return true;
      if (k.startsWith("kochav_hashulchan_v1")) {
        const events = JSON.parse(storage.getItem(k) || "{}")?.events;
        if (Array.isArray(events) && events.length > 0) return true;
      }
    }
  } catch { /* blocked storage: treat as a guest */ }
  return false;
}

/* Which worker a guest page may remove. Only one an EARLIER build's guest
   link installed. The first version removed any worker on a device with no
   events and no session — including the one the landing page had just
   registered: /sample-invitation shows /invite/sample in a frame, and that
   frame unregistered its own parent's worker (verifier, 192 PWA-07). So a
   worker the site's own pages register is marked (onRegisteredSW above), and
   a guest page inside a frame never touches the worker at all — the page
   around it owns it. */
export const SITE_WORKER_MARK = "unica_site_worker";

export function mayRemoveGuestWorker(win = globalThis.window, storage = globalThis.localStorage) {
  try { if (win && win.self !== win.top) return false; } catch { return false; /* cross-origin parent */ }
  if (holdsHostApp(storage)) return false;
  try { if (storage?.getItem(SITE_WORKER_MARK)) return false; } catch { /* blocked: a guest */ }
  return true;
}

/** Hook for the guest pages: no service worker of their own. */
export function useGuestPageUpdate() {
  const touchedRef = useRef(false);
  usePageKeeping(touchedRef);
  useEffect(() => {
    const sw = globalThis.navigator?.serviceWorker;
    if (!sw?.getRegistrations || !mayRemoveGuestWorker()) return;
    sw.getRegistrations().then(regs => regs.forEach(r => r.unregister())).catch(() => {});
  }, []);
}
