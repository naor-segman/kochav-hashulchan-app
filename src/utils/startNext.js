/* Where a service page's "start" button wants to go once the event exists
 * (192 MP-07). "בנו אתר בחינם" (/services/event-site) opened the same generic
 * start form as everything else, and the new event then opened on its front
 * page — one more step away from the site they came to build. Same for
 * "פתחו דף מתנה" (/services/gifts): the gift page's link is on the links
 * screen. A short whitelist: anything else is the front page, as before. */
const NEXT = {
  site: { screen: "site",  say: "בונים את אתר האירוע" },
  gift: { screen: "share", say: "פותחים את דף המתנה" },
};

/** The `next` a /start link asked for, or "" (read from a query string). */
export function startNextFromSearch(search) {
  try {
    const n = new URLSearchParams(search || "").get("next");
    return n && Object.hasOwn(NEXT, n) ? n : "";
  } catch {
    return "";
  }
}

/** What the start form says will follow, or "". */
export function startNextSay(next) {
  return Object.hasOwn(NEXT, next || "") ? NEXT[next].say : "";
}

/** The address the new event opens on. */
export function startDestination(eventId, next) {
  return Object.hasOwn(NEXT, next || "") ? `/events/${eventId}/${NEXT[next].screen}` : `/events/${eventId}`;
}
