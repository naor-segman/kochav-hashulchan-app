/**
 * A guest list from a spreadsheet — WORKPLAN 153 (owner, 10.12).
 *
 * The rule the owner set: the code reads the file on its own whenever it can,
 * and AI is called only when it truly cannot. So this module does all of the
 * reading that costs nothing:
 *
 *   1. find the header row (it is not always the first — a title, a date or an
 *      empty row often sits above it), and which column is which, from the
 *      header words, typos included;
 *   2. where the headers say nothing (no header row at all, or "עמודה 1"), work
 *      the columns out from what is IN them — a column of 05x numbers is the
 *      phone, small whole numbers are the party size, Hebrew words are names;
 *   3. read every row: "משפחת כהן +3" and "(מיכל, אורי)" through the same
 *      parser as a pasted list, a phone typed into the name column, two phones
 *      in one cell, "זוג", "שלושה", a side written five different ways, a
 *      heading row ("צד הכלה") that applies to the rows under it, a total row.
 *
 * `needsAI` is true only when no name column can be found at all. Everything
 * here is pure: no React, no network — tested directly.
 */
import { parseGuestList, normalizePhone, extraPhonesNote, nameMatchKey } from "./parseGuestList.js";

/** The template's columns — only what a host needs to fill (owner: "רק את מה
 *  שהם צריכים באמת למלא"). Every name here is one the reader recognizes. */
// The people coming with a guest have a column of their own (owner 11.12:
// "במקום לרשום ליד השם הראשי… בסוגריים… לעשות עוד עמודה") — named as the app
// names them ("שמות המצטרפים", the review screen's word). "כמה אנשים" stays
// the number that decides the seats.
export const TEMPLATE_HEADER = ["שם מלא", "טלפון", "כמה אנשים", "שמות המצטרפים (אם ידוע)", "צד", "קבוצה", "הערות"];
export const TEMPLATE_COLS = [22, 15, 10, 26, 14, 16, 24].map(wch => ({ wch }));
/** The two example rows in the template. Rows equal to these are skipped on
 *  import, so a host who leaves them in does not get two fake guests. */
export const TEMPLATE_EXAMPLES = [
  ["ישראל ישראלי", "052-1234567", 4, "מיכל, אורי, תמר"],
  ["ציון ציוני", "054-7654321", 2, ""],
];

const MAX_SEATS = 50;

/** Header words → field. Checked after normalizing (no punctuation, one space). */
const ALIASES = {
  name: ["שם מלא", "שם", "שם האורח", "שם המוזמן", "שם ושם משפחה", "שם פרטי ומשפחה", "מוזמן", "אורח", "אורחים", "מוזמנים שם",
         "שם הזוג", "שם המשפחה המוזמנת", "name", "full name", "guest", "guest name"],
  first: ["שם פרטי", "פרטי", "first name", "first"],
  last: ["שם משפחה", "משפחה", "last name", "surname", "last"],
  phone: ["טלפון", "נייד", "פלאפון", "סלולרי", "סלולארי", "מספר טלפון", "מס טלפון", "טלפון נייד", "טל", "מספר", "מס נייד",
          "phone", "mobile", "cell", "tel"],
  count: ["כמה אנשים", "כמות", "כמות אנשים", "מספר אנשים", "מס אנשים", "מס מוזמנים", "מספר מוזמנים", "כמה", "מקומות", "מס מקומות",
          "מספר מקומות", "נפשות", "מס נפשות", "סהכ אנשים", "count", "qty", "guests", "seats", "pax"],
  side: ["צד", "מצד", "של מי", "מוזמן על ידי", "הוזמן על ידי", "מזמין", "side"],
  group: ["קבוצה", "קטגוריה", "קשר", "שיוך", "סוג", "מעגל", "קרבה", "group", "category", "relation"],
  notes: ["הערות", "הערה", "הערות נוספות", "notes", "note", "comments"],
  companions: ["שמות המלווים", "מלווים", "שמות המצטרפים", "מצטרפים", "בן זוג", "בת זוג", "בני זוג", "companions"],
};
const FIELDS = Object.keys(ALIASES);

const norm = (s) => String(s ?? "")
  .replace(/[‎‏‪-‮]/g, "")
  .replace(/["'׳״`.:*_\-–—()[\]/\\?!#]+/g, " ")
  .replace(/\s+/g, " ").trim().toLowerCase();

/** One typo (a letter missing, extra or swapped) in a word of four or more. */
function nearly(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else if (a[i + 1] === b[j] && a[i] === b[j + 1]) { i += 2; j += 2; }
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Which field a header cell names, or null. Exact first, then whole-word
 *  containment ("טלפון של האורח"), then one typo. */
export function headerField(cell) {
  const h = norm(cell);
  if (!h || h.length > 40) return null;
  for (const f of FIELDS) if (ALIASES[f].includes(h)) return f;
  // Longest alias first, so "שם משפחה" wins over "שם".
  const all = FIELDS.flatMap(f => ALIASES[f].map(a => [a, f])).sort((x, y) => y[0].length - x[0].length);
  const hits = all.filter(([a]) => a.length >= 3 && (` ${h} `).includes(` ${a} `)).map(([, f]) => f);
  // "guest_first" holds "guest" (a name word) and "first": it is the first
  // name — read as the full name, every last name was dropped (14.12).
  if (hits.includes("name")) { const part = hits.find(f => f === "first" || f === "last"); if (part) return part; }
  if (hits.length) return hits[0];
  for (const [a, f] of all) if (nearly(h, a)) return f;
  return null;
}

const PHONEISH = /^\+?[\d\s\-().]{9,16}$/;
const isPhoneish = (v) => {
  const s = String(v ?? "").trim();
  if (!PHONEISH.test(s)) return false;
  const d = s.replace(/\D/g, "");
  return /^(0[2-9]\d{7,8}|9725\d{8}|9720?[2-9]\d{7,8}|5\d{8})$/.test(d);
};
const HEB_NUM = { "אחד": 1, "אחת": 1, "יחיד": 1, "יחידה": 1, "זוג": 2, "שניים": 2, "שתיים": 2, "שנים": 2, "שתים": 2,
  "שלושה": 3, "שלוש": 3, "ארבעה": 4, "ארבע": 4, "חמישה": 5, "חמש": 5, "שישה": 6, "שש": 6, "שבעה": 7, "שבע": 7,
  "שמונה": 8, "תשעה": 9, "תשע": 9, "עשרה": 10, "עשר": 10 };

/** A party size from a cell: 3, "3", "3 אנשים", "זוג", "שלושה", "2+2", "זוג + 2 ילדים". */
export function readCount(v) {
  if (typeof v === "number") return Number.isFinite(v) && v >= 1 ? Math.min(MAX_SEATS, Math.round(v)) : null;
  const s = norm(v);
  if (!s) return null;
  let total = 0, found = false;
  for (const part of s.split(/\s*\+\s*|\s+ו?עוד\s+|\s+ו\s+/)) {
    const n = part.match(/\d+/);
    if (n) { total += +n[0]; found = true; continue; }
    const w = part.split(" ").find(x => HEB_NUM[x] || HEB_NUM[x.replace(/^ו/, "")]);
    if (w) { total += HEB_NUM[w] || HEB_NUM[w.replace(/^ו/, "")]; found = true; }
  }
  return found && total >= 1 ? Math.min(MAX_SEATS, total) : null;
}

const isSmallInt = (v) => { const n = readCount(v); return n !== null && n <= 20 && String(v ?? "").trim().length <= 12; };
const hasHebrewWord = (v) => /[א-ת]{2}/.test(String(v ?? ""));
const hasWord = (v) => /[א-תA-Za-z]{2}/.test(String(v ?? ""));

/** Side words beyond the event's own labels. */
const SIDE_WORDS = {
  bride: ["כלה", "הכלה", "משפחת הכלה", "אמא", "האם", "צד האם", "אם", "צד א", "א"],
  groom: ["חתן", "החתן", "משפחת החתן", "אבא", "האב", "צד האב", "אב", "צד ב", "ב"],
};

/** "bride" | "groom" | null for a side cell, given the event's labels and names. */
export function readSide(v, { labels = {}, names = {} } = {}, { exact = false } = {}) {
  const s = norm(v);
  if (!s) return null;
  for (const side of ["bride", "groom"]) {
    const cands = [labels[side], String(labels[side] || "").replace(/^צד /, ""), names[side], ...SIDE_WORDS[side]]
      .map(norm).filter(Boolean);
    const hit = (c) => s === c || s === `צד ${c}` || s === `צד ה${c}`
      || (!exact && ((c.length >= 3 && (` ${s} `).includes(` ${c} `)) || (c.length >= 4 && nearly(s, c))));
    if (cands.some(hit)) return side;
  }
  return null;
}

// Not \b: in JavaScript a Hebrew letter is not a "word" character, so \b after
// "סה כ" never matched and the total row came in as a guest of 50 seats
// (caught by the "sections" fixture).
const TOTAL_ROW = /^(סה ?כ|סך הכל|סיכום|total|sum)(?:\s|$)/;

/** The header row and the column of each field, found from the header words. */
function mapFromHeaders(aoa) {
  let best = null;
  const limit = Math.min(aoa.length, 15);
  for (let r = 0; r < limit; r++) {
    const row = aoa[r] || [];
    const map = {};
    row.forEach((cell, c) => {
      const f = headerField(cell);
      if (f && map[f] === undefined) map[f] = c;
    });
    const score = Object.keys(map).length + (map.name !== undefined || map.first !== undefined ? 2 : 0);
    if (Object.keys(map).length >= 2 && (!best || score > best.score)) best = { row: r, map, score };
  }
  return best;
}

/** The first row, among the first 15, that looks like a header the reader did
 *  not recognise: two or more cells, all words — no number, no phone — and a
 *  row with a number or a phone under it. -1 if there is none. */
function unreadHeaderRow(sheet) {
  const lim = Math.min(sheet.length - 1, 15);
  const numeric = (v) => /^\s*[\d+().\-\s]+\s*$/.test(String(v ?? "")) && /\d/.test(String(v ?? ""));
  for (let r = 0; r < lim; r++) {
    const cells = sheet[r].map(cellText).filter(Boolean);
    if (cells.length < 2 || cells.some(c => numeric(c) || isPhoneish(c))) continue;
    const below = sheet.slice(r + 1, r + 4).find(x => x.some(c => cellText(c)));
    if (below && below.some(c => numeric(c) || isPhoneish(c))) return r;
  }
  return -1;
}

/** Columns worked out from their contents, for a sheet with no usable header. */
function mapFromContents(aoa, start) {
  const rows = aoa.slice(start, start + 60).filter(r => (r || []).some(c => String(c ?? "").trim()));
  if (!rows.length) return null;
  const width = Math.max(...rows.map(r => r.length));
  const share = (c, test) => rows.filter(r => test(r[c])).length / rows.length;
  const map = {};
  const cols = [...Array(width).keys()];
  const phone = cols.map(c => [c, share(c, isPhoneish)]).sort((a, b) => b[1] - a[1])[0];
  if (phone && phone[1] >= 0.4) map.phone = phone[0];
  // Names are words (Hebrew or Latin) and nearly all different; a group or a
  // side repeats ("משפחה", "חברים"…). Measured 11.12 on a list with English
  // names: by words alone the GROUP column won, and every guest was "משפחה".
  const distinct = (c) => {
    const vals = rows.map(r => cellText(r[c]).toLowerCase()).filter(Boolean);
    return vals.length ? new Set(vals).size / vals.length : 0;
  };
  const name = cols.filter(c => c !== map.phone)
    .map(c => [c, (share(c, v => hasWord(v) && !isPhoneish(v)) - share(c, v => readSide(v) !== null) * 0.8) * distinct(c)])
    .sort((a, b) => b[1] - a[1])[0];
  if (name && name[1] >= 0.4) map.name = name[0];
  // A running number 1, 2, 3… is the row's number, not its party size.
  const running = (c) => rows.length > 2 && rows.every((r, i) => i === 0 || Number(r[c]) === Number(rows[i - 1][c]) + 1);
  const count = cols.filter(c => c !== map.phone && c !== map.name && !running(c))
    .map(c => [c, share(c, isSmallInt)]).sort((a, b) => b[1] - a[1])[0];
  if (count && count[1] >= 0.5) map.count = count[0];
  const side = cols.filter(c => !Object.values(map).includes(c))
    .map(c => [c, share(c, v => readSide(v) !== null)]).sort((a, b) => b[1] - a[1])[0];
  if (side && side[1] >= 0.5) map.side = side[0];
  return map.name !== undefined ? map : null;
}

const cellText = (v) => String(v ?? "").replace(/[‎‏‪-‮]/g, "").replace(/\s+/g, " ").trim();
const isTemplateExample = (name, phone) =>
  TEMPLATE_EXAMPLES.some(([n, p]) => cellText(name) === n && String(phone ?? "").replace(/\D/g, "") === p.replace(/\D/g, ""));

/**
 * Read a sheet (an array of rows, each an array of cells — SheetJS's
 * `sheet_to_json(ws, { header: 1 })`).
 *
 * @param {any[][]} aoa
 * @param {{labels?: {bride?: string, groom?: string}, names?: {bride?: string, groom?: string}}} [ctx]
 *        the event's side labels and the couple's first names, to read the side column
 * @param {{columns: object, headerRow: number|null}} [given]  columns already
 *        known — from the AI step (153), when this reader found none on its own
 * @returns {{ rows: {name, phone, count?, companions?, notes?, side?, group?}[],
 *             columns: object|null, headerRow: number, needsAI: boolean, skipped: number }}
 */
export function readGuestSheet(aoa, ctx = {}, given = null) {
  const sheet = (Array.isArray(aoa) ? aoa : []).map(r => (Array.isArray(r) ? r : []));
  const byHeader = given?.columns
    ? { map: given.columns, row: Number.isInteger(given.headerRow) ? given.headerRow : -1 }
    : mapFromHeaders(sheet);
  let columns = byHeader?.map ?? null;
  let start = byHeader ? byHeader.row + 1 : 0;
  // A header row the reader could not read: words, no numbers, right above the
  // data. The code can only guess there (11.12: it guessed wrong on a list
  // with English names), and AI reads it right for a fraction of an agora —
  // so it asks for AI, and keeps its own guess for when AI is not available.
  let guessed = false;
  // A header the reader only half-knew (14.12): "יצירת קשר" holds "קשר", a
  // group word, over a column of phones; "פרטי המוזמן" holds "פרטי". Read as
  // headers alone, every phone became a group and the guests had no phone,
  // without a word. A column whose cells are phones is the phone, whatever
  // its header said — and a header that said otherwise was misread, so AI
  // reads it (the code's corrected guess stays for when AI is not there).
  if (!given?.columns && columns) {
    const data = sheet.slice(start, start + 60).filter(r => r.some(c => cellText(c)));
    const phoneShare = (c) => {
      const vals = data.map(r => cellText(r[c])).filter(Boolean);
      return vals.length ? vals.filter(isPhoneish).length / vals.length : 0;
    };
    // Measured once, before the loop moves anything: a phone column the
    // header already found, whose cells are phones.
    const phoneFound = columns.phone !== undefined && phoneShare(columns.phone) >= 0.6;
    for (const f of Object.keys(columns)) {
      if (f === "phone" || phoneShare(columns[f]) < 0.6) continue;
      // A second column of phones beside a phone column that is already
      // right (reviewer, 14.12): a "הערות" that holds second numbers is a
      // note, read right — no AI, nothing lost. Under any other header the
      // numbers go to the notes, not into a group, and the header was
      // misread, so AI reads it.
      if (phoneFound) {
        if (f === "notes") continue;
        columns = { ...columns };
        if (columns.notes === undefined) columns.notes = columns[f];
        delete columns[f];
        guessed = true;
        continue;
      }
      if (columns.phone === undefined || phoneShare(columns.phone) < 0.4) columns = { ...columns, phone: columns[f] };
      columns = { ...columns };
      delete columns[f];
      guessed = true;
    }
  }
  if (!given?.columns && (!columns || (columns.name === undefined && columns.first === undefined))) {
    const h = byHeader ? -1 : unreadHeaderRow(sheet);
    if (h >= 0) start = h + 1;
    const fromContents = mapFromContents(sheet, start);
    if (fromContents) {
      // A header word and the contents naming one column twice: the contents win.
      const taken = new Set(Object.values(fromContents));
      const kept = Object.fromEntries(Object.entries(columns || {}).filter(([, c]) => !taken.has(c)));
      columns = { ...kept, ...fromContents };
      // Names found by their contents under a header that named other
      // columns (a phone, a count) — that header's name word was not one we
      // know: AI reads it, as it reads any header we could not (11.12).
      guessed = guessed || h >= 0 || !!byHeader;
    }
    else if (!columns || (columns.name === undefined && columns.first === undefined)) {
      return { rows: [], columns, headerRow: byHeader ? byHeader.row : h, needsAI: true, skipped: 0 };
    }
  }
  // The header row as it was written, to skip it where it repeats mid-sheet
  // (printed page by page) — also when nobody knew its words (AI read them).
  const headerAt = byHeader && byHeader.row >= 0 ? byHeader.row : (guessed && start > 0 ? start - 1 : -1);
  const rowKey = (row) => row.map(cellText).filter(Boolean).join("\u0001");
  const headerKey = headerAt >= 0 ? rowKey(sheet[headerAt]) : null;
  const get = (row, f) => (columns[f] === undefined ? "" : row[columns[f]]);

  const rows = [];
  let skipped = 0;
  let headingSide = null;
  for (let r = start; r < sheet.length; r++) {
    const row = sheet[r];
    const filled = row.map(cellText).filter(Boolean);
    if (!filled.length) continue;
    // A heading over a block of rows: "צד הכלה", "חברים של יוסי" alone on its row.
    if (filled.length === 1 && !isPhoneish(filled[0])) {
      const side = readSide(filled[0], ctx);
      if (side && filled[0].length <= 30) { headingSide = side; continue; }
    }
    let name = columns.name !== undefined ? cellText(get(row, "name"))
      : [cellText(get(row, "first")), cellText(get(row, "last"))].filter(Boolean).join(" ");
    let phoneCell = cellText(get(row, "phone"));
    if (!name && !phoneCell) { skipped++; continue; }
    if (TOTAL_ROW.test(norm(name)) || TOTAL_ROW.test(norm(filled[0]))) { skipped++; continue; }
    if (headerField(name) === "name" && headerField(phoneCell) === "phone") continue;   // a repeated header row
    if (headerKey && rowKey(row) === headerKey) continue;                               // …the same, in words we did not know
    if (isTemplateExample(name, phoneCell)) { skipped++; continue; }

    // The two cells swapped — a number in the name column, a name in the phone column.
    if (isPhoneish(name) && hasHebrewWord(phoneCell)) [name, phoneCell] = [phoneCell, name];

    // The name cell through the paste parser: "+3", "(מיכל, אורי)", a phone typed in it.
    const parsed = parseGuestList(name)[0] || { name, phone: "" };
    const phones = (phoneCell.match(/\+?\d[\d\s\-().]{7,}\d/g) || []).map(normalizePhone).filter(Boolean);
    const phone = phones[0] || parsed.phone || "";
    const extra = phones.slice(1).filter(p => p !== phone);

    const out = { name: parsed.name || name, phone };
    // The party size typed into the notes when the count cell was left empty
    // ("מגיעים 3", "4 אנשים") — only with a word that says it is people.
    const notesCell = cellText(get(row, "notes"));
    const inNotes = notesCell.match(/(?:מגיעים|מגיע|באים|סה ?"?כ)\s*(\d{1,2})|(\d{1,2})\s*(?:אנשים|איש|נפשות|מקומות|מוזמנים)/);
    const fromCell = readCount(get(row, "count")) ?? (inNotes ? readCount(inNotes[1] || inNotes[2]) : null);
    // A name typed in both places — "דניאל ואודליה" in the name cell (the
    // paste reader splits it, 195.1) and "אודליה" under "שמות המצטרפים" — is
    // ONE companion, not two seats.
    const companions = [];
    for (const c of [
      ...(parsed.companions || []),
      ...cellText(get(row, "companions")).split(/\s*[,،;]\s*|\s+ו(?=[א-ת])/).map(s => s.trim()).filter(Boolean),
    ]) if (!c || !companions.some(x => nameMatchKey(x) === nameMatchKey(c))) companions.push(c);
    const count = Math.max(fromCell || 0, parsed.count || 1, companions.length + 1);
    if (count > 1) { out.count = Math.min(MAX_SEATS, count); out.companions = companions.slice(0, out.count - 1); }

    // The side typed into the group column, with the side cell empty.
    let group = cellText(get(row, "group"));
    let side = readSide(get(row, "side"), ctx);
    // Exactly a side word, and only in a sheet that HAS a side column: a group
    // called "עבודה של אבא" contains "אבא" and is still a group (the first
    // version moved it, and every such guest changed sides).
    if (!side && columns.side !== undefined && !cellText(get(row, "side")) && readSide(group, ctx, { exact: true })) {
      side = readSide(group, ctx, { exact: true }); group = "";
    }
    side = side || headingSide;
    if (side) out.side = side;
    if (group) out.group = group.slice(0, 40);
    const notes = [notesCell, extra.length ? extraPhonesNote(extra) : "", parsed.notes || ""]
      .filter(Boolean).join(" · ");
    if (notes) out.notes = notes.slice(0, 300);
    if (parsed.unsure) out.unsure = true;   // "כהן, דוד" — one person or two? (195.1)
    rows.push(out);
  }
  // `guessed`: read from contents under a header row nobody recognised — the
  // screen asks AI first and falls back to these rows (153).
  return { rows, columns, headerRow: byHeader ? byHeader.row : (guessed ? start - 1 : -1), needsAI: guessed, guessed, skipped };
}

/**
 * A group written in the file → the event's own group when it is the same one
 * written a little differently ("חברים מהצבא " / "חברים מצבא" / "חברים מה צבא"),
 * else the file's own words, which become a new group in the list.
 */
export function matchGroup(group, options = []) {
  const g = cellText(group);
  if (!g) return "";
  const key = (s) => norm(s).replace(/\s+/g, "").replace(/^ה/, "").replace(/מה/g, "מ");
  const k = key(g);
  const hit = options.find(o => key(o) === k) || options.find(o => key(o).length >= 4 && nearly(key(o), k));
  return hit || g;
}

/** The template's second sheet: what to write in each column, with this
 *  event's two sides and its groups (owner 11.12: the template downloaded
 *  without them, so a host could not know what the reader understands). */
export function templateHelpRows(labels = {}, groups = []) {
  const bride = labels.bride || "צד הכלה", groom = labels.groom || "צד החתן";
  return [
    ["עמודה", "מה לכתוב"],
    ["שם מלא", "שם האורח או המשפחה — מי שמקבל את ההזמנה"],
    ["טלפון", "מספר נייד אחד. אפשר בכל צורה: 052-1234567, 0521234567, +972521234567"],
    ["כמה אנשים", "כמה מקומות לשמור, כולל האורח עצמו — מספר (2), או זוג / שלושה. זה מה שקובע את המקומות"],
    ["שמות המצטרפים (אם ידוע)", "מי שמגיע עם האורח, מופרדים בפסיק: מיכל, אורי. לא יודעים עדיין? השאירו ריק"],
    ["צד", `אחד מהשניים: "${bride}" או "${groom}". אפשר גם בקיצור — כלה / חתן${labels.bride ? ` / ${bride.replace(/^צד /, "")} / ${groom.replace(/^צד /, "")}` : ""}`],
    ["קבוצה", "אחת מהקבוצות כאן למטה, או כל קבוצה חדשה — היא תתווסף לרשימה"],
    ["הערות", "כל מה שתרצו"],
    [],
    ["קבוצות שכבר יש באירוע"],
    ...groups.filter(g => g && g !== "אחר").map(g => [g]),
    [],
    ["שתי שורות הדוגמה בגיליון הראשון לא ייכנסו לרשימה, גם אם תשאירו אותן."],
  ];
}

/** The template a host downloads: the header, the two examples, and the widths. */
export function templateSheetRows(labels = {}) {
  return [
    TEMPLATE_HEADER.slice(),
    [...TEMPLATE_EXAMPLES[0], labels.bride || "צד הכלה", "משפחה", "דוגמה — מחקו את השורה"],
    [...TEMPLATE_EXAMPLES[1], labels.groom || "צד החתן", "חברים", "דוגמה — מחקו את השורה"],
  ];
}

/**
 * A file's bytes → the rows of its first sheet that has anything in it.
 * `XLSX` is passed in (the app loads it lazily; tests import it directly).
 *
 * A CSV is decoded HERE, not by SheetJS: measured 11.12, SheetJS read a Hebrew
 * CSV correctly only with a BOM — saved by Excel as windows-1255, or as UTF-8
 * without a BOM, every name came out as "ùí" / "×©×". So: UTF-8 if the bytes
 * are valid UTF-8, else windows-1255 (Hebrew Excel's "CSV").
 *
 * @param {ArrayBuffer|Uint8Array} buf
 * @returns {any[][]}
 */
export function sheetRowsFromBuffer(buf, XLSX) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const zip = b[0] === 0x50 && b[1] === 0x4b;               // .xlsx / .ods
  const ole = b[0] === 0xd0 && b[1] === 0xcf;               // old .xls
  let wb;
  if (zip || ole) {
    wb = XLSX.read(b, { type: "array" });
  } else {
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(b); }
    catch { text = new TextDecoder("windows-1255").decode(b); }
    wb = XLSX.read(text.replace(/^\uFEFF/, ""), { type: "string" });
  }
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "", blankrows: true });
    if (rows.some(r => r.some(c => String(c ?? "").trim()))) return rows;
  }
  return [];
}
