/* Addresses the panel sends people to (WORKPLAN 176, spec §4.3, §4.5).

   The panel runs on its own site (admin-site/, spec D4), so a link or an
   emailed redirect that means "the customer site" cannot be built from
   location.origin — on the admin site that is the admin site. One constant,
   so the day the customer domain changes there is one line to change.

   The guest-page links are NOT re-invented here: they are the customer app's
   own list (components/share/shareLinks.js — the rows a host copies) and its
   own shareUrl(), pointed at the customer origin. */
import { COMPANY } from "../../data/company.js";
import { SHARE_GROUPS, shareUrl } from "../../components/share/shareLinks.js";

export const CUSTOMER_ORIGIN = COMPANY.site;

/** Where a password-reset email sends the customer: the customer site's own screen. */
export const CUSTOMER_RESET_URL = `${CUSTOMER_ORIGIN}/reset-password`;

/** The links a host sends to guests, as the host's share screen lists them. */
const GUEST_LINKS = SHARE_GROUPS.find((g) => g.id === "guests")?.links ?? [];

/**
 * One row per guest-facing link: its label and, when the event has the token,
 * the public URL ("פתיחה כמו אורח"); url null = "לא נוצר".
 * `tokens` is admin_event_detail's guest_tokens ({invite, rsvp, gift, album}) —
 * the server hands out only these; the staff links can write to the event.
 */
export function guestPageLinks(tokens = {}) {
  return GUEST_LINKS.map((l) => {
    const t = tokens?.[l.tokenKey];
    return { key: l.key, label: l.label, tokenKey: l.tokenKey, url: t ? shareUrl(l, CUSTOMER_ORIGIN, t) : null };
  });
}

/** The staff links: shown as "פעיל" / "לא נוצר" only, never opened from here. */
export const STAFF_LINKS = [
  { key: "collab", tokenKey: "collab", label: "טבלה שיתופית" },
  { key: "entrance", tokenKey: "hostess", label: "עמדת הכניסה" },
];
