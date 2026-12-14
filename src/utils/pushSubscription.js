/**
 * The host's evening summary on this device (WORKPLAN 166): can this browser
 * take it, is it on, and turning it on and off.
 *
 * THE PUBLIC KEY. Web Push needs the server's VAPID public key on the device
 * that subscribes. It is not a secret — it is the half the push service shows
 * everyone — and it reaches the app as the build variable
 * VITE_VAPID_PUBLIC_KEY (Netlify → environment variables), the same value as
 * the edge function's VAPID_PUBLIC_KEY. With no key the feature is simply not
 * offered: no button that cannot work.
 *
 * iPHONE. Safari delivers Web Push only to a site added to the home screen
 * and opened from there (iOS 16.4+). In the browser tab, PushManager is
 * missing altogether — so the screen explains "הוספה למסך הבית" instead of
 * calling it "not supported".
 */
import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

export const VAPID_PUBLIC_KEY = (import.meta.env?.VITE_VAPID_PUBLIC_KEY || "").trim();

/** base64url → the Uint8Array pushManager.subscribe wants. */
export function keyBytes(b64u) {
  const t = String(b64u || "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** An iPhone or iPad (iPadOS reports itself as a Mac with touch). */
export function isIOS(nav = globalThis.navigator) {
  const ua = nav?.userAgent || "";
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints || 0) > 1);
}

/** Opened from the home screen (as an app), not in a browser tab. */
export function isStandalone(win = globalThis.window) {
  if (win?.navigator?.standalone === true) return true;
  try { return !!win?.matchMedia?.("(display-mode: standalone)").matches; } catch { return false; }
}

/**
 * What this device can do:
 *   "unconfigured" — no VAPID key in this build: offer nothing
 *   "ios-install"  — iPhone/iPad in a browser tab: add to the home screen first
 *   "unsupported"  — this browser has no Web Push
 *   "denied"       — notifications are blocked for the site
 *   "ok"           — can subscribe
 */
export function pushSupport(win = globalThis.window, key = VAPID_PUBLIC_KEY) {
  if (!key || !isSupabaseConfigured) return "unconfigured";
  const nav = win?.navigator;
  const hasPush = !!nav?.serviceWorker && "PushManager" in (win || {}) && "Notification" in (win || {});
  if (isIOS(nav) && !isStandalone(win)) return "ios-install";
  if (!hasPush) return "unsupported";
  if (win.Notification.permission === "denied") return "denied";
  return "ok";
}

/** The service worker's registration — or null within `ms` (dev has no worker). */
async function registration(win, ms = 5000) {
  const sw = win?.navigator?.serviceWorker;
  if (!sw) return null;
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  try { return await Promise.race([sw.ready, timeout]); } finally { clearTimeout(timer); }
}

/** This device's push subscription, or null. */
export async function currentSubscription(win = globalThis.window) {
  try {
    const reg = await registration(win, 3000);
    return reg ? await reg.pushManager.getSubscription() : null;
  } catch {
    return null;
  }
}

async function save(sub, win) {
  const json = sub.toJSON();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys?.p256dh,
    p_auth: json.keys?.auth,
    p_user_agent: (win?.navigator?.userAgent || "").slice(0, 300),
  });
  if (error) throw error;
}

/**
 * Turn the summary on for this device. Call from a tap: the permission prompt
 * needs one. Throws an Error whose message is one of
 * "denied" | "no_worker" | "save_failed" | "subscribe_failed".
 */
export async function subscribeDailySummary(win = globalThis.window, key = VAPID_PUBLIC_KEY) {
  const permission = await win.Notification.requestPermission();
  if (permission !== "granted") throw new Error("denied");
  const reg = await registration(win);
  if (!reg) throw new Error("no_worker");
  let sub;
  try {
    sub = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  } catch {
    throw new Error("subscribe_failed");
  }
  try {
    await save(sub, win);
  } catch {
    // A device the server does not know about would never get a summary and
    // would look "on" here forever.
    try { await sub.unsubscribe(); } catch { /* nothing more to do */ }
    throw new Error("save_failed");
  }
  return sub;
}

/** Turn it off for this device: the server forgets it first, then the browser. */
export async function unsubscribeDailySummary(win = globalThis.window) {
  const sub = await currentSubscription(win);
  if (!sub) return;
  try {
    await supabase.rpc("delete_push_subscription", { p_endpoint: sub.endpoint });
  } finally {
    // Even if the server call failed: an endpoint the browser dropped answers
    // 410 at the next summary and the server deletes it then.
    await sub.unsubscribe();
  }
}

/**
 * A device that is subscribed is saved again for the signed-in account — so a
 * phone that moved to another account, or whose subscription the browser
 * renewed, keeps receiving the right host's summary. Quiet on failure.
 */
export async function resyncSubscription(win = globalThis.window, key = VAPID_PUBLIC_KEY) {
  if (pushSupport(win, key) !== "ok" || win.Notification.permission !== "granted") return false;
  const sub = await currentSubscription(win);
  if (!sub) return false;
  try { await save(sub, win); return true; } catch { return false; }
}
