/**
 * Contacts → guests (152).
 *
 * Two ways in, one shape out — `{ id, name, phones[] }`:
 *   • a .vcf file, the export every phone has (iPhone: Contacts → long-press
 *     "All Contacts" → Export; Android: Contacts → Settings → Export). This is
 *     the main path, on every device.
 *   • the browser's Contact Picker (`navigator.contacts.select`), where it
 *     exists — Chrome on Android. An extra, never the only way.
 *
 * The parser reads what real exports contain, not the spec's happy path:
 * folded lines, vCard 2.1 quoted-printable Hebrew (older Android), `item1.TEL`
 * groups (iPhone), `tel:` URIs (vCard 4.0), escaped commas, a contact with no
 * name (the phone number is all there is) and one with no phone.
 */
import { normalizePhone } from "./parseGuestList.js";

/** Undo RFC 6350 line folding: a CRLF followed by one space or tab. */
function unfold(text) {
  return String(text || "").replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "");
}

/**
 * vCard 2.1 quoted-printable: "=D7=99=D7=A9" bytes, with "=" at a line end as a
 * soft break. The soft break has to be joined BEFORE splitting into lines.
 */
function joinSoftBreaks(text) {
  const lines = text.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (/ENCODING=QUOTED-PRINTABLE/i.test(line.split(":")[0] || "")) {
      while (line.endsWith("=") && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i];
    }
    out.push(line);
  }
  return out;
}

function decodeQP(value, charset = "utf-8") {
  const bytes = [];
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "=" && /^[0-9A-F]{2}$/i.test(value.slice(i + 1, i + 3))) {
      bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...new TextEncoder().encode(c));
    }
  }
  try { return new TextDecoder(charset).decode(new Uint8Array(bytes)); }
  catch { return new TextDecoder("utf-8").decode(new Uint8Array(bytes)); }
}

/** "\," "\;" "\n" "\\" — split on UNescaped `;` first, then unescape. */
function splitUnescaped(value, sep = ";") {
  const parts = [];
  let cur = "";
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\\" && i + 1 < value.length) { cur += value[i] + value[i + 1]; i++; continue; }
    if (value[i] === sep) { parts.push(cur); cur = ""; continue; }
    cur += value[i];
  }
  parts.push(cur);
  return parts;
}
function unescape(v) {
  return v.replace(/\\([nN])/g, " ").replace(/\\(.)/g, "$1");
}

function parseLine(line) {
  const colon = line.indexOf(":");
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  let value = line.slice(colon + 1);
  const [rawName, ...params] = head.split(";");
  const name = rawName.replace(/^[^.]*\./, "").toUpperCase();   // "item1.TEL" → "TEL"
  const p = params.join(";");
  if (/ENCODING=QUOTED-PRINTABLE/i.test(p)) {
    const cs = (p.match(/CHARSET=([^;:]+)/i) || [])[1];
    value = decodeQP(value, cs || "utf-8");
  }
  return { name, params: p, value };
}

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

/**
 * Parse a .vcf export into contacts. Never throws; unreadable cards are skipped.
 * A card with neither a name nor a phone is dropped; one with only a phone is
 * kept, named by its number (the host can rename it on the review screen).
 *
 * @param {string} text
 * @returns {{ id: string, name: string, phones: string[] }[]}
 */
export function parseVCards(text) {
  const lines = joinSoftBreaks(unfold(text));
  const out = [];
  let card = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^BEGIN:VCARD$/i.test(line)) { card = { fn: "", n: "", org: "", phones: [] }; continue; }
    if (/^END:VCARD$/i.test(line)) {
      if (card) out.push(card);
      card = null;
      continue;
    }
    if (!card) continue;
    const f = parseLine(line);
    if (!f) continue;
    if (f.name === "FN") card.fn = clean(unescape(f.value));
    else if (f.name === "N") {
      // family;given;additional;prefix;suffix — Hebrew order is given family.
      const [family = "", given = "", middle = ""] = splitUnescaped(f.value).map(unescape);
      card.n = clean([given, middle, family].join(" "));
    } else if (f.name === "ORG") card.org = clean(splitUnescaped(f.value).map(unescape).join(" "));
    else if (f.name === "TEL") {
      const v = f.value.replace(/^tel:/i, "");
      const phone = contactPhone(v);
      if (phone && !card.phones.includes(phone)) {
        // The preferred number first ("TYPE=pref", "PREF=1", iPhone's "pref").
        if (/\bPREF\b/i.test(f.params)) card.phones.unshift(phone);
        else card.phones.push(phone);
      }
    }
  }
  return dedupe(out.map(c => ({ name: c.fn || c.n || c.org, phones: c.phones })));
}

/**
 * A contact's number as the app keeps it. Israeli numbers become the local
 * 05… form; a number written with ANOTHER country's code keeps its "+"
 * (192 G-24): "+1 212 555 1234" was stored "12125551234", which no phone
 * dials and nobody reading the list recognises as American. Matching is
 * unaffected — every comparison digitises first.
 */
function contactPhone(raw) {
  const p = normalizePhone(raw);
  if (!p) return "";
  return /^\s*(\+|00)/.test(String(raw)) && !p.startsWith("0") ? "+" + p : p;
}

/**
 * The Contact Picker returns `{ name: string[], tel: string[] }` per contact.
 * @returns {{ id: string, name: string, phones: string[] }[]}
 */
export function fromPickerContacts(list) {
  return dedupe((list || []).map(c => {
    const phones = [];
    for (const t of c?.tel || []) {
      const p = contactPhone(t);
      if (p && !phones.includes(p)) phones.push(p);
    }
    return { name: clean((c?.name || [])[0]), phones };
  }));
}

/**
 * Drop empties, name the nameless by their number, merge exact repeats (the
 * same contact synced from two accounts appears twice in an export), sort in
 * Hebrew alphabetical order and give each a stable id.
 */
function dedupe(contacts) {
  const seen = new Map();
  for (const c of contacts) {
    const name = c.name || c.phones[0] || "";
    if (!name) continue;
    const key = name + "|" + (c.phones[0] || "");
    const had = seen.get(key);
    if (had) { for (const p of c.phones) if (!had.phones.includes(p)) had.phones.push(p); continue; }
    seen.set(key, { name, phones: [...c.phones] });
  }
  const collator = new Intl.Collator("he");
  return [...seen.values()]
    .sort((a, b) => collator.compare(a.name, b.name))
    .map((c, i) => ({ id: "c" + i, ...c }));
}

/** Whether this browser offers the Contact Picker (Chrome on Android). */
export function canPickContacts(nav = typeof navigator !== "undefined" ? navigator : null) {
  return !!(nav && nav.contacts && typeof nav.contacts.select === "function");
}

/**
 * The picked contacts as rows for the import review (`buildImportRows`):
 * the first phone is the guest's, any others go into the notes so nothing the
 * host's phone knew is lost.
 *
 * @param {{ name: string, phones: string[] }[]} contacts
 * @param {Record<string, { count?: number, companions?: string[] }>} picks by contact id
 */
export function contactsToRows(contacts, picks) {
  return contacts.filter(c => picks[c.id]).map(c => {
    const p = picks[c.id];
    const count = Math.max(1, Math.min(30, Number(p.count) || 1));
    const companions = (p.companions || []).map(clean).filter(Boolean).slice(0, count - 1);
    return {
      name: c.name,
      phone: c.phones[0] || "",
      count,
      companions,
      notes: c.phones.length > 1 ? "טלפון נוסף: " + c.phones.slice(1).join(", ") : "",
    };
  });
}

/**
 * The free-text companions field: "מיכל, אורי, תמר". Commas only — splitting
 * on a leading "ו" would cut "דוד ויסמן" into two people.
 */
export function splitCompanions(text) {
  return String(text || "")
    .split(/\s*[,،\n]\s*/)
    .map(clean)
    .filter(Boolean);
}
