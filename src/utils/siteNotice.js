import { COMPANY, mailtoAddress } from "../data/company.js";

/**
 * The site-wide notice the owner sets in the admin panel (WORKPLAN 176, spec
 * night2 §6.1): "info", "warning" or "maintenance", one short line above every
 * customer screen. The server's `site_notice()` returns the public part of the
 * row only while it is active and inside its window, otherwise NULL.
 *
 * This file is the pure half — the shape check, the dismissal and the cache —
 * so the hook (useSiteNotice.js) and the bar (SiteNoticeBar.jsx) stay thin.
 *
 * Everything that touches storage is wrapped: a private window, blocked site
 * data or a full quota must never turn a courtesy line into a broken page.
 */

export const NOTICE_KINDS = ["info", "warning", "maintenance"];
export const NOTICE_MAX = 240;
export const NOTICE_LABEL_MAX = 40;

// The same two shapes the table's CHECK allows (20261214200100_admin_ops_2).
// Checked again here — defence in depth — so a bad row can never put a
// foreign link in front of a customer.
export const NOTICE_SITE_PREFIX = `https://${COMPANY.host}/`;
// Built from COMPANY's fixed fields — NOT supportMailto(), which follows
// VITE_SUPPORT_EMAIL when a site sets it: the table CHECK and
// admin_set_site_notice accept exactly this string, so an env override made
// the server refuse "מייל לתמיכה" and the bar drop a saved link (review, 14.12).
// (Through mailtoAddress, the one builder for a fixed address — company.test.js
// forbids a hand-built mailto.)
export const NOTICE_SUPPORT_MAILTO = mailtoAddress(`${COMPANY.supportMailbox}@${COMPANY.domain}`);

export const NOTICE_CACHE_KEY = "unica_notice_cache";
export const NOTICE_DISMISS_KEY = "unica_notice_dismissed";
export const NOTICE_CACHE_MS = 5 * 60 * 1000;

/**
 * Where the bar must NOT show. /admin has its own preview. The event-day door
 * (/events/:id/entrance and its printed alias /checkin) is a full-height
 * screen run on a phone at the door, and a maintenance notice cannot be
 * closed. The host's previews (/preview-site, /preview-announce/:kind) show
 * what GUESTS see — and guests never get the bar (review, 14.12).
 */
const NOTICE_HIDDEN = [
  /^\/admin(\/|$)/,
  /^\/events\/[^/]+\/(entrance|checkin|preview-site)\/?$/,
  /^\/events\/[^/]+\/preview-announce(\/|$)/,
];

/** True when the customer bar may appear on this pathname. */
export function noticeShowsOn(pathname) {
  if (typeof pathname !== "string") return false;
  return !NOTICE_HIDDEN.some((re) => re.test(pathname));
}

/** True for a link the bar may render: a page on the site, or the support mailto. */
export function isAllowedNoticeLink(url) {
  if (typeof url !== "string") return false;
  if (url === NOTICE_SUPPORT_MAILTO) return true;
  if (!url.startsWith(NOTICE_SITE_PREFIX)) return false;
  // No whitespace, quotes or angle brackets, and no second scheme smuggled in.
  return !/[\s"'<>\\]/.test(url);
}

const chars = (s) => [...s];
const cut = (s, n) => (chars(s).length > n ? chars(s).slice(0, n).join("") : s);

/**
 * The notice in a shape the bar can trust, or null. Unknown kinds, an empty
 * message, a passed `ends_at` and anything that is not an object are null.
 * A link that fails the check is dropped (the message still shows).
 */
export function parseNotice(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!NOTICE_KINDS.includes(raw.kind)) return null;
  if (typeof raw.message !== "string") return null;
  const message = cut(raw.message.trim(), NOTICE_MAX);
  if (!message) return null;
  const version = Number(raw.version);
  if (!Number.isFinite(version)) return null;
  let ends_at = null;
  if (raw.ends_at) {
    const t = Date.parse(raw.ends_at);
    if (Number.isNaN(t)) return null;
    if (t <= now) return null;          // a cached notice whose window closed
    ends_at = raw.ends_at;
  }
  const link_url = isAllowedNoticeLink(raw.link_url) ? raw.link_url : null;
  const label = typeof raw.link_label === "string" ? cut(raw.link_label.trim(), NOTICE_LABEL_MAX) : "";
  return {
    version,
    kind: raw.kind,
    message,
    link_url,
    link_label: link_url ? (label || (link_url === NOTICE_SUPPORT_MAILTO ? "כתבו לנו" : "לפרטים")) : null,
    ends_at,
  };
}

/** localStorage, or null when the browser refuses it. */
export function safeLocal() {
  try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; }
}
/** sessionStorage, or null when the browser refuses it. */
export function safeSession() {
  try { return typeof window !== "undefined" ? window.sessionStorage : null; } catch { return null; }
}

/** Info and warning can be closed; the close is remembered by version, so an edited notice shows again. */
export function isDismissible(notice) {
  return !!notice && notice.kind !== "maintenance";
}

export function isDismissed(notice, store = safeLocal()) {
  if (!isDismissible(notice) || !store) return false;
  try { return store.getItem(NOTICE_DISMISS_KEY) === String(notice.version); } catch { return false; }
}

export function dismissNotice(notice, store = safeLocal()) {
  if (!isDismissible(notice) || !store) return;
  try { store.setItem(NOTICE_DISMISS_KEY, String(notice.version)); } catch { /* blocked storage — it closes for this page only */ }
}

/**
 * The cached answer, `{ fresh, data }`: `fresh` is true when it is younger
 * than five minutes. `data` is whatever the server said (null included —
 * "no notice" is an answer worth caching too).
 */
export function readNoticeCache(store = safeSession(), now = Date.now()) {
  if (!store) return { fresh: false, data: null };
  try {
    const raw = store.getItem(NOTICE_CACHE_KEY);
    if (!raw) return { fresh: false, data: null };
    const v = JSON.parse(raw);
    if (!v || typeof v.at !== "number") return { fresh: false, data: null };
    const age = now - v.at;
    return { fresh: age >= 0 && age < NOTICE_CACHE_MS, data: v.data ?? null };
  } catch {
    return { fresh: false, data: null };
  }
}

export function writeNoticeCache(data, store = safeSession(), now = Date.now()) {
  if (!store) return;
  try { store.setItem(NOTICE_CACHE_KEY, JSON.stringify({ at: now, data: data ?? null })); } catch { /* full or blocked */ }
}
