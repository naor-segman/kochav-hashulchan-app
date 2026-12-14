/**
 * Unica inside the product (WORKPLAN 175) — everything the three cards say, in
 * one place, so the wording, links and photos change here and nowhere else.
 *
 * Owner (7.12): "להוסיף בשלבים מסוימים את האתר של יוניקה ופרסומות של יוניקה,
 * עמדות צילום שלנו… לחשוב על זה שיווקי נכון וחכם ולא מעמיס". And (13.12):
 * "קח משם Unica-events.co.il, תזכור את הכללים של פרסומות במקומות הנכונים, לא
 * להעמיס, שיבוא בטבעיות באתר".
 *
 * ── Where it comes from ─────────────────────────────────────────────────────
 * Read off https://unica-events.co.il on 13.12: the five stations and their
 * one-line descriptions, the Instagram account, and the WhatsApp number that
 * site publishes (050-3979268 — NOT this product's own support line in
 * company.js, 050-2296734; they are two numbers on two sites). The three
 * photos in public/unica/ are that site's own pictures of its stations, cut to
 * 320px squares (webp, ~20 KB each). No numbers are claimed here ("600+
 * אירועים" is on that site, and is theirs to make; this product does not
 * repeat a figure it has not checked — the landing-page rule).
 *
 * ── The rules the cards keep (owner + WORKPLAN 175) ─────────────────────────
 *   • Host screens only. NEVER on a page a guest opens (/rsvp, /invite, /site,
 *     the cards): that is the host's event, not our shop window.
 *   • At most three moments, one small card each, never two on one screen.
 *   • Never in the first-run flow: not on the visit the event was created,
 *     and not before the host has been walked through that screen once.
 *   • "לא עכשיו" is remembered per event and per moment.
 *   • Honest: it says who Unica is — the company behind this product.
 *
 * The name is English, like the product's own (CLAUDE.md): "Unica", never a
 * Hebrew transliteration.
 */
import { COMPANY } from "./company.js";

export const UNICA = {
  name: "Unica",
  site: "https://unica-events.co.il",
  instagram: "https://www.instagram.com/Unica.events_/",
  // International digits for wa.me, as the site's own buttons use them.
  whatsapp: "972503979268",
  // What the five stations are, in that site's words, cut to one line each.
  stations: [
    { id: "katanchik", name: "קטנצ׳יק", line: "פסלון אישי של האורחים, עם המיתוג של האירוע" },
    { id: "dejavu",    name: "Deja Vu",  line: "מגנט שסורקים — ורואים סרטון מהאירוע" },
    { id: "woody",     name: "Woody",    line: "מחזיק מפתחות מעץ, עם חריטה של התמונה" },
    { id: "snapup",    name: "Snap Up",  line: "האורחים מצלמים בעצמם, ומגנט יוצא תוך שניות" },
    { id: "mosaic",    name: "מוזאיק",   line: "מאות תמונות של האורחים שמרכיבות תמונה אחת שלכם" },
  ],
  photos: {
    katanchik: { src: "/unica/katanchik.webp", alt: "עמדת קטנצ׳יק של Unica — פסלונים של אורחים על דוכן עץ" },
    station:   { src: "/unica/station.webp",   alt: "דוכן הצילום של Unica באולם" },
    woody:     { src: "/unica/woody.webp",     alt: "מחזיקי מפתחות מעץ עם חריטה של תמונות האורחים" },
  },
};

/** Who Unica is, said once, the same way on every card. */
export const UNICA_WHO = `${UNICA.name} — החברה שמאחורי ${COMPANY.name}`;

/**
 * The three moments. Each is one card; which one (if any) a screen shows is
 * decided by unicaMomentFor() in src/utils/unicaCards.js, never here.
 *
 *   planning   — the hub, once a date is set and the host has started on
 *                suppliers ("כשמתחילים לסגור ספקים"), more than a week out.
 *   vendors    — the quotes tab: a suggested supplier, filed with photography.
 *   weekBefore — the hub, in the last week: "עוד לא סגרתם עמדת צילום?".
 *
 * `links` are the card's actions in order; each is one of "site" | "instagram"
 * | "whatsapp". Two at most — the third button is "לא עכשיו".
 */
export const UNICA_MOMENTS = {
  planning: {
    eyebrow: "רעיון לאירוע",
    title: "עמדת צילום שהאורחים לוקחים ממנה מזכרת",
    text: "פסלון אישי, מגנט עם סרטון או מחזיק מפתחות מעץ — כל אורח יוצא עם משהו משלו.",
    photo: "katanchik",
    links: ["site"],
  },
  vendors: {
    eyebrow: "ספק מוצע · צילום",
    title: "עמדות צילום ומזכרות לאורחים",
    text: "קטנצ׳יק, Deja Vu, Woody, Snap Up ומוזאיק. הצצה באתר ובאינסטגרם.",
    photo: "station",
    links: ["site", "instagram"],
  },
  weekBefore: {
    eyebrow: "ממש לפני האירוע",
    title: "עוד לא סגרתם עמדת צילום?",
    text: "שלחו הודעה, ונבדוק אם התאריך שלכם עוד פנוי.",
    photo: "woody",
    links: ["whatsapp", "site"],
  },
};

/** The label each link carries on a card. */
export const UNICA_LINK_LABEL = {
  site: "לאתר",
  instagram: "לאינסטגרם",
  whatsapp: "שאלו בוואטסאפ",
};

/**
 * The href for a link. WhatsApp opens with a first line already written —
 * the event's date when there is one, so the answer can be about that date.
 * `dateText` is the already-formatted date (fmtDate), never a Date: the date
 * is the event's calendar day and must not pass through a time zone.
 */
export function unicaHref(kind, { dateText } = {}) {
  if (kind === "site") return UNICA.site;
  if (kind === "instagram") return UNICA.instagram;
  if (kind === "whatsapp") {
    const msg = dateText
      ? `היי, הגעתי מ-${COMPANY.name}. יש לנו אירוע ב-${dateText} ואשמח לשמוע על עמדת צילום 🙂`
      : `היי, הגעתי מ-${COMPANY.name} ואשמח לשמוע על עמדת צילום 🙂`;
    return `https://wa.me/${UNICA.whatsapp}?text=${encodeURIComponent(msg)}`;
  }
  return null;
}
