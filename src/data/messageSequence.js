import { hasDefiniteArticle } from "../utils/hebrewPrefix.js";
// Paths come from the ONE list of public links, never retyped here. The message
// screen building "/rsvp/" by hand while ShareLinksScreen built it from this
// list is two copies of every guest-facing URL — bug class 6.
import { SHARE_LINKS, shareUrl } from "../components/share/shareLinks.js";
import { ALBUM_ENABLED } from "./features.js";

/**
 * The message sequence a host actually sends.
 *
 * Everything here works today with manual WhatsApp sending — the host taps a
 * guest, WhatsApp opens with the text ready, they press send. What automated
 * sending would add is only the last step; the sequence, the templates, the
 * audiences, the per-guest sent-state and the cost estimate are the same
 * either way. Building them now means connecting a provider later is a
 * connection, not a project.
 *
 * Templates use {{placeholders}} filled from the event and the guest.
 *
 * `when` uses a plain HYPHEN-MINUS in ranges, never an en-dash.
 *
 * This one is a plain defect rather than a judgement call — unlike the spaced
 * slash elsewhere in the codebase, where the reading order turns out to be fine
 * and only the fraction reading breaks. Measured in the browser:
 *
 *   "3–6 חודשים לפני"   the cluster renders 6–3
 *   "3-6 חודשים לפני"   the cluster renders 3-6
 *
 * There is no reading of "6–3" under which it means three to six. An en-dash is
 * an Other Neutral, so N1 resolves it RTL between two European numbers and
 * swaps them; a hyphen-minus is a European Separator, W4 folds the three into a
 * single number run, and the range survives.
 */

export const MESSAGE_STAGES = [
  {
    key: "saveTheDate",
    label: "שמרו את התאריך",
    icon: "calendar",
    when: "3-6 חודשים לפני",
    audience: "all",
    body: "היי {{שם}} 👋\n\nשומרים לכם את התאריך!\n{{אירוע}} — {{תאריך}}\n\nהפרטים המלאים בקרוב 💛\n{{קישור}}",
  },
  {
    key: "invitation",
    label: "הזמנה",
    icon: "mail",
    when: "4-6 שבועות לפני",
    audience: "all",
    // Warmer since 6.10 (owner: the sample on the home page — this exact text —
    // read "יבשה בלי סמיילים או קצת שמחה"). The home page shows THIS body.
    body: "היי {{שם}} 👋\n\nשמחים להזמין אתכם ל{{אירוע}}! 🎉💛\n📅 {{תאריך}}\n📍 {{מקום}}\n\nנשמח שתאשרו הגעה כאן 👇\n{{קישור}}",
  },
  {
    key: "reminder1",
    label: "תזכורת ראשונה",
    icon: "bell",
    when: "שבועיים לפני",
    // Only chase the people who haven't answered — messaging everyone again is
    // what makes guests mute the thread.
    audience: "pending",
    body: "היי {{שם}} 🙂\n\nעדיין לא קיבלנו את אישור ההגעה שלכם ל{{אירוע}}.\nנשמח אם תעדכנו — זה לוקח שנייה:\n{{קישור}}",
  },
  {
    key: "reminder2",
    label: "תזכורת אחרונה",
    icon: "clock",
    when: "שבוע לפני",
    audience: "pending",
    body: "היי {{שם}},\n\nאנחנו סוגרים מספרים מול המקום — נשמח לדעת אם תגיעו ל{{אירוע}}:\n{{קישור}}\n\nתודה! 💛",
  },
  {
    key: "details",
    label: "פרטי הגעה",
    icon: "pin",
    when: "2-3 ימים לפני",
    // Only the people who are actually coming need directions and a table.
    audience: "confirmed",
    // 🗺️ {{קישור}} is the event SITE — navigation, parking, the schedule — and
    // it is the stage the site exists for. Before 28.9 this message carried no
    // link at all and the site was sent to almost nobody. On its own line so
    // that, if the site is unpublished, the whole line leaves (renderTemplate
    // drops a line whose placeholder emptied and left no letter behind).
    //
    // {{כרטיס}} (צ): each guest's personal entry card — the QR the door
    // scanner reads. It reached guests only through the seating screen's
    // per-table WhatsApp list, which showed five. Same one-line shape: with no
    // invitation token there is no card, and the line leaves.
    body: "היי {{שם}} 👋\n\nמתרגשים לקראת {{אירוע}}!\n📅 {{תאריך}}\n📍 {{מקום}}\n🗺️ {{קישור}}\n\n{{שולחן}}\n{{כרטיס}}\nנתראה! 🎉",
  },
  {
    key: "thanks",
    label: "תודה אחרי האירוע",
    icon: "heart",
    when: "1-2 ימים אחרי",
    audience: "arrived",
    // 📸 {{קישור}} is the shared ALBUM: the day after is exactly when guests
    // are holding the photos, and the album had no door — ShareLinksScreen's own
    // comment calls it "a finished feature with no door on it". Same one-line
    // shape as above, so no album token means no dangling line.
    // With the album hidden (172) the message is the thank-you alone — no
    // "send us photos" line pointing at a page that is not offered.
    body: ALBUM_ENABLED
      ? "היי {{שם}} 💛\n\nתודה ענקית שהייתם איתנו ב{{אירוע}} — זה לא היה אותו דבר בלעדיכם!\n\nצילמתם? נשמח לתמונות:\n📸 {{קישור}}"
      : "היי {{שם}} 💛\n\nתודה ענקית שהייתם איתנו ב{{אירוע}} — זה לא היה אותו דבר בלעדיכם!",
  },
];

export const stageByKey = key => MESSAGE_STAGES.find(s => s.key === key) || null;

/* ── Which link each stage carries ────────────────────────────────────────────
 *
 * Checklist 88. MessagesScreen used to pick ONE link for all six stages — the
 * RSVP token if there was one, else the event site — so "שמרו את התאריך", sent
 * three to six months out, asked guests to confirm attendance at an event whose
 * invitation did not exist yet, and the event site was sent to almost nobody:
 * only to hosts who had turned RSVP off.
 *
 * Each stage now names the links that MATCH IT, best first. The first one that
 * will actually work when a guest taps it wins; if none will, the stage goes
 * out with no link rather than with a link to a page that says "הדף עדיין לא
 * פורסם" — which is what an unpublished announcement renders.
 *
 *   saveTheDate  the save-the-date page, else the site. NEVER the RSVP form:
 *                the message itself says "הפרטים המלאים בקרוב".
 *   invitation   the designed invitation — but only when it will SHOW the
 *                RSVP button, because this message says "נשמח שתאשרו הגעה".
 *                Otherwise the RSVP form directly.
 *   reminder1/2  the RSVP form. These exist to get an answer.
 *   details      the event site — navigation, parking, the schedule.
 *   thanks       the shared album.
 */
export const STAGE_LINKS = {
  saveTheDate: ["saveTheDate", "site"],
  invitation:  ["invitation", "rsvp"],
  reminder1:   ["rsvp"],
  reminder2:   ["rsvp"],
  details:     ["site"],
  thanks:      ALBUM_ENABLED ? ["album"] : [],
};

/**
 * Will this link work for a guest RIGHT NOW, for this stage?
 * A token is not enough: a page with an `enabled` flag that is off renders a
 * "not published yet" screen, and sending that is worse than sending nothing.
 */
function linkWorks(key, ev, stageKey) {
  const t   = ev?.tokens || {};
  const ann = ev?.announcements || {};
  switch (key) {
    case "saveTheDate": return !!t.invite && !!ann.saveTheDate?.enabled;
    case "invitation":
      return !!t.invite && !!ann.invitation?.enabled
        // In the invitation stage the text asks for an answer, so the page has
        // to be able to take one.
        && (stageKey !== "invitation" || (!!ann.invitation?.showRsvp && !!t.rsvp));
    case "site":        return !!t.invite && !!ev?.eventSite?.enabled;
    case "rsvp":        return !!t.rsvp;
    case "album":       return ALBUM_ENABLED && !!t.album;
    default:            return false;
  }
}

/**
 * The link a stage's message carries, or null when none of its links would work.
 *
 * @returns {{ key: string, label: string, url: string } | null}
 */
export function linkForStage(stageKey, ev, origin) {
  for (const key of STAGE_LINKS[stageKey] || []) {
    if (!linkWorks(key, ev, stageKey)) continue;
    const def = SHARE_LINKS.find(l => l.key === key);
    if (!def) continue;
    const token = ev.tokens[def.tokenKey];
    return { key, label: def.label, url: shareUrl(def, origin, token) };
  }
  return null;
}

export const AUDIENCES = {
  all:       { label: "כל האורחים",        match: () => true },
  pending:   { label: "שטרם אישרו",        match: g => (g.rsvp || "pending") === "pending" || g.rsvp === "maybe" },
  confirmed: { label: "שאישרו הגעה",       match: g => g.rsvp === "confirmed" },
  arrived:   { label: "שהגיעו בפועל",      match: g => !!g.arrived },
};

export const audienceLabel = key => AUDIENCES[key]?.label || AUDIENCES.all.label;

/** Guests a stage should go to — always excluding those who declined. */
export function audienceFor(stage, guests) {
  const match = (AUDIENCES[stage.audience] || AUDIENCES.all).match;
  return (guests || []).filter(g => g.rsvp !== "declined" && match(g));
}

/** Only guests with a usable phone can actually receive anything. */
export function reachable(guests) {
  return (guests || []).filter(g => (g.phone || "").replace(/\D/g, "").length >= 9);
}

/**
 * Fill a template for one guest.
 * Unknown placeholders are removed rather than left as literal {{…}} in a
 * message a guest will read.
 */
export function renderTemplate(body, { event, guest, table, link, card }) {
  // Null-prototype: a plain object resolves {{constructor}} and {{toString}}
  // through Object.prototype, which would put "function Object() { [native
  // code] }" into a message a guest reads. Templates are host-editable.
  const map = Object.assign(Object.create(null), {
    "שם":     guest?.name || "",
    "אירוע":  event?.name || "האירוע",
    "תאריך":  event?.date || "",
    "מקום":   event?.venue || "",
    "שולחן":  table?.name ? `השולחן שלכם: ${table.name}` : "",
    "קישור":  link || "",
    // Labelled like {{שולחן}}: a bare URL in the middle of a message says
    // nothing about what it is for.
    "כרטיס":  card ? `כרטיס הכניסה האישי שלכם (הציגו בכניסה): ${card}` : "",
  });
  const get = key => (Object.hasOwn(map, key) ? map[key] : "");

  // A line that existed only to carry a placeholder must LEAVE when the
  // placeholder is empty. The date and the venue are not required fields —
  // EventSetupScreen marks only the name required — so an invitation sent
  // before the hall is booked went out as:
  //
  //     אתם מוזמנים לחתונה של דנה ואורי!
  //     📅
  //     📍
  //
  // The blank-line collapse below cannot catch that, because the line is not
  // blank: it still holds the emoji. Measured on the real templates.
  //
  // Only lines that HELD a placeholder are eligible, so a decorative line the
  // host wrote themselves is never removed; and a line is dropped only when
  // nothing with a letter or a digit survived in it.
  const dropEmptied = (rendered, original) => {
    const out = rendered.split("\n"), src = original.split("\n");
    if (out.length !== src.length) return rendered;   // a value carried a newline
    return out.filter((line, i) =>
      !(/\{\{/.test(src[i]) && !/[\p{L}\p{N}]/u.test(line))).join("\n");
  };

  const filled = String(body || "")
    // In Hebrew an attached prefix letter absorbs the definite article, so
    // "אתם מוזמנים ל" + "החתונה של דנה" has to read "לחתונה של דנה".
    //
    // Only when the ה really IS the article, though. Testing `startsWith("ה")`
    // stripped it from any name that merely begins with one: an event called
    // "הילה ואור" went out to every guest as "מוזמנים לילה ואור", and
    // "היכל התרבות" became "ביכל התרבות". The event name is free text, so the
    // rule is anchored to the event-type nouns the app itself prefixes with ה.
    // The lookbehind allowed start-of-line, whitespace or "(" — so a prefix
    // letter carried by a conjunction ("ול{{אירוע}}") was skipped and went out
    // as "ולהחתונה". Templates are host-editable, so that shape is reachable.
    // ו and ש are the two letters that attach in front of a prefix letter.
    .replace(/(?<=^|[\s(]|[וש])([לבכ])\{\{\s*([^}]+?)\s*\}\}/gm, (_, prefix, key) => {
      const v = get(key);
      return prefix + (hasDefiniteArticle(v) ? v.slice(1) : v);
    })
    .replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, key) => get(key));

  return dropEmptied(filled, String(body || ""))
    // A removed placeholder can leave a stranded blank line.
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** wa.me deep link, or null when the number is unusable. */
export function whatsappLink(phone, text) {
  // Written with a country code ("+44 7911 123", as a guest's foreign number
  // is stored — 192): never a local number, whatever its length.
  const dialled = /^\s*(?:\+|00)/.test(String(phone || ""));
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length < 9) return null;
  d = d.replace(/^00/, "");
  let intl;
  // Same redundant trunk zero as parseGuestList: "+972 (0)52…" digitises to
  // 9720521234567, which is a dead wa.me link.
  if (d.startsWith("9720"))     intl = "972" + d.slice(4);
  else if (d.startsWith("972")) intl = d;                       // already Israeli
  else if (d.startsWith("0"))   intl = "972" + d.slice(1);       // local form
  else if (d.length === 9 && !dialled) intl = "972" + d;         // local, no zero
  // Anything else already carries its own country code. Relatives abroad are
  // normal at Israeli weddings, and forcing 972 onto a US number produced a
  // link to an account that does not exist.
  else                          intl = d;
  return "https://wa.me/" + intl + "?text=" + encodeURIComponent(text || "");
}

/* ── What an automated send would cost ────────────────────────────────────────
 *
 * There is no function here any more, deliberately. `estimateCost()` lived at
 * this spot with tests and NO CALLER anywhere in src/ — created three commits
 * before the one whose entire subject was removing a dead export, which a review
 * was right to point out. `n * rate` is not worth carrying as speculative code;
 * the RESEARCH is, and that is what stays.
 *
 * WHERE THE RATE COMES FROM, stated precisely, because an earlier version of
 * this note said "THE RATE IS NOW MEASURED, NOT GUESSED" and could not support
 * it: outbound HTTP to Meta is blocked from this environment, so nothing here
 * was ever fetched or measured.
 *
 * It is READ OFF THE RATE CARD THE OWNER SUPPLIED — Meta's official per-country
 * CSV, Israel (972/IL): $0.0353 per MARKETING template, $0.0053 per UTILITY
 * template. A primary source, and better than the 0.12 it replaced, which was
 * openly a guess ("a realistic mid-market figure") and landed close.
 *
 * The shekel figures are OURS and are the soft part: ~3.7₪/$ is an assumption
 * nobody has sourced, so ₪0.13 and ₪0.02 move with the exchange rate. Price a
 * package off the DOLLAR rate. At the rounded shekel numbers the
 * marketing:utility gap reads as 6.5x; on the dollars it is 6.7x.
 *
 * Assume the marketing rate for any ceiling: an event invitation is a
 * business-initiated message to someone who never opted in, which is what Meta
 * classifies as marketing. That gap is the single largest lever in the whole
 * messaging feature — see WORKPLAN, and checklist item 34.
 *
 * Only TEMPLATES are charged. Replies from a guest, and anything sent inside
 * the 24-hour window their reply opens, are free, so a bot conversation costs
 * nothing beyond the message that started it.
 *
 * Scale to check the arithmetic against: 650 guests over three rounds is ~2,000
 * sends. "Unlimited messages" is how a package quietly loses money.
 * ──────────────────────────────────────────────────────────────────────────── */
