// =============================================================================
// Guest-list spreadsheet → which column is which (WORKPLAN 153, owner 11.12).
//
// Called ONLY when the code could not find a column of names on its own
// (src/utils/guestSheetImport.js — the owner's rule: "השימוש ב-AI יהיה רק אם
// באמת צריך"). The model sees the first rows only, and the phone digits in
// them are already X'd out by the app and again here (the owner approved the
// masking 11.12: the shape of "052-XXXXXXX" is enough to tell a phone column).
// It answers with column numbers; the app reads every row itself.
//
// Pure JS, no imports: loaded by the edge function (Deno) and by the tests.
// =============================================================================

// Haiku 5.5: the cheap model for extraction ($0.10 / $0.50 per MTok) — a few
// thousand tokens a file, well under a shekel's tenth.
export const SHEET_MODEL = "claude-haiku-5-5";

export const SHEET_FIELDS = ["name", "first_name", "last_name", "phone", "count", "side", "group", "notes", "companions"];
const nullableInt = { anyOf: [{ type: "integer" }, { type: "null" }] };

export const SHEET_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["header_row", "columns", "note"],
  properties: {
    header_row: nullableInt,
    columns: {
      type: "object",
      additionalProperties: false,
      required: SHEET_FIELDS,
      properties: Object.fromEntries(SHEET_FIELDS.map(f => [f, nullableInt])),
    },
    note: { anyOf: [{ type: "string" }, { type: "null" }] },
  },
};

export const MAX_ROWS = 25;
export const MAX_COLS = 20;
const MAX_CELL = 80;

/** Any run of 7+ digits (spaces, dashes and dots between them allowed) keeps
 *  its first three and loses the rest: "052-1234567" → "052-XXXXXXX". */
export function maskPhones(s) {
  return String(s ?? "").replace(/\+?\d(?:[\d\s\-().]*\d){6,}/g, (m) => {
    let kept = 0;
    return m.replace(/\d/g, (d) => (kept++ < 3 ? d : "X"));
  });
}

/** The rows the model is shown: at most 25 × 20, each cell a short string,
 *  phones masked. Run by the app before sending and again by the function. */
export function sheetSample(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter(r => Array.isArray(r) && r.some(c => String(c ?? "").trim()))
    .slice(0, MAX_ROWS)
    .map(r => r.slice(0, MAX_COLS).map(c => maskPhones(String(c ?? "").replace(/\s+/g, " ").trim()).slice(0, MAX_CELL)));
}

export function sheetPrompt(sample) {
  return `These are the first rows of a guest list for an Israeli event (a wedding, bar mitzvah and so on), as a JSON array of rows; rows and columns are numbered from 0. Digits in phone numbers have been replaced with X.

Say which row is the header row (null if there is none) and which column holds each field, or null:
- name: the guest's or household's full name ("משפחת כהן", "דנה לוי")
- first_name, last_name: only when the name is split over two columns (then name is null)
- phone
- count: how many people the row stands for
- side: whose guest — the bride's or the groom's side, a parent's, or a name of one of them
- group: the relation or circle (משפחה, חברים, עבודה, צבא…)
- notes
- companions: names of the people coming with them

A column holds one field at most. Ignore numbering, addresses, emails, status and RSVP columns. note: one short sentence in Hebrew about anything unclear, or null.

${JSON.stringify(sample)}`;
}

/**
 * The model's answer → { headerRow, columns } the app reads with. Only column
 * numbers that exist in the sample, each used once; a split name only when both
 * halves are there.
 */
export function normalizeSheetMapping(raw, sample) {
  const width = Math.max(0, ...(sample || []).map(r => r.length));
  const r = raw && typeof raw === "object" ? raw : {};
  const cols = r.columns && typeof r.columns === "object" ? r.columns : {};
  const used = new Set();
  const out = {};
  const key = { first_name: "first", last_name: "last" };
  for (const f of SHEET_FIELDS) {
    const c = cols[f];
    if (!Number.isInteger(c) || c < 0 || c >= width || used.has(c)) continue;
    used.add(c);
    out[key[f] || f] = c;
  }
  if (out.name === undefined && (out.first === undefined || out.last === undefined)) {
    if (out.first !== undefined) { out.name = out.first; delete out.first; }
    else if (out.last !== undefined) { out.name = out.last; delete out.last; }
  }
  const rows = (sample || []).length;
  const headerRow = Number.isInteger(r.header_row) && r.header_row >= 0 && r.header_row < rows ? r.header_row : null;
  const note = typeof r.note === "string" && r.note.trim() ? r.note.trim().slice(0, 200) : null;
  return { headerRow, columns: out, note };
}
