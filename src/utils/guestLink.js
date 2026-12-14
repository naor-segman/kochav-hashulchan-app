/**
 * A personal link for every guest (138, owner 4.10: "חשוב מאד").
 *
 * The host sends each guest their own address: the event's ordinary public
 * link with `?p=<guest token>` on it. The guest's page then greets them by
 * name and fills the RSVP form in advance; their answer lands on THEIR row in
 * the list; and the host sees who opened it.
 *
 * The token is `linkToken` on the guest row — 128 random bits, NOT the guest
 * id (ids travel in the entry-card link and are no secret). It is only valid
 * together with the event's rsvp / invite token, so it means nothing on any
 * other event. The server side is migration 20261213000300.
 *
 * A token is minted the first time the host copies or sends that guest's link
 * — never in the background. Minting is NOT sending: the token is minted
 * before WhatsApp opens (the host may then answer "לא" to "נשלח?") and by a
 * copy that may never be pasted. So "לא פתח" also needs `linkSentAt` on the
 * row, stamped only when a send is recorded (review 13.12).
 *
 * Without `p` every page behaves exactly as before: the generic links are
 * untouched.
 */
import { SHARE_LINKS, shareUrl } from "../components/share/shareLinks.js";
import { uid } from "./uid.js";

/** The query parameter that carries the guest token. */
export const PERSONAL_PARAM = "p";

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** Is this a well-formed guest token? (Shape only — the server decides.) */
export const isLinkToken = (t) => typeof t === "string" && TOKEN_RE.test(t);

/**
 * A fresh guest token: 16 random bytes as 22 URL-safe characters. Falls back
 * to a dash-less uid (same 122+ random bits) where getRandomValues is missing.
 */
export function newGuestLinkToken() {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const b = crypto.getRandomValues(new Uint8Array(16));
    let s = "";
    for (const x of b) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  return uid().replace(/-/g, "");
}

/** The guest token on a guest page's address, or null. */
export function readPersonalToken(search) {
  const t = (new URLSearchParams(search || "").get(PERSONAL_PARAM) || "").trim();
  return isLinkToken(t) ? t : null;
}

/** `url` with the guest token on it; `url` unchanged without one. */
export function withPersonalToken(url, token) {
  if (!url || !isLinkToken(token)) return url;
  const [path, hash] = url.split("#");
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${PERSONAL_PARAM}=${encodeURIComponent(token)}${hash !== undefined ? "#" + hash : ""}`;
}

/**
 * `url` with the guest token taken off — for anything the guest may pass on,
 * such as the calendar file's link (review 13.12): a forwarded calendar entry
 * would carry their token, and every open of it would stamp their view.
 */
export function withoutPersonalToken(url) {
  if (!url) return url;
  try {
    const u = new URL(url);
    if (!u.searchParams.has(PERSONAL_PARAM)) return url;
    u.searchParams.delete(PERSONAL_PARAM);
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * The links a personal token can ride: the pages that resolve one (the RSVP
 * form, and the invite-token pages — save-the-date, invitation, site). The
 * entry card has its own personal scheme (?g=), the gift and album pages have
 * nothing personal to show.
 */
export const PERSONAL_LINK_KEYS = new Set(["saveTheDate", "invitation", "site", "rsvp"]);

/**
 * Give every guest in `ids` (all guests when omitted) a token if they have
 * none. Returns the SAME array when nothing was added, so a caller can skip
 * the write.
 *
 * @param {object[]} guests
 * @param {Iterable<string>} [ids]
 * @returns {object[]}
 */
export function withLinkTokens(guests, ids) {
  const list = Array.isArray(guests) ? guests : [];
  const want = ids ? new Set(ids) : null;
  let changed = false;
  const out = list.map(g => {
    if (!g || (want && !want.has(g.id)) || isLinkToken(g.linkToken)) return g;
    changed = true;
    return { ...g, linkToken: newGuestLinkToken() };
  });
  return changed ? out : list;
}

/**
 * Make sure one guest has a token, writing it through patchEvent when it is
 * new. Returns the token. The write is a functional update, so a token minted
 * a moment ago by another click is kept rather than replaced.
 */
export function ensureGuestLinkToken(guest, patchEvent) {
  if (isLinkToken(guest?.linkToken)) return guest.linkToken;
  const token = newGuestLinkToken();
  patchEvent(e => {
    const cur = (e.guests || []).find(g => g.id === guest.id);
    if (!cur || isLinkToken(cur.linkToken)) return e;
    return { ...e, guests: e.guests.map(g => (g.id === guest.id ? { ...g, linkToken: token } : g)) };
  });
  return token;
}

/**
 * The guest list with this guest's personal link REPLACED (owner 13.12: "כפתור
 * החלפת קישור") — for a link that went to the wrong person or was forwarded.
 *
 * The old token is dropped outright. It does NOT go into `linkTokenAliases`:
 * those are the tokens of rows merged into this one (guestDuplicates.js), and
 * the server keeps resolving them on purpose. A replaced token must stop
 * resolving — after the change syncs, the old link opens the general page,
 * with no name, no prefilled form and no answer filed under this row
 * (personal_link_guest, migration 20261213000300). Aliases already on the row
 * stay: those links were the guest's own and nobody asked to revoke them.
 *
 * `linkSentAt` goes too: the new link has not been sent, so "לא פתח" must not
 * be said about it. And the row is stamped `linkReplacedAt`: the view rows
 * (guest_link_views) are keyed by guest id, not by token, so the old link's
 * opens are still there — linkViewOf counts only a view whose last open is
 * AFTER the replace, or "צפה בהזמנה" would describe a link that is dead.
 * Returns the same array for an unknown id.
 *
 * @param {object[]} guests
 * @param {string} guestId
 * @param {string} [token]  the new token — minted by the caller once, so a
 *                          functional patch run twice writes the same one
 * @param {number} [at]     the replace time (ms) — passed for the same reason
 */
export function replaceGuestLinkToken(guests, guestId, token = newGuestLinkToken(), at = Date.now()) {
  const list = Array.isArray(guests) ? guests : [];
  if (!list.some(g => g?.id === guestId)) return list;
  return list.map(g => {
    if (g?.id !== guestId) return g;
    const { linkSentAt, ...rest } = g;   // eslint-disable-line no-unused-vars
    return { ...rest, linkToken: token, linkReplacedAt: at };
  });
}

/**
 * One guest's personal address for a link key ("rsvp" by default).
 * null when the event has no token for that page or the guest has no token.
 */
export function personalLinkUrl(ev, guest, origin, key = "rsvp") {
  if (!PERSONAL_LINK_KEYS.has(key) || !isLinkToken(guest?.linkToken)) return null;
  const def = SHARE_LINKS.find(l => l.key === key);
  const token = def && ev?.tokens?.[def.tokenKey];
  if (!token) return null;
  return withPersonalToken(shareUrl(def, origin, token), guest.linkToken);
}

/**
 * What the host sees about one guest's personal link:
 *   "viewed"    — the guest opened it ("צפה בהזמנה")
 *   "notOpened" — a personal link was recorded as SENT and not opened yet
 *                 ("לא פתח")
 *   ""          — nothing to say: no link, or one minted / copied but never
 *                 recorded as sent, or the views are not known
 *
 * @param {object} guest
 * @param {Map<string, object>|null} views  guest id → view row (null: not loaded)
 */
export function linkViewStatus(guest, views) {
  if (linkViewOf(guest, views)) return "viewed";
  if (!isLinkToken(guest?.linkToken) || !guest?.linkSentAt || !views) return "";
  return "notOpened";
}

/**
 * The guest list with this guest's personal link recorded as sent at `at` —
 * for the write that records the send itself (the host's "כן" on the
 * messages screen, markInvitationSent), so the two land in ONE patch. The
 * stamp alone says nothing: linkViewStatus also needs the token, which the
 * same send minted in an earlier patch. Returns the same array for an
 * unknown id.
 */
export function stampLinkSent(guests, guestId, at) {
  const list = Array.isArray(guests) ? guests : [];
  if (!list.some(g => g?.id === guestId)) return list;
  return list.map(g => (g?.id === guestId ? { ...g, linkSentAt: at } : g));
}

/**
 * This guest's view row, if any — under their own id, or under an id of a row
 * merged into theirs (`formerIds`, src/utils/guestDuplicates.js).
 *
 * After "החליפו קישור" (`linkReplacedAt`) a row whose LAST open is not later
 * than the replace is an open of the old link and does not count. One gap is
 * left on purpose: until the replace syncs, the server still resolves the old
 * token, so an open in those seconds counts — the view row has no token to
 * tell the two apart.
 */
export function linkViewOf(guest, views) {
  if (!views?.get || !guest) return undefined;
  const cut = Number(guest.linkReplacedAt) || 0;
  for (const id of [guest.id, ...(Array.isArray(guest.formerIds) ? guest.formerIds : [])]) {
    const v = views.get(id);
    if (v && (!cut || Date.parse(v.lastViewedAt) > cut)) return v;
  }
  return undefined;
}

export const VIEW_LABEL = { viewed: "צפה בהזמנה", notOpened: "לא פתח" };

/**
 * A stage link ({ key, url } from linkForStage) made personal for one guest
 * token — when that page can take one. Anything else comes back as it was.
 */
export function personalize(link, token) {
  if (!link?.url) return "";
  return PERSONAL_LINK_KEYS.has(link.key) ? withPersonalToken(link.url, token) : link.url;
}
