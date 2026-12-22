/**
 * Parse a pasted guest list.
 *
 * The list people actually have is a WhatsApp contact export, a copied phone
 * list, or a column pasted out of a spreadsheet — all of which carry a phone
 * number next to the name. Typing hundreds of phone numbers by hand afterwards
 * is the part hosts give up on, so the parser reads them when they are there
 * and quietly ignores the format they arrived in.
 *
 * Understood per line:
 *   דוד לוי
 *   דוד לוי, 050-1234567
 *   דוד לוי - 0501234567
 *   דוד לוי	+972 50 123 4567     (tab separated, i.e. a spreadsheet column)
 *   0501234567 דוד לוי           (phone first)
 *   ~דוד לוי                     (WhatsApp export prefixes unsaved contacts)
 *   דוד לוי 501234567            (Excel ate the leading zero)
 *   דוד לוי+1 (שרה לוי)          (a guest row is a GROUP — see below)
 *   דוד לוי +2 (שרה, יונתן)
 *   משפחת לוי (דוד ושרה)
 *   דוד לוי 0501234567 שרה כהן 0521234567   (two people on one line)
 *
 * A row is a GROUP, not a person: `count` is how many SEATS it takes and
 * `companions` holds the names of everyone in it except the main guest — the
 * exact shape guestSeatNames() in eventHelpers.js expands for name tags. Both
 * fields are OMITTED from a row that declared no companions, so a plain
 * "דוד לוי" line still produces exactly `{ name, phone }` and nothing
 * downstream has to learn a new shape for the common case.
 */
import { naturalize, splitParty } from "./naturalGuestLine.js";

// Bidi control marks. Copying an RTL line out of WhatsApp or a spreadsheet
// carries LRM/RLM/isolates that sit INVISIBLY between the name and the "+1",
// so every pattern below missed by one character with nothing on screen to
// explain why.
const BIDI_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// Israeli mobile/landline, with or without +972, spaces, dashes or brackets.
// Israeli mobile/landline with any mix of spaces, dashes and brackets, plus
// the 00972 / +972 international forms. Separators are allowed between every
// group because real pasted lists use all of them ("050-123-45-67").
//
// The digit boundaries are load-bearing. Without them "05012345678" — one digit
// too many, i.e. a typo — matched its first ten digits: the guest got SOMEONE
// ELSE'S number stored as fact, and the leftover "8" was appended to their name.
// A number that is not exactly a phone number now matches nothing and stays
// visible in the name, where the host can see it and fix it.
//
// The `\(?0?\)?` is the redundant trunk zero in "+972 (0)52-123-4567" — how an
// Israeli writes their own number on a business card, and what a contacts
// export produces. normalizePhone has handled that form for a long time and has
// its own test for it; the parser never actually fed it one, so the line landed
// with the digits still in the guest's name.
const PHONE_RE = /(?<!\d)(?:(?:\+|00)?972[-.\s]?\(?0?\)?[-.\s]?|0)\(?(?:[23489]|5\d|7\d)\)?(?:[-.\s]?\d){7}(?!\d)/;

// Excel treats a phone column as a number and eats the leading zero, so half
// the lists people paste carry "501234567" instead of "0501234567". Nine digits
// opening with a mobile prefix (05x / 07x without its zero) is unambiguous;
// nothing else is accepted without the zero — see the rejects in the test file.
const BARE_MOBILE_RE = /(?<!\d)[57]\d(?:[-.\s]?\d){7}(?!\d)/;

// Relatives abroad are normal at an Israeli wedding. The Israeli pattern above
// never matched their numbers, so the digits stayed glued into the guest's NAME
// — printed that way on the name tag and the entrance list, and unreachable
// from the messages screen. normalizePhone already handles these correctly.
const INTL_PHONE_RE = /(?:\+|00)\d{1,3}(?:[-.\s]?\d){6,12}/;

/** Normalise to the local 0XXXXXXXXX form the rest of the app uses. */
export function normalizePhone(raw) {
  // Dialled with a country code ("+44…", "0044…") — never a local number.
  const international = /^\s*(?:\+|00)/.test(String(raw || ""));
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  // Strip the international dialling prefix FIRST — "00972…" starts with "0"
  // and used to be returned untouched, producing wa.me/9720972…
  digits = digits.replace(/^00/, "");
  // "+972 (0)52-123-4567" is how Israelis write their own number on a business
  // card, and it is what a contacts export produces. The country code is
  // followed by a REDUNDANT trunk zero, so stripping only "972" left "0" +
  // "0521234567" = "00521234567" — stored on the guest, printed in the list and
  // written into the Excel export.
  if (digits.startsWith("9720")) return "0" + digits.slice(4);
  if (digits.startsWith("972"))  return "0" + digits.slice(3);
  if (digits.startsWith("0"))   return digits;
  // A bare 9-digit number is a local one missing its leading zero — unless it
  // was written with a country code: "+44 7911 123" is not 0447911123 (192,
  // G-07, where that zero sent the guest's invitation to a stranger).
  return digits.length === 9 && !international ? "0" + digits : digits;
}

/**
 * The phone as it is STORED on a guest (192): the local 0XXXXXXXXX form for an
 * Israeli number, and "+<digits>" for one dialled with a country code.
 *
 * normalizePhone is the KEY two numbers are compared by, and it drops the "+".
 * Stored that way, "+44 7911 123" became "447911123" — and read back, nine
 * bare digits are a local number missing its zero (normalizePhone gave
 * 0447911123, whatsappLink wa.me/972447911123: a stranger in Israel). The "+"
 * is what says "foreign"; it is also how the host wrote it. Idempotent, and
 * normalizePhone(storedPhone(x)) === normalizePhone(x), so every comparison
 * is unchanged.
 */
export function storedPhone(raw) {
  const n = normalizePhone(raw);
  if (!n) return "";
  return /^\s*(?:\+|00)/.test(String(raw || "")) && !n.startsWith("0") ? "+" + n : n;
}

/** Strip decoration the source added rather than the person's actual name. */
function cleanName(s) {
  return String(s || "")
    // Strip WhatsApp's "~", bullets and "1." numbering — but only a SHORT run
    // of digits, so an unmatched phone number is left visible in the name
    // rather than silently deleted.
    // Emoji a host decorates a list with ("👰 נועה כהן") — on a name tag they
    // print as boxes (192, G-09). Skin tones, joiners and the emoji selector go
    // with them.
    .replace(/\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}]|\u200D|\uFE0F/gu, " ")
    .replace(/^[~•*·\s]+/, "")
    .replace(/^\d{1,2}[.)]\s*/, "")
    .replace(/^[-–—\s]+/, "")
    // Removing the phone leaves its separator behind ("שרה כהן -"), so trailing
    // punctuation has to go too — otherwise it lands in the guest's name.
    .replace(/[\s\-–—:;,.|]+$/, "")
    // Only straight/curly double quotes. A geresh is part of the name in
    // ג'ורג' and צ'רלי — stripping ' turned those into גורג and צרלי.
    // Only a quote that is NOT sitting between two Hebrew letters. The blanket
    // strip turned ד"ר into דר and עו"ד into עוד ("more"), which then printed
    // on the name tag — the same mistake the geresh comment above describes.
    .replace(/(?<![\u0590-\u05FF])["“”](?![\u0590-\u05FF])/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// "+1", "+ 2", "עמיר+1" — the plus is glued to the name as often as not.
// The (?!\d) is what keeps it away from a phone: "+972…" must NOT read as
// "+97 companions", and a bare "+9" followed by more digits is never a count.
// "+2 ילדים", "+1 בן זוג" (195.1): the noun goes with the number — left
// behind, "אבי לוי + אשתו + 2 ילדים" was a guest called "…אשתו ילדים". A
// partner noun is the one seat whose name is not known yet.
const PLUS_RE = /\+\s*(\d{1,2})(?!\d)(?:\s*(?:(ילדים|ילדות|ילד|ילדה|אנשים|איש|נפשות|מלווים|מלוות|נוספים|נוספות|חברים|חברות|אורחים)|(בן\s*\/\s*בת\s+זוג|בן\s+זוג|בת\s+זוג|מלווה(?:\s*\/\s*ת)?))(?=\s|$))?/u;

// A guest row can hold at most this many seats — the same ceiling seatCount()
// in guestForm.js enforces, so a typo'd "+99" cannot create a row the edit
// form then silently clamps to something else.
const MAX_SEATS = 50;

/**
 * Split the names inside "(…)" into people.
 *
 * `expected` is the count declared by a "+N" when there was one. If the commas
 * alone already produced that many names we stop there and never touch the
 * spaces — "+1 (מיכל ציוני)" is ONE companion with a surname, not two people.
 */
// "בן/בת זוג", "בן זוג", "מלווה/ת" — ONE seat whose name the host does not know
// yet. Its slash is not a separator: split on it, "+1 (בן/בת זוג)" became
// three seats named "בן" and "בת זוג" (fourth review 30.9). Kept as an empty
// name, so the seat is counted and the review asks for the name.
const PARTNER_RE = /^(?:(?:בן|בת)(?:\s*\/\s*(?:בן|בת))?\s+זוג|מלווה(?:\s*\/\s*ת)?)$/u;
function splitCompanions(raw, expected) {
  const parts = String(raw || "")
    .split(/\s*[,;|•]\s*/).map(s => s.trim()).filter(Boolean)
    .flatMap(p => (PARTNER_RE.test(p) ? [""] : p.split(/\s*\/\s*/).filter(Boolean)));
  if (expected != null && parts.length >= expected) return parts;
  return parts.flatMap(splitOnVav);
}

/**
 * "דני ורונית" is two people. Hebrew glues the conjunction onto the next word,
 * so the only signal is a following word that starts with ו.
 *
 * Known and accepted false positive: "(רונית ורד)" reads as רונית + רד, because
 * at the level of the string it is identical to "(דני ורונית)". Written the
 * ordinary way — "(רונית וורד)" or "(רונית, ורד)" — both come out right. The
 * alternative rule (demand three letters after the ו) breaks "(אבי ודן)", and
 * losing a real seat is worse than a name the host can see and correct.
 */
function splitOnVav(part) {
  const words = part.split(/\s+/);
  for (let i = 1; i < words.length; i++) {
    const rest = words[i].startsWith("ו") ? words[i].slice(1) : "";
    if (rest.length < 2) continue;
    return [words.slice(0, i).join(" "), [rest, ...words.slice(i + 1)].join(" ")];
  }
  return [part];
}

/** Every phone on the line, Israeli forms only, in order. */
const PHONE_G = new RegExp(`${PHONE_RE.source}|${BARE_MOBILE_RE.source}`, "g");

/**
 * One line, two people: "ציון ציוני 0501234567 מיכל ציוני 0521111111".
 *
 * It used to collapse into a single guest called
 * "ציון ציוני מיכל ציוני 0521111111" — one person invented, one person lost, and
 * a phone number printed as part of a name. Rejecting the line instead would
 * lose both of them just as silently, and the data is not actually ambiguous:
 * two complete Israeli numbers with a name beside each is two guests. So we
 * split. The cut goes AFTER each number when the line opens with a name, and
 * BEFORE each number when it opens with a number — those are the two layouts a
 * copied column produces. Anything more tangled falls through as one row, which
 * is no worse than before.
 */
function splitPeople(line) {
  const ms = [...line.matchAll(PHONE_G)];
  if (ms.length < 2) return [line];

  const nameFirst = /\p{L}/u.test(line.slice(0, ms[0].index));
  const cuts = nameFirst
    ? ms.slice(0, -1).map(m => m.index + m[0].length)
    : ms.slice(1).map(m => m.index);

  const segs = [];
  let prev = 0;
  for (const c of cuts) { segs.push(line.slice(prev, c)); prev = c; }
  segs.push(line.slice(prev));
  return segs.filter(s => s.trim());
}

/**
 * A line that is not a guest.
 *
 * MEASURED, on 21 lines written the way people actually send them: three of
 * the failures were section headers becoming guests — "צד כלה:" and
 * "=== חברים מהצבא ===" and "סה״כ 120 איש" each landed in the list as a person.
 * Every real Israeli guest list is built out of exactly these, so a paste of
 * 200 names arrived with a handful of nonsense rows scattered through it, and
 * the host had to find them by eye.
 *
 * Kept deliberately narrow — a line only counts as noise when it CANNOT be a
 * name. Dropping a real guest is far worse than leaving a header in, and the
 * review step downstream can show a header the host disagrees with.
 */
// "צד כלה:" / "=== צד חתן ===" — a line that opens a new part of the list.
// "— חברים מהצבא —" — one dash of any kind on each side, spaced (192, G-09):
// became a guest called "חברים מהצבא".
const DASH_WRAPPED = /^[-–—]+\s+\p{L}[^\d]*\s+[-–—]+$/u;
function isSectionHeading(line) {
  const t = line.trim();
  return (/:\s*$/.test(t) && !/\d/.test(t) && /\p{L}/u.test(t))
    || (/^[=\-*_~#•]{2,}/.test(t) && /[=\-*_~#•]{2,}\s*$/.test(t) && /\p{L}/u.test(t))
    || DASH_WRAPPED.test(t);
}

function isNoiseLine(line) {
  const t = line.trim();
  if (!t) return true;
  // Nothing but punctuation, dashes, equals signs, dots.
  if (!/[\p{L}\d]/u.test(t)) return true;
  // A heading: ends in a colon and carries no digits ("צד כלה:", "משפחה:").
  if (/:\s*$/.test(t) && !/\d/.test(t)) return true;
  // Wrapped in decoration: "=== חברים ===", "--- צד חתן ---", "*** ***".
  if (/^[=\-*_~#•]{2,}/.test(t) && /[=\-*_~#•]{2,}\s*$/.test(t)) return true;
  if (DASH_WRAPPED.test(t)) return true;
  // A total, not a person.
  if (/^(סה["״']?כ|סך הכל|בסך הכל|total)(?=[\s:.,-]|$)/i.test(t)) return true;
  // A spreadsheet's header row: every cell a column name. "שם⇥טלפון⇥כמות"
  // became a guest called "טלפון" (fifth review 30.9).
  if (t.includes("\t")) {
    const cells = t.split("\t").map(c => c.trim()).filter(Boolean);
    if (cells.length >= 2 && cells.every(c => HEADER_WORDS.has(c.toLowerCase()))) return true;
  }
  return false;
}
const HEADER_WORDS = new Set([
  "שם", "שם מלא", "שם פרטי", "שם משפחה", "שם האורח", "אורח", "אורחים", "טלפון", "נייד", "מספר טלפון",
  "טלפון נייד", "כמות", "מספר אורחים", "מספר מקומות", "מקומות", "כמה", "קבוצה", "צד", "הערות", "הערה",
  "מלווים", "שמות המלווים", "מייל", "אימייל", "סטטוס", "הגעה", "מנה", "שולחן",
  // The row-number column and the abbreviated forms a real sheet uses (sixth
  // review 30.9: "#⇥שם⇥טלפון" imported a guest called "טלפון").
  "#", "מס'", "מס׳", "מס", "מספר", "מס' טלפון", "מס׳ טלפון", "כמות אורחים", "מס' אורחים", "מס׳ אורחים",
  "מספר סידורי", "no", "no.",
  "name", "full name", "phone", "mobile", "count", "guests", "seats", "group", "side", "notes", "email", "table",
]);

/**
 * How many seats this line asks for, written the way Israelis write it.
 *
 * The "+N" form was the only one the parser knew, and it is not the common one.
 * Measured, all of these were ignored AND left their digits glued into the
 * name — "משפחת כהן 4" became a guest called "משפחת כהן 4" with one seat:
 *
 *   משפחת כהן 4          משפחת כהן - 4 אנשים        דנה כהן x2
 *   דנה כהן (2)          דנה כהן * 2                 משפחת לוי — 3 איש
 *
 * Returns { count, rest } with the notation removed, or null when the line
 * says nothing about a count. A bare trailing number is only read as a count
 * when it is small: a line ending in "1985" is a year or a house number, and
 * a line ending in a long run of digits is a phone this function never sees
 * (the phone is pulled off before we get here).
 */
const COUNT_FORMS = [
  // "x2" / "X2" / "×2" / "*2", with or without a space
  /[\sxX×*]\s*(?<!\d)(\d{1,2})\s*$/,
  // "(2)" — a bracket holding ONLY a number is a count, never a note
  /\(\s*(?<!\d)(\d{1,2})\s*\)\s*$/,
  // "- 4 אנשים" / "— 3 איש" / "4 אנשים" / "2 מקומות"
  /[-–—]?\s*(?<!\d)(\d{1,2})\s*(?:אנשים|איש|נפשות|מקומות|כיסאות)\s*$/,
  // a bare small number at the end of the line
  /\s(?<!\d)(\d{1,2})\s*$/,
];

// A street line ends in a HOUSE number, not a seat count. Israeli guest lists
// carry addresses, because the same note doubles as the list for the driver, and
// "רחוב הרצל 15" parsed as fifteen seats — fifteen phantom chairs and fifteen
// phantom meals from one line.
//
// The word boundary here is a lookahead, NOT \b. `\w` stays ASCII even under
// /u, so ב is a non-word character and `\b` after a Hebrew letter never
// matches — measured: /^רחוב\b/u.test("רחוב הרצל 15") is false. That is the
// same trap that once stopped the "סה״כ" noise guard from ever firing.
const ADDRESS_START = /^\s*(?:רחוב|רח['\u05F3]?|שדרות|שד['\u05F3]?|דרך|סמטת|סמטה|כביש|שכונת)(?=\s|$)/u;

// A count is only unambiguous when the line SAYS it is one: an explicit
// multiplier, brackets, or a seat noun. COUNT_FORMS[0] accepts a plain space as
// its separator, so "the bare trailing number" is not one form but two — which
// is why this guard is keyed on the matched TEXT and not on the form index.
const EXPLICIT_COUNT = /[xX\u00D7*()]|אנשים|איש|נפשות|מקומות|כיסאות/u;

/** Two spellings of one name compare equal: case, runs of spaces (NBSP too),
 *  and the Hebrew gershayim/geresh against the ASCII quote — "ד״ר כהן" and
 *  "ד"ר כהן" were two guests with no duplicate flag (sixth review 30.9). */
export const nameMatchKey = (s) => String(s ?? "").trim().toLowerCase()
  .replace(/\s+/g, " ").replace(/[״"]/g, '"').replace(/[׳']/g, "'");

function readCount(rest, { explicitOnly = false } = {}) {
  const bareOk = !explicitOnly && !ADDRESS_START.test(rest);
  for (const re of COUNT_FORMS) {
    const m = rest.match(re);
    if (!m) continue;
    if (!bareOk && !EXPLICIT_COUNT.test(m[0])) continue;
    // "דנה בת 12" is an age, not twelve seats (sixth review 30.9).
    if (!EXPLICIT_COUNT.test(m[0]) && /(?:^|\s)(?:בת|בן)\s*$/u.test(rest.slice(0, m.index))) continue;
    const n = parseInt(m[1], 10);
    if (!Number.isFinite(n) || n < 2) continue;   // "1" adds nothing; 0 is not a count
    const stripped = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length);
    // Never let the count eat the whole line: "4 אנשים" with no name is not a
    // guest, and returning an empty name here would drop a row the host can
    // still see and fix.
    if (!/\p{L}/u.test(stripped)) continue;
    return { count: n, rest: stripped };
  }
  return null;
}

/**
 * "דנה + יוסי" — a plus followed by a NAME, not a number.
 *
 * The existing PLUS_RE only reads "+2". This is the same thought written the
 * other way round, and it is at least as common in a phone's notes app. The
 * name after the plus becomes a companion, which is exactly what the host
 * meant and what the printed place card needs.
 */
// The plus glued to the name too — "יוסי+אשתו", "דנה+יוסי" (195.1).
const PLUS_NAME_RE = /(?:\s|(?<=\p{L}))\+\s*([\p{L}][\p{L}\s'"״׳-]{0,40})$/u;

/**
 * One tab-separated line from a spreadsheet.
 *
 * MEASURED as completely broken: "דנה כהן ⇥ 0501234567 ⇥ 2" produced a guest
 * called "דנה כהן 2" with no phone and one seat. Tabs were being rewritten to
 * " , " before anything looked at them, which threw away the one piece of
 * structure a spreadsheet paste actually has — that each field means one
 * thing. Excel is the single most likely place a 300-name list already exists,
 * so this path is worth reading as COLUMNS rather than as prose.
 *
 * No header row is required and no column order is assumed: a field that is a
 * phone is the phone, a field that is a small bare number is the count, and
 * the longest remaining field with letters in it is the name. Anything it
 * cannot place is left for the ordinary path.
 */
function parseColumns(line) {
  const cells = line.split("\t").map(c => c.trim()).filter(Boolean);
  if (cells.length < 2) return null;

  let phone = "", count = null, nameCell = "", extra = [];
  const morePhones = [];
  for (const cell of cells) {
    const pm = cell.match(PHONE_RE) || cell.match(INTL_PHONE_RE) || cell.match(BARE_MOBILE_RE);
    if (!phone && pm && pm[0].trim() === cell.trim()) { phone = storedPhone(pm[0]); continue; }
    // "050-1234567, 052-7654321" in one cell — a household's two numbers. Not
    // a whole-cell match, so it fell through to "a stray number column" and
    // BOTH numbers were lost (91). The first is the guest's phone; the rest
    // go to the notes, where the host can see them.
    const many = phonesIn(cell);
    if (many) {
      for (const p of many) { if (!phone) phone = p; else if (p !== phone) morePhones.push(p); }
      continue;
    }
    if (count == null && /^\d{1,2}$/.test(cell)) {
      const n = parseInt(cell, 10);
      if (n >= 1 && n <= MAX_SEATS) { count = n; continue; }
    }
    if (!/\p{L}/u.test(cell)) continue;          // a stray number column
    if (cell.length > nameCell.length) { if (nameCell) extra.push(nameCell); nameCell = cell; }
    else extra.push(cell);
  }

  // The name cell is read like any typed line — its "+1 (רותי)" is a companion,
  // not part of the name. Read raw, "גיל גולן+1 (רותי)" stayed the guest's name
  // and רותי was dropped (fourth review 30.9).
  // A spreadsheet has its own count column, so a BARE number in the name cell
  // is part of the name ("דנה בת 12", "בית כנסת 5" — fifth review 30.9: 12
  // seats). A count the cell SAYS is one — "+2", "(2)", "x2", "3 איש" — is
  // still read (sixth review 30.9: turning bare numbers off had turned those
  // off too, and "סבתא (2)" imported one seat).
  const person = parseOnePerson(nameCell, { bareCount: false });
  if (!person) return null;

  const row = { name: person.name, phone: phone || person.phone };
  // A count column and a "+N" in the name cell say the same thing; take the
  // larger, the same way the names win over the number everywhere else.
  const seats = Math.min(MAX_SEATS, Math.max(count || 1, person.count || 1));
  if (seats > 1) { row.count = seats; row.companions = (person.companions || []).slice(0, seats - 1); }
  if (morePhones.length) row.notes = extraPhonesNote(morePhones);
  if (person.unsure) row.unsure = true;
  return row;
}

/** Every phone in a cell that holds NOTHING but phones and separators, or null. */
const PHONE_ANY_G = new RegExp(`${PHONE_RE.source}|${INTL_PHONE_RE.source}|${BARE_MOBILE_RE.source}`, "g");
function phonesIn(cell) {
  const ms = [...String(cell).matchAll(PHONE_ANY_G)];
  if (ms.length < 2) return null;
  if (String(cell).replace(PHONE_ANY_G, "").replace(/[\s,;/|\-–—]+/g, "")) return null;
  return ms.map(m => storedPhone(m[0]));
}

/** The note an extra number is kept in: one string the host reads as written. */
export function extraPhonesNote(phones) {
  const list = [...new Set(phones)];
  return (list.length > 1 ? "טלפונים נוספים: " : "טלפון נוסף: ") + list.join(", ");
}

/** One person / group. Returns null when there is nobody to seat. */
function parseOnePerson(segment, { bareCount = true } = {}) {
  // Israeli form first — it is the common case and the more specific pattern.
  // Only if that misses do we look for a foreign number, and only then for a
  // local number whose leading zero was eaten by a spreadsheet.
  const m = segment.match(PHONE_RE) || segment.match(INTL_PHONE_RE) || segment.match(BARE_MOBILE_RE);
  const phone = m ? storedPhone(m[0]) : "";
  // The phone comes out FIRST, before the "+N" is read: "+1 212 555 1234" is a
  // foreign number, and reading its "+1" as a companion count would both invent
  // a seat and destroy the number.
  let rest = m ? segment.replace(m[0], " ") : segment;
  // The ways people write "who comes with whom" ("בא עם", "ואשתו", "ועוד 2",
  // "ומשפחה 4", "זוג", "אריאל ומיכל ישראל"), rewritten into the shapes read
  // below — 154, naturalGuestLine.js.
  rest = naturalize(rest);

  const plus = rest.match(PLUS_RE);
  if (plus) rest = rest.replace(plus[0], " ");
  let declared = plus ? parseInt(plus[1], 10) : null;
  // "+N" is that many MORE than the people the line names outside a bracket
  // (195.1): "דניאל ואודליה +1" is three seats, "אבי + אשתו + 2 ילדים" four.
  // A bracket after it names the +N itself, as it always did.
  const extra = declared;

  // "דנה + יוסי" — the plus with a name after it rather than a number.
  let plusNames = [];
  // Every "+ name" group at the end, not only the last: "דנה כהן + בת זוג
  // + ילד" read only "+ ילד", and the guest was called "דנה כהן + בת זוג"
  // with one seat too few (91). Peeled from the right, kept in line order.
  // Read next to a "+2" as well (195.1) — it used to be skipped there.
  for (let pn = rest.match(PLUS_NAME_RE); pn; pn = rest.match(PLUS_NAME_RE)) {
    // Not filtered for empty names: "+ בת זוג" IS a seat, whose name is the
    // empty string (fifth review 30.9 — filtered, the seat was lost and
    // "+ בת זוג" stayed in the guest's name).
    const names = splitCompanions(pn[1], null);
    if (!names.length) break;
    plusNames = names.concat(plusNames);
    rest = rest.slice(0, pn.index) + " " + rest.slice(pn.index + pn[0].length);
  }

  // The LAST "(…)" on the line — "דוד (מהעבודה) +1 (שרה)" means שרה.
  const parens = [...rest.matchAll(/\(([^)]*)\)/g)];
  const paren  = parens.length ? parens[parens.length - 1] : null;
  let companions = paren ? splitCompanions(paren[1], declared) : [];

  // With no "+N" to say otherwise, a single-item bracket is a NOTE, not a
  // person: "דוד לוי (החבר מהעבודה)" is one guest. Only a bracket that clearly
  // lists more than one name is read as companions.
  // Cut by INDEX, not by String.replace: replace() would delete the FIRST
  // bracket with that text while `paren` is the LAST one, which on a repeated
  // bracket removes the wrong half of the line.
  // A partner placeholder is a person too: "דנה (בן/בת זוג)" is two seats.
  const usesParen = paren && (declared != null || companions.length >= 2 || companions.includes(""));
  if (usesParen) rest = rest.slice(0, paren.index) + " " + rest.slice(paren.index + paren[0].length);
  else companions = [];
  // "+1 בן זוג" — the +1 is the partner, name not known yet.
  if (plus?.[3] && !usesParen) companions = [""];

  // "משפחת לוי (דוד ושרה)" — the family is the two people named, not a third
  // seat for the word "משפחת". The owner's rule (1.10, 117): every name is a
  // person and the seats are the names. With no count stated, the first name
  // becomes the row (with the family's surname when it has none of its own)
  // and the rest are its companions: "דוד לוי" + "שרה", 2 seats. A stated
  // count ("+2", "x3") is the host's own number and is left as it was.
  if (declared == null && usesParen && companions.length >= 2 && companions.every(Boolean)) {
    const label = cleanName(rest.replace(/[,;|]+/g, " "));
    const fam = label.match(/^משפחת\s+(.+)$/u);
    if (fam) {
      const [first, ...others] = companions;
      rest = /\s/.test(first.trim()) ? first : `${first} ${fam[1]}`;
      companions = others;
    }
  }

  // Only look for the other count notations once the "+N" and the bracket are
  // gone, so "+1 (שרה)" is never re-read as a trailing number. These state
  // the TOTAL ("משפחת כהן 5", "דניאל ואודליה (2)").
  let total = null;
  if (declared == null && !companions.length) {
    const c = readCount(rest, { explicitOnly: !bareCount });
    if (c) { total = c.count; rest = c.rest; }
  }

  let name = cleanName(rest.replace(/[,;|]+/g, " "));
  if (!name) return null;
  // A line that is only a phone number gives us nobody to seat.
  if (!/\p{L}/u.test(name)) return null;

  // "דניאל ואודליה", "דני ומיכל כהן", "Dan & Maya" — several people in the
  // name itself (195.1); next to a "+2 (…)" too ("מיכאל וגבריאל +2 (רפאל,
  // אוריאל)" is four).
  let partners = [];
  let unsure = false;
  const party = splitParty(cleanName(rest.replace(/[;|]+/g, " ")));
  if (party?.main) { name = party.main; partners = party.companions; }
  else if (party?.unsure) unsure = true;

  // The names win when they disagree with the number: "+1 (שרה, יונתן)" is
  // three seats. A "+2" with no names is three seats and no names to show.
  const named = partners.length + plusNames.length;
  const seats = extra != null
    ? 1 + named + Math.max(extra, companions.length)
    : Math.max(total || 1, 1 + named + companions.length);
  const all = [...partners, ...companions, ...plusNames];
  const count = Math.min(MAX_SEATS, seats);
  const row = { name, phone };
  // `count` is clamped to MAX_SEATS; `companions` has to be clamped WITH it, or
  // a bracket holding 60 names produces companions.length 60 against count 50 —
  // the one shape the rest of the app treats as impossible
  // (companions.length <= count - 1). Absurd input, but every downstream reader
  // re-clamping is not the same as the gateway being right.
  if (count > 1) { row.count = count; row.companions = all.slice(0, count - 1); }
  // Could be one person or two ("כהן, דוד" / "רונית ורד") — the review asks.
  if (unsure) row.unsure = true;
  return row;
}

/* Excel and Google Sheets copy a cell that holds a line break, a tab or a quote
 * as a QUOTED field — `"דנה כהן⏎ויוסי"`, with `""` for a quote inside. Split on
 * newlines as it stood, one guest became two: `"דנה כהן` with no phone and
 * `ויוסי"` with it (sixth review 30.9). Only a tab-separated paste is read this
 * way, and only a quote that OPENS a field: ד"ר in the middle of a name is
 * left alone. */
function unquoteSheet(text) {
  if (!text.includes("\t") || !text.includes('"')) return text;
  let out = "", i = 0;
  while (i < text.length) {
    const atStart = i === 0 || text[i - 1] === "\t" || text[i - 1] === "\n";
    if (atStart && text[i] === '"') {
      let j = i + 1, cell = "", closed = false;
      while (j < text.length) {
        if (text[j] === '"') {
          if (text[j + 1] === '"') { cell += '"'; j += 2; continue; }
          closed = true; j++; break;
        }
        cell += text[j]; j++;
      }
      // A quote that never closes, is followed by more text in the same cell,
      // or would swallow more than a few lines, was not Excel's quoting —
      // leave the text exactly as typed rather than merge guests.
      const breaks = (cell.match(/\n/g) || []).length;
      if (!closed || breaks > 4 || (j < text.length && !/[\t\r\n]/.test(text[j]))) { out += text[i]; i++; continue; }
      out += cell.replace(/\s*[\r\n]+\s*/g, " ").replace(/\t/g, " ");
      i = j;
      continue;
    }
    out += text[i]; i++;
  }
  return out;
}

/* A sheet's first column is very often the row number: 1, 2, 3… Read as a
 * small bare number, it became the seat count — row 17 was seventeen seats, and
 * it won over the real count column further right (sixth review 30.9). A first
 * column that counts up by one down every tab-separated row is a row number,
 * not a party size; one row alone cannot say, and is left as it was. */
function hasRowNumbers(lines) {
  const firsts = [];
  for (const l of lines) {
    if (!l || !l.includes("\t") || isNoiseLine(l)) continue;
    const m = l.split("\t")[0].trim().match(/^(\d{1,5})\.?$/);
    if (!m) return false;
    firsts.push(parseInt(m[1], 10));
  }
  if (firsts.length < 2) return false;
  return firsts.every((n, i) => i === 0 || n === firsts[i - 1] + 1);
}

/* A line copied out of a WhatsApp chat carries the message header:
 * "[12/11/2026, 21:04:11] אמא: …" (iPhone) or "12/11/2026, 21:04 - אמא: …"
 * (Android). It became part of the guest's NAME (192, G-09). Only a header
 * that opens the line, with a date AND a time, and a sender of at most 40
 * characters, is taken off. */
const CHAT_HEADER = /^\[?\d{1,2}[./-]\d{1,2}[./-]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp]\.?[Mm]\.?)?\]?\s*(?:[-–]\s*)?[^:\n]{1,40}?:\s*/u;
const stripChatHeader = (line) => line.replace(CHAT_HEADER, "");

/* "דוד לוי, שרה כהן, יוסי מזרחי" — full names in a row, separated by commas:
 * that many guests (192, G-09). It became ONE guest with one seat. Only when
 * EVERY item is a name of two to four words and the line holds no digit, no
 * bracket and no "+": "שרה כהן, 054…" is a name and a phone, and "כהן, דוד"
 * (surname first) is one person.
 *
 * …and only when no item DESCRIBES someone. Two to four words is also the
 * shape of "אמא של הכלה", "שכן מהבניין" and "תל אביב": split, "רונית לוי, אמא
 * של הכלה" became two guests — the second one fake, and not flagged (192,
 * regression of the rule above). A name followed by such a description is one
 * guest with the description as the row's note, which the review shows.
 *
 * Returns { names, note } or null (not a comma list: read the line as before). */
// Words that describe a person rather than name one. Whole words only, so a
// name that merely starts the same way ("חברון", "אמאל") is not caught.
const DESCRIBES = new Set([
  "של", "עם", "גם", "בלי", "ועוד", "שלי", "שלו", "שלה", "שלנו", "שלהם", "שלהן",
  "שכן", "שכנה", "שכנים", "שכנות", "השכן", "השכנה", "השכנים",
  "חבר", "חברה", "חברים", "חברות", "החבר", "החברה", "חברו", "חברתו", "חברתה",
  "אמא", "אבא", "סבא", "סבתא", "דודה", "הדוד", "הדודה", "בעל", "אשת", "אישה",
  "הכלה", "החתן", "הורי", "הורים", "ההורים", "אחות", "אחי", "אחיו", "אחותו",
  "מנהל", "מנהלת", "המנהל", "המנהלת", "מורה", "המורה", "רופא", "רופאה", "עובד", "עובדת",
  "בוס", "קולגה", "צוות", "הצוות", "מהעבודה", "מהצבא", "מהבניין", "מהשכונה",
  "מהלימודים", "מהתיכון", "מהגן", "מהכיתה", "מהמשרד", "מהקהילה", "מבית", "מהבית",
]);
// Places of two words or more — one word is never taken for a full name anyway.
const PLACES = new Set([
  "תל אביב", "תל אביב יפו", "באר שבע", "ראשון לציון", "פתח תקווה", "פתח תקוה",
  "בני ברק", "רמת גן", "בת ים", "כפר סבא", "ראש העין", "הוד השרון", "קריית אונו",
  "קרית אונו", "אור יהודה", "נס ציונה", "זכרון יעקב", "זיכרון יעקב", "קריית שמונה",
  "קרית שמונה", "קריית גת", "קרית גת", "מעלה אדומים", "ביתר עילית", "בית שמש",
  "גבעת שמואל", "רמת השרון", "קריית ביאליק", "קרית ביאליק", "קריית מוצקין",
  "קרית מוצקין", "קריית ים", "קרית ים", "קריית אתא", "קרית אתא", "טירת כרמל",
  "מגדל העמק", "בית שאן", "אור עקיבא", "מבשרת ציון", "כפר יונה", "אבן יהודה",
  "באר יעקב", "רמת ישי", "קריית מלאכי", "קרית מלאכי", "קריית ארבע", "קרית ארבע",
  "גני תקווה", "כוכב יאיר", "צור יגאל", "רמת השרון", "נוף הגליל", "מודיעין עילית",
  "גבעת זאב", "אלפי מנשה", "קרני שומרון", "שערי תקווה", "בית אל", "עמק חפר",
]);
/* One-word cities (192 r3). "עדי לוי, חיפה הדר" split into a second, fake
 * guest "חיפה הדר", and "שרה לוי, ירושלים" became the guest "שרה לוי
 * ירושלים": a city is never a name, wherever it stands in the item. */
const CITIES = new Set([
  "ירושלים", "חיפה", "חולון", "אשדוד", "אשקלון", "רחובות",
  "הרצליה", "רעננה", "מודיעין", "טבריה", "נצרת", "עפולה", "צפת", "עכו", "נהריה",
  "דימונה", "אופקים", "נתיבות", "שדרות", "יבנה", "לוד", "רמלה",
  "גדרה", "קיסריה", "חדרה", "יקנעם", "סחנין", "רהט", "קצרין", "מעלות",
  "בנימינה", "פרדסיה", "גבעתיים", "תל-אביב", "מצפה",
  "בירושלים", "בחיפה", "בתל-אביב", "מירושלים", "מחיפה", "מאילת", "מנתניה",
]);
/* Cities that are also first names count only when they ARE the whole item.
 * Inside CITIES, "דוד כהן, אילת לוי" became one guest with the note "אילת
 * לוי" — Ayelet dropped out of the list unflagged — and three names with
 * her in the middle merged into one (192 r3 verify). "שרה לוי, אילת" is
 * still a note: a lone word is never a full name. */
const CITY_NAMES = new Set([
  "אילת", "שוהם", "ירוחם", "ערד", "נתניה", "כרמיאל", "אריאל", "אלעד", "טייבה", "חריש",
]);
/* A place named "גבעת …", "כפר …", "קרית …" — the first word says it is a
 * place, whatever follows ("עדי לוי, גבעת עדה" made a fake guest, 192 r3). None
 * of these opens a person's name. */
const PLACE_OPENERS = new Set([
  "גבעת", "כפר", "קרית", "קריית", "רמת", "מושב", "קיבוץ", "מעלה", "מצפה", "נאות",
]);
/* A kinship word OPENING an item that goes on with a name is how people are
 * listed, not described: "סבא משה, סבתא רחל" are two guests, and "אבא אבן"
 * is a name (192 r3: "אבא אבן, דוד כהן" became one guest "אבא אבן דוד
 * כהן", unflagged). Alone, or with "של"/"שלי" after it, it describes. */
const KIN_TITLES = new Set(["אמא", "אבא", "סבא", "סבתא", "דודה"]);
const describes = (p) => {
  if (PLACES.has(p)) return true;
  const w = p.split(/\s+/);
  if (w.some(x => CITIES.has(x))) return true;
  if (w.length === 1 && CITY_NAMES.has(w[0])) return true;
  if (w.length > 1 && PLACE_OPENERS.has(w[0])) return true;
  return w.some((x, i) => DESCRIBES.has(x) && !(i === 0 && w.length > 1 && KIN_TITLES.has(x)));
};

function commaNames(line) {
  if (/[\d()+]/.test(line) || !line.includes(",")) return null;
  const parts = line.split(/\s*,\s*/).map(p => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const isName = (p) => {
    const w = p.split(/\s+/);
    return w.length >= 2 && w.length <= 4 && w.every(x => /^\p{L}[\p{L}'"״׳-]*$/u.test(x));
  };
  if (!isName(parts[0])) return null;
  const rest = parts.slice(1);
  // A description FIRST is the way that guest is known ("השכן דוד, שרה
  // כהן"): a guest like the others. Read whole, it merged two guests into one
  // four-word name that nothing flagged (192 r3).
  if (rest.every(p => isName(p) && !describes(p))) return { names: parts, note: "" };
  if (describes(parts[0])) return null;
  // "רונית לוי, אמא של הכלה" / "דוד לוי, תל אביב": one guest, the rest a note.
  if (rest.every(p => describes(p))) return { names: [parts[0]], note: rest.join(", ") };
  return null;
}

/**
 * @returns {{name: string, phone: string, count?: number, companions?: string[], unsure?: true}[]}
 *   one entry per group. `count` / `companions` appear only when the line
 *   declared companions, so an ordinary line is still exactly `{name, phone}`.
 *   `unsure` only when the line could be one person or two (195.1) — the
 *   review flags it.
 */
export function parseGuestList(text) {
  const out  = [];
  const seen = new Map();   // name|phone → index in out
  // Same person pasted twice collapses — but the key is name+phone, not one
  // or the other: spouses share a household line, and keying on phone alone
  // silently dropped the second of them. When the two copies disagree on the
  // party, the larger one is kept: "דנה כהן" then "דנה כהן +1" kept the first,
  // one seat (fifth review 30.9). And the NAMES of both are kept: taking the
  // larger row whole dropped "(יוסי)" from "דנה כהן +1 (יוסי)" when "דנה כהן +2"
  // followed (sixth review 30.9).
  const add = (row) => {
    const key = `${nameMatchKey(row.name)}|${row.phone}`;
    if (!seen.has(key)) { seen.set(key, out.length); out.push(row); return out.length - 1; }
    const i = seen.get(key);
    const [big, small] = (row.count || 1) > (out[i].count || 1) ? [row, out[i]] : [out[i], row];
    const companions = [...(big.companions || [])];
    for (const n of small.companions || []) {
      if (!n || companions.includes(n)) continue;
      const slot = companions.indexOf("");
      if (slot >= 0) companions[slot] = n; else companions.push(n);
    }
    const count = Math.min(MAX_SEATS, Math.max(big.count || 1, companions.length + 1));
    const merged = { ...big };
    if (count > 1) { merged.count = count; merged.companions = companions.slice(0, count - 1); }
    if (!merged.notes && small.notes) merged.notes = small.notes;   // an extra phone (91)
    out[i] = merged;
    return i;
  };

  const lines = unquoteSheet(String(text || "")).split(/\r?\n/).map(l => l.replace(BIDI_RE, "").trim());
  const numbered = hasRowNumbers(lines);
  // The one guest the previous line made, while it still has no phone.
  let waitingForPhone = -1;
  for (const line0 of lines) {
    // Two "משפחת כהן" under "צד כלה:" and "צד חתן:" are two families: merged,
    // one family's seats vanished before the review could flag the pair
    // (sixth review 30.9). The merge is within a section; across sections both
    // rows reach the review, which marks them as a possible duplicate.
    if (line0 && isSectionHeading(line0)) { seen.clear(); waitingForPhone = -1; continue; }
    if (!line0 || isNoiseLine(line0)) { waitingForPhone = -1; continue; }
    const raw = stripChatHeader(numbered && line0.includes("\t") ? line0.replace(/^[^\t]*\t/, "").trim() : line0);
    if (!raw) continue;

    // A spreadsheet paste is COLUMNS. Read it as columns first; only if that
    // cannot make sense of the line do we flatten the tabs and read it as
    // prose, which is what always used to happen and is what lost the phone.
    if (raw.includes("\t")) {
      const row = parseColumns(raw);
      if (row) { add(row); continue; }
    }

    // A line that is only a phone, right under a name that has none: the
    // contact-card layout ("דנה כהן⏎050-1234567"). Read alone, the phone line
    // made nobody and was dropped (sixth review 30.9).
    if (waitingForPhone >= 0 && !/\p{L}/u.test(raw)) {
      const pm = raw.match(PHONE_RE) || raw.match(INTL_PHONE_RE) || raw.match(BARE_MOBILE_RE);
      if (pm && !raw.replace(pm[0], "").replace(/[\s\-–—.,;:|()]/g, "")) {
        out[waitingForPhone] = { ...out[waitingForPhone], phone: storedPhone(pm[0]) };
        waitingForPhone = -1;
        continue;
      }
    }
    waitingForPhone = -1;

    const line = raw.replace(/\t/g, " , ");

    const made = [];
    const commas = commaNames(line);
    for (const segment of commas ? commas.names : splitPeople(line)) {
      const parsed = parseOnePerson(segment);
      const row = parsed && commas?.note
        ? { ...parsed, notes: [parsed.notes, commas.note].filter(Boolean).join(" · ") }
        : parsed;
      if (row) { made.push({ i: add(row), phone: row.phone }); continue; }
      // "דנה כהן 050-1234567 052-7654321": the split made a second "person" of
      // nothing but the second number, who was nobody — and the number was
      // dropped without a trace (91). It is the previous guest's other phone.
      const last = made[made.length - 1];
      const pm = !/\p{L}/u.test(segment) && (segment.match(PHONE_RE) || segment.match(BARE_MOBILE_RE));
      if (last && pm && !segment.replace(pm[0], "").replace(/[\s,;/|\-–—]+/g, "")) {
        const p = storedPhone(pm[0]);
        const g = out[last.i];
        if (p !== g.phone) {
          const prev = String(g.notes || "").match(/^(?:טלפון נוסף|טלפונים נוספים): (.*)$/u);
          out[last.i] = { ...g, notes: extraPhonesNote([...(prev ? prev[1].split(", ") : []), p]) };
        }
      }
    }
    if (made.length === 1 && !made[0].phone && !out[made[0].i].phone) waitingForPhone = made[0].i;
  }

  return out;
}

/** Seats the paste will actually take — a "+1" row is two of them. */
export function countSeats(rows) {
  return (rows || []).reduce((n, r) => n + (r.count || 1), 0);
}

/** How many of the parsed rows came with a phone — shown before importing. */
export function countWithPhone(rows) {
  return (rows || []).filter(r => r.phone).length;
}
