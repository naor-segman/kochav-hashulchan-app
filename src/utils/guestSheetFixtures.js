/**
 * Messy guest-list spreadsheets for testing the Excel import (WORKPLAN 153).
 *
 * The owner had no real list to give (11.12) and asked for these to be built:
 * "טבלאות מגוונות, מבולגנות, באמת מאתגרות, לפעמים עם שגיאות כתיב, מילוי משהו
 * במקום לא נכון, טעות אנוש" — at 100, 200, … 1,600 guests. Every sheet comes
 * with the truth it was built from, so a test can count exactly what the
 * reader got right.
 *
 * Deterministic: the same (guests, style, seed) always gives the same sheet.
 * Test data only — imported by tests and by qa/guestSheets.mjs, never by the app.
 */

const FIRST = ["אברהם", "שרה", "יצחק", "רבקה", "יעקב", "רחל", "לאה", "דוד", "מיכל", "יונתן", "נועה", "איתי", "תמר", "אורי",
  "הדס", "עומר", "שירה", "אלון", "מאיה", "רועי", "ליאת", "גיל", "ענבל", "אסף", "קרן", "ניר", "יעל", "עידו", "רונית", "משה",
  "ג'ורג'", "צ'רלי", "אביגיל", "בת-אל", "שי", "חן", "עדי", "טל", "אריאל", "יוסף"];
const LAST = ["כהן", "לוי", "מזרחי", "פרץ", "ביטון", "אברהמי", "פרידמן", "שושן", "דהן", "אזולאי", "גבאי", "חדד", "בן דוד",
  "אוחיון", "וקנין", "רוזנברג", "גולדשטיין", "בן חמו", "אלמוג", "ששון"];
const GROUPS = ["משפחה", "חברים", "עבודה", "צבא", "שכנים", "משפחה מורחבת", "חברים מהתיכון", "עבודה של אבא"];

/** A small seeded generator (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The people behind a sheet: records whose party sizes add up to `guests`. */
export function makeTruth(guests, seed = 1) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const out = [];
  const used = new Set();
  let total = 0, i = 0;
  while (total < guests) {
    let name;
    do {
      const fam = r() < 0.18;
      name = fam ? `משפחת ${pick(LAST)}` : `${pick(FIRST)} ${pick(LAST)}`;
      if (used.has(name)) name = `${name} ${["הבן", "הנכד", "מחיפה", "מאילת", "הצעיר"][i % 5]}`;
    } while (used.has(name));
    used.add(name);
    const size = name.startsWith("משפחת") ? 3 + Math.floor(r() * 4) : (r() < 0.55 ? 2 : r() < 0.85 ? 1 : 3);
    const count = Math.min(size, guests - total);
    const phone = r() < 0.88 ? `05${pick([0, 2, 3, 4, 8])}${String(1000000 + Math.floor(r() * 8999999))}` : "";
    out.push({ name, phone, count, side: r() < 0.5 ? "bride" : "groom", group: pick(GROUPS) });
    total += count;
    i++;
  }
  return out;
}

const dashed = (p) => (p ? `${p.slice(0, 3)}-${p.slice(3)}` : "");
const BRIDE = ["צד הכלה", "כלה", "הכלה", "דנה", "צד דנה", "כלה "];
const GROOM = ["צד החתן", "חתן", "חתן.", "יוסי", "של יוסי", "החתן"];
const WORDS = { 1: "אחד", 2: "זוג", 3: "שלושה", 4: "ארבעה", 5: "חמישה", 6: "שישה" };

/**
 * The styles — each is a way real lists arrive.
 *
 *  template   our own template, filled in properly
 *  titled     a title, a date and an empty row above the header; other words for
 *             each column; an extra column we do not read (כתובת)
 *  typos      misspelt headers; the side written six ways; counts as words
 *  split      first and last name in two columns; phones as numbers that lost
 *             their leading zero (what Excel does to 0501234567)
 *  headless   no header at all — phone, name, count
 *  sections   no side column: "צד הכלה" / "צד החתן" heading rows over blocks; a
 *             header repeated mid-sheet; a total row at the end
 *  human      the errors people make: a phone typed into the name cell, name and
 *             phone swapped, two phones in one cell, "+1" in the name, the count
 *             left empty where the name says "(מיכל, אורי)", stray spaces
 *  english    English headers
 *  chaos      a different slip on almost every row, typed into the WRONG column:
 *             the side in the group column, the party size written in the notes
 *             ("מגיעים 3"), "+972" and spaced-out phones, blank rows in the
 *             middle, the same person twice, a count like "2 (זוג)"
 */
export const STYLES = ["template", "titled", "typos", "split", "headless", "sections", "human", "english", "chaos"];

/**
 * @returns {{ aoa: any[][], truth: object[] }} the sheet, and for each guest
 *          record the name, phone, count and side the reader should produce
 */
export function makeSheet(guests, style, seed = 1) {
  const truth = makeTruth(guests, seed);
  const r = rng(seed * 7 + STYLES.indexOf(style));
  const sideText = (s, i) => (s === "bride" ? BRIDE : GROOM)[i % 6];
  let aoa = [];
  const expect = truth.map(t => ({ ...t }));

  if (style === "template") {
    aoa.push(["שם מלא", "טלפון", "כמה אנשים", "צד", "קבוצה", "הערות"]);
    truth.forEach(t => aoa.push([t.name, dashed(t.phone), t.count, t.side === "bride" ? "צד הכלה" : "צד החתן", t.group, ""]));
  } else if (style === "titled") {
    aoa.push(["רשימת מוזמנים — החתונה של דנה ויוסי"], ["עודכן 1.12"], []);
    aoa.push(["מס'", "שם האורח", "נייד", "מס' אנשים", "מצד", "קשר", "כתובת"]);
    truth.forEach((t, i) => aoa.push([i + 1, t.name, dashed(t.phone), String(t.count), t.side === "bride" ? "כלה" : "חתן", t.group, "רחוב הרצל 1"]));
  } else if (style === "typos") {
    aoa.push(["שם מלה", "טלפו", "כמות", "צד", "קבוצה"]);
    truth.forEach((t, i) => aoa.push([t.name, t.phone, WORDS[t.count] || t.count, sideText(t.side, i), t.group]));
  } else if (style === "split") {
    aoa.push(["שם פרטי", "שם משפחה", "פלאפון", "כמה", "של מי"]);
    truth.forEach(t => {
      const [first, ...rest] = t.name.split(" ");
      aoa.push([first, rest.join(" "), t.phone ? Number(t.phone) : "", t.count, t.side === "bride" ? "דנה" : "יוסי"]);
    });
  } else if (style === "headless") {
    truth.forEach(t => aoa.push([dashed(t.phone), t.name, t.count]));
    expect.forEach(e => { delete e.side; });
  } else if (style === "sections") {
    const head = ["שם", "טלפון", "כמות", "קבוצה"];
    aoa.push(head);
    for (const side of ["bride", "groom"]) {
      aoa.push([side === "bride" ? "צד הכלה" : "צד החתן"]);
      truth.forEach((t, i) => {
        if (t.side !== side) return;
        if (i > 0 && i % 120 === 0) aoa.push(head);   // printed page by page
        aoa.push([t.name, dashed(t.phone), t.count, t.group]);
      });
    }
    aoa.push(["סה\"כ", "", truth.reduce((n, t) => n + t.count, 0)]);
  } else if (style === "human") {
    aoa.push(["שם מלא", "טלפון", "כמה אנשים", "צד", "קבוצה", "הערות"]);
    truth.forEach((t, i) => {
      const side = t.side === "bride" ? "כלה" : "חתן";
      const k = i % 9;
      if (k === 1 && t.phone) aoa.push([`${t.name} ${dashed(t.phone)}`, "", t.count, side, t.group, ""]);           // phone in the name cell
      else if (k === 2 && t.phone) aoa.push([dashed(t.phone), t.name, t.count, side, t.group, ""]);                 // swapped
      else if (k === 3 && t.phone) {                                                                                 // two phones
        aoa.push([t.name, `${dashed(t.phone)} / 052-0000000`, t.count, side, t.group, ""]);
        expect[i].notes = "טלפון נוסף: 0520000000";
      } else if (k === 4 && t.count === 2 && !t.name.startsWith("משפחת")) aoa.push([`${t.name}+1`, t.phone, "", side, t.group, ""]);
      else if (k === 5 && t.count === 3 && !t.name.startsWith("משפחת")) aoa.push([`${t.name} (מיכל, אורי)`, t.phone, "", side, t.group, ""]);
      else if (k === 6) aoa.push([`  ${t.name}  `, ` ${t.phone} `, ` ${t.count} `, ` ${side} `, t.group, ""]);       // stray spaces
      else aoa.push([t.name, t.phone, t.count, side, t.group, r() < 0.1 ? "צמחוני" : ""]);
    });
  } else if (style === "chaos") {
    aoa.push(["שם", "נייד", "כמה", "צד", "קבוצה", "הערות"]);
    truth.forEach((t, i) => {
      const side = t.side === "bride" ? "כלה" : "חתן";
      const k = i % 10;
      if (k === 0) aoa.push([t.name, t.phone, t.count, "", side, ""]);                          // side in the group column
      else if (k === 1) aoa.push([t.name, t.phone, "", side, t.group, `מגיעים ${t.count}`]);     // count in the notes
      else if (k === 2 && t.phone) aoa.push([t.name, `+972-${t.phone.slice(1, 3)}-${t.phone.slice(3)}`, t.count, side, t.group, ""]);
      else if (k === 3 && t.phone) aoa.push([t.name, `${t.phone.slice(0, 3)} ${t.phone.slice(3, 6)} ${t.phone.slice(6)}`, t.count, side, t.group, ""]);
      else if (k === 4) { aoa.push([]); aoa.push([t.name, t.phone, t.count, side, t.group, ""]); }  // a blank row first
      else if (k === 5 && t.count === 2) aoa.push([t.name, t.phone, "2 (זוג)", side, t.group, ""]);
      else if (k === 6) aoa.push([t.name, t.phone, `${t.count} אנשים`, `צד ה${side}`, t.group, ""]);
      else aoa.push([t.name, t.phone, t.count, side, t.group, ""]);
      if (k === 0) expect[i].group = undefined;
    });
  } else if (style === "english") {
    aoa.push(["Full name", "Phone", "Guests", "Side", "Group"]);
    truth.forEach(t => aoa.push([t.name, dashed(t.phone), t.count, t.side === "bride" ? "כלה" : "חתן", t.group]));
  }
  return { aoa, truth: expect };
}

/** The event the sheets were written for — the sides "דנה" and "יוסי". */
export const FIXTURE_CTX = { labels: { bride: "צד דנה", groom: "צד יוסי" }, names: { bride: "דנה", groom: "יוסי" } };

/**
 * Sheets the code must NOT read alone (153, 14.12) — the five messy styles
 * above with the header a real list has and the reader does not know: words
 * it half-knows the wrong way ("יצירת קשר" holds "קשר", a group word; "פרטי
 * המוזמן" holds "פרטי", a first-name word), English export names, bare
 * letters. Before 14.12 the first two were read by the code without a word —
 * the phones went into the group, the last names were dropped.
 *
 * Each comes with `answer`: what a correct model reply holds, in the model's
 * own numbering (the rows of the sample the app sends: empty rows left out).
 * ("Given" / "Family": the phone and the count are known, the names are not —
 * by their contents alone the code took one of the two columns as the name.)
 * The offline harness answers with it; the live test compares against it.
 */
export const AI_STYLES = ["contact", "splitEnglish", "letters", "sectionsContact", "chaosUnknown"];
const AI_KINDS = {
  contact: { base: "titled", head: ["#", "פרטי המוזמן", "יצירת קשר", "כמה באים", "מאיזה צד", "מכירים מ", "כתובת"],
    columns: { name: 1, phone: 2, count: 3, side: 4, group: 5 } },
  splitEnglish: { base: "split", head: ["Given", "Family", "Mobile #", "Guests", "Inviter"],
    columns: { first_name: 0, last_name: 1, phone: 2, count: 3, side: 4 } },
  letters: { base: "typos", head: ["A", "B", "C", "D", "E"],
    columns: { name: 0, phone: 1, count: 2, side: 3, group: 4 } },
  sectionsContact: { base: "sections", head: ["מי", "יצירת קשר", "כמה באים", "מכירים מ"],
    columns: { name: 0, phone: 1, count: 2, group: 3 } },
  chaosUnknown: { base: "chaos", head: ["מי", "איך להשיג", "כמה באים", "מאיזה צד", "מכירים מ", "מה לזכור"],
    columns: { name: 0, phone: 1, count: 2, side: 3, group: 4, notes: 5 } },
};
const AI_FIELDS = ["name", "first_name", "last_name", "phone", "count", "side", "group", "notes", "companions"];

/** @returns {{ aoa: any[][], truth: object[], answer: {header_row: number, columns: object, note: null}, headerAt: number }} */
export function makeAiSheet(guests, kind, seed = 1) {
  const k = AI_KINDS[kind];
  const { aoa, truth } = makeSheet(guests, k.base, seed);
  const original = aoa.find(r => r.length >= 3);
  const headerAt = aoa.indexOf(original);
  // The header is replaced everywhere it appears (sections repeats it).
  const out = aoa.map(r => (r.length === original.length && r.every((c, i) => c === original[i]) ? k.head.slice() : r));
  const filled = (r) => r.some(c => String(c ?? "").trim());
  return {
    aoa: out,
    truth,
    headerAt,
    answer: {
      header_row: out.slice(0, headerAt).filter(filled).length,
      columns: Object.fromEntries(AI_FIELDS.map(f => [f, k.columns[f] ?? null])),
      note: null,
    },
  };
}
