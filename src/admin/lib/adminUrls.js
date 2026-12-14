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

/* "קישורים מהירים — כשמשהו לא עובד" (spec night2 §2.3 section 6). Hebrew label
   first, the service in parentheses after it. A project ref and a site name are
   not secrets. The two Netlify site names were READ from the Netlify account
   (13–14.12, read-only), not guessed: kochav-hashulchan-app serves
   plan.unica-events.co.il, unica-plan-admin serves the panel. The domain
   registrar's login page is left out: no URL for it is recorded anywhere in
   the repo or WORKPLAN, and a guessed login link is worse than none. */
export const SUPABASE_PROJECT_REF = "dtvumvfeeldhwrsnebsh";
const SB = `https://supabase.com/dashboard/project/${SUPABASE_PROJECT_REF}`;
export const NETLIFY_SITES = { customer: "kochav-hashulchan-app", admin: "unica-plan-admin" };
const deploys = (name) => `https://app.netlify.com/projects/${name}/deploys`;

export const QUICK_LINKS = [
  { key: "users", label: "משתמשים וכניסות", service: "Supabase → Authentication → Users", url: `${SB}/auth/users` },
  { key: "db", label: "מסד הנתונים", service: "Supabase", url: SB },
  { key: "functions", label: "יומני הפונקציות בשרת", service: "Supabase → Edge Functions", url: `${SB}/functions` },
  { key: "storage", label: "קבצים", service: "Supabase → Storage", url: `${SB}/storage/buckets` },
  { key: "deploys-customer", label: "פרסומי האתר ללקוחות", service: "Netlify", url: deploys(NETLIFY_SITES.customer) },
  { key: "deploys-admin", label: "פרסומי אתר הניהול", service: "Netlify", url: deploys(NETLIFY_SITES.admin) },
  { key: "ai-billing", label: "חיוב שימוש ב־AI", service: "Anthropic", url: "https://console.anthropic.com/settings/billing" },
  { key: "site", label: "האתר ללקוחות", service: null, url: CUSTOMER_ORIGIN },
  { key: "privacy", label: "מדיניות הפרטיות", service: null, url: `${CUSTOMER_ORIGIN}/privacy` },
];
export const FUNCTION_LOGS_URL = `${SB}/functions/purge-event-photos/logs`;
