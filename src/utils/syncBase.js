/* The last-synced copy of an event's single-value fields, as fingerprints
 * (third review 30.9, סב55).
 *
 * The merge decides whole-event "who wins on scalars" by `updatedAt`. That is
 * right when one side edited and the other did not, and wrong the moment both
 * did: the phone renames the venue and pushes; the laptop, still holding the
 * copy from yesterday, edits a guest note later; on its next load the laptop's
 * copy is newer, wins every scalar, and pushes yesterday's venue back over the
 * phone's. Measured on the code before this file: the venue reverted.
 *
 * The missing piece is the common ancestor. `syncBase` holds, per field, a
 * fingerprint of the value the cloud held at `syncedVersion` — recorded
 * whenever the two are known to agree (a pull, a push that landed). Then:
 *
 *   only the cloud moved from the base → the cloud's value
 *   only this device moved             → this device's value
 *   both moved, or no base yet         → the old rule (newer updatedAt)
 *
 * Fingerprints, not copies: `eventSite` alone can be tens of kilobytes and the
 * whole thing sits in localStorage beside the event. A fingerprint that
 * disagrees for a representational reason (a default filled in, a key order)
 * only ever falls back to the old rule, or picks a value equal to the other.
 * Client-side only — neither cloud mapper carries it.
 */
import { normalizeEvent } from "./eventHelpers.js";
import { MEAL_DEFAULT } from "../data/constants.js";
import { arrivedSeatsOf } from "./arrival.js";
import { publishedString } from "./publishedPages.js";

export const SCALAR_FIELDS = [
  "name", "type", "date", "venue",
  "brideName", "groomName", "coupleType", "parentsType", "sideLabels",
  "celebrantName", "organizationName", "contactName", "ownerName",
  // 137 (6.10): without it the time followed "newer updatedAt wins whole" —
  // a stale laptop's unrelated edit put 17:00 back over the phone's 19:30.
  "receptionTime",
  // 138 — the personal link's greeting, the same argument as receptionTime.
  "personalGreeting",
  "collabActive", "hostessWriteActive", "giftBitPhone", "giftPayboxLink",
  "eventSite", "announcements", "noShowPct", "costs",
  // 171 — the printed cards' design and logo. Missing, a stale laptop's
  // unrelated edit pushed yesterday's design back over the phone's new one,
  // and the logo it replaced kept a reference the retention could never
  // clear (review, 8.12).
  "cardDesign",
  // 160 — the host's group pairs and near/far wishes. Missing, a stale
  // laptop's unrelated edit put back a pair the phone had just removed.
  "groupPrefs",
  // 195.6 — the tasks board's topics, the same argument: a stale laptop's
  // unrelated edit must not bring back a topic the phone deleted.
  "taskTopics",
  // Lists and maps the merge UNIONS but that keep no record of deletions. A
  // union brings back what the other device removed — a custom group, a
  // "sent" mark the host reset, an edited template put back to default — and
  // since סב67 a stale laptop merely opening the app pushed it back (fifth
  // review 30.9). Against the base: only the cloud changed it → the cloud's.
  "customGroups", "customTableTypes", "messagesSent", "messageTemplates",
  // 195.7a — the server's restore stamp. Two copies that differ on it never
  // reach this merge (the newer stamp is taken whole); listed so it follows
  // the base like every other single value, not "newer updatedAt wins".
  "restoredAt",
];

export function canonical(v) {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object") {
    return `{${Object.keys(v).sort()
      .filter(k => v[k] !== undefined)
      .map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

// cyrb53 — 53 bits, plenty for "did this field change".
function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// Only the scalar fields (and `type`, which the event-site and announcement
// defaults depend on) go through normalizeEvent: normalising 800 guests to
// fingerprint a venue name is not a price worth paying on every merge.
function fingerprints(ev) {
  if (!ev || typeof ev !== "object") return null;
  const n = normalizeEvent(Object.fromEntries(
    SCALAR_FIELDS.filter(f => f in ev).map(f => [f, ev[f]])));
  return Object.fromEntries(SCALAR_FIELDS.map(f => [f, hash(canonical(n[f]))]));
}

/* ── The event site, per key (33e) ───────────────────────────────────────────
 * `eventSite` is one scalar field above, so when BOTH devices touched the
 * site — one deleted a gallery photo, the other edited the story — the newer
 * copy won whole and the deleted photo came back (and a stale cover with it).
 * The base also keeps one fingerprint per site key, "key:fp,…", and a site
 * both sides changed is merged key by key: the side that moved each key wins
 * it, a key both moved goes to the newer copy as before. */
const siteOf = (ev) => normalizeEvent({ eventSite: ev?.eventSite, type: ev?.type }).eventSite;
function siteKeyFps(site) {
  return new Map(Object.keys(site || {}).map(k => [k, hash(canonical(site[k])).slice(-7)]));
}
const siteKeysString = (site) => [...siteKeyFps(site)].map(([k, fp]) => `${k}:${fp}`).join(",");

function mergeSiteByKey(merged, local, cloud, baseString) {
  const base = parseRowBase(baseString);
  const nm = siteOf(merged), nl = siteOf(local), nc = siteOf(cloud);
  const fl = siteKeyFps(nl), fc = siteKeyFps(nc), fm = siteKeyFps(nm);
  let out = nm, changed = false, localKept = false;
  for (const k of new Set([...fl.keys(), ...fc.keys()])) {
    const l = fl.get(k), c = fc.get(k), b = base.get(k);
    if (l === c || b === undefined) continue;
    const lMoved = l !== b, cMoved = c !== b;
    if (lMoved === cMoved) continue;
    const src = lMoved ? nl : nc;
    if (lMoved) localKept = true;
    if (fm.get(k) === (lMoved ? l : c)) continue;
    if (!changed) { out = { ...nm }; changed = true; }
    out[k] = src[k];
  }
  return { site: changed ? out : merged.eventSite, changed, localKept };
}

/* ── Per guest field (fifth review 30.9) ─────────────────────────────────────
 * Guest rows merged WHOLE: whichever side won on the event's updatedAt kept its
 * copy of every row both sides hold, so a note typed offline was lost the
 * moment any other device edited anything later, and a stale device that
 * renamed the venue wrote its old copy of a guest over a note already in the
 * cloud. The sync agent's fuzz: a single-editor guest field lost in 244 of 400
 * seeds; 0 with this. Same cure as the scalars — a per-field common ancestor,
 * stored compactly (one string per guest, one-letter keys, ~25-bit hashes: a
 * collision only makes a moved field read as unmoved, i.e. the old rule).
 * Arrival fields are left to mergeArrivals, which decides them by stamp. */
const ARRIVAL_KEYS = new Set(["arrivedSeats", "arrived", "arrivedAt", "arrivedBy"]);
const gfp = (v) => hash(canonical(v === undefined ? null : v)).slice(-5);
const KEY_CODE = { name: "n", phone: "p", side: "s", group: "g", count: "c", notes: "o", rsvp: "r", meal: "m",
  companions: "k", invitedCount: "i", tableType: "t", email: "e" };
const code = (k) => KEY_CODE[k] ?? k;
// A field a row does not carry reads as the value the app shows for it. The
// edit form writes every one of these on save — notes "", rsvp "pending",
// meal "regular", companions [] — and against a base row that never had the
// key (a guest added from an RSVP answer, an older version's row) that read as
// "this device changed it". When the other device really had changed it, both
// had "moved", the newer device won, and a vegan meal set on the phone was
// reset to regular by a phone-number fix on the laptop (sixth review 30.9).
const FIELD_DEFAULT = { notes: "", rsvp: "pending", meal: MEAL_DEFAULT, companions: [], count: 1,
  group: "", phone: "", side: "bride" };
const fieldFp = (k, v) => gfp(v === undefined || v === null ? (FIELD_DEFAULT[k] ?? null) : v);

/* The arrived seats themselves, not a fingerprint (ב1/ב8): a three-way merge
 * of a SET needs the base set, to tell "the greeter added seat 2" from "the
 * host removed it". A few small integers per arrived row — "@a:0.1.3" — and
 * nothing for a row nobody has marked. `@` keeps the key out of the guest
 * fields' namespace. */
const SEATS_KEY = "@a";

/* The guest's table in the seating map, as a fingerprint (ב2) — "@s:fp", only
 * for a seated guest; no entry reads as "unseated". */
const TABLE_KEY = "@s";
const seatFp = (tableId) => gfp(tableId ?? null);

/** `{ [guestId]: "key:fp,key:fp" }`, over the rows as normalizeEvent stores them. */
export function guestFingerprints(guests, seating = null) {
  if (!Array.isArray(guests)) return null;
  const rows = normalizeEvent({ guests }).guests;
  const map = seating && typeof seating === "object" ? seating : {};
  const out = {};
  for (const g of rows) {
    if (!g || typeof g !== "object" || !g.id) continue;
    const parts = [];
    for (const k of Object.keys(g)) {
      if (k === "id" || ARRIVAL_KEYS.has(k)) continue;
      const fp = fieldFp(k, g[k]);
      if (fp === fieldFp(k, undefined)) continue;   // absent reads as this anyway
      parts.push(`${code(k)}:${fp}`);
    }
    const seats = arrivedSeatsOf(g);
    if (seats.length) parts.push(`${SEATS_KEY}:${seats.join(".")}`);
    if (map[g.id]) parts.push(`${TABLE_KEY}:${seatFp(map[g.id])}`);
    out[g.id] = parts.join(",");
  }
  return out;
}

/* Table rows, the same per-field fingerprints as guests (ב2): a capacity the
 * phone changed was reverted by a stale laptop that won on updatedAt. */
export function tableFingerprints(tables) {
  if (!Array.isArray(tables)) return null;
  const out = {};
  for (const t of normalizeEvent({ tables }).tables) {
    if (!t?.id) continue;
    out[t.id] = Object.keys(t).filter(k => k !== "id")
      .map(k => [k, fieldFp(k, t[k])]).filter(([k, fp]) => fp !== fieldFp(k, undefined))
      .map(([k, fp]) => `${code(k)}:${fp}`).join(",");
  }
  return out;
}

/**
 * Per guest, the seat only one side moved since the base (ב2). The seating map
 * used to come whole from whichever side won on updatedAt, so a guest seated
 * on the phone was unseated again by a stale laptop that renamed the venue
 * later (and the other way round). `merged` is what the old rule built; a seat
 * that only one side changed is taken from that side, and a seat both changed
 * — or a guest the base does not know — is left as the old rule decided.
 * Returns `{ seating, localKept }`.
 */
export function threeWaySeating(merged, local, cloud, syncBase) {
  const base = syncBase?.guests;
  if (!base || typeof base !== "object" || syncBase.seatingBase !== "1") return { seating: merged, localKept: false };
  const L = local || {}, C = cloud || {};
  let out = merged, localKept = false;
  for (const id of new Set([...Object.keys(L), ...Object.keys(C)])) {
    if (L[id] === C[id] || typeof base[id] !== "string") continue;
    const b = parseRowBase(base[id]).get(TABLE_KEY) ?? seatFp(null);
    const lMoved = seatFp(L[id]) !== b, cMoved = seatFp(C[id]) !== b;
    if (lMoved === cMoved) continue;
    const v = lMoved ? L[id] : C[id];
    if (lMoved) localKept = true;
    if ((out[id] ?? undefined) === (v ?? undefined)) continue;
    out = out === merged ? { ...merged } : out;
    if (v) out[id] = v; else delete out[id];
  }
  return { seating: out, localKept };
}

/**
 * `id → number[] | null`: the seats the cloud held for that guest at the last
 * sync, for mergeArrivals. null for a guest the base does not know, and for a
 * base written before seats were recorded (no `arrivalsBase` mark) — where an
 * absent entry would otherwise read as "nobody had arrived" and un-mark people.
 */
export function arrivalBase(syncBase) {
  const guests = syncBase?.guests;
  if (!guests || typeof guests !== "object" || syncBase.arrivalsBase !== "1") return null;
  return (id) => {
    const s = guests[id];
    if (typeof s !== "string") return null;
    const v = parseRowBase(s).get(SEATS_KEY);
    return v ? v.split(".").map(Number).filter(n => Number.isInteger(n) && n >= 0) : [];
  };
}

function parseRowBase(s) {
  const m = new Map();
  if (typeof s !== "string" || !s) return m;
  for (const p of s.split(",")) { const i = p.indexOf(":"); if (i > 0) m.set(p.slice(0, i), p.slice(i + 1)); }
  return m;
}

/** One row on both sides: per field, the side that moved from the base wins;
 *  both moved, or no base for the row → the old whole-row rule (`preferLocal`). */
export function threeWayGuestRow(local, cloud, rowBase, preferLocal) {
  if (typeof rowBase !== "string") return { row: preferLocal ? local : cloud, localKept: false };
  const base = parseRowBase(rowBase);
  const out = { ...(preferLocal ? local : cloud) };
  let localKept = false;
  for (const k of new Set([...Object.keys(local), ...Object.keys(cloud)])) {
    if (k === "id" || ARRIVAL_KEYS.has(k)) continue;
    const b = base.get(code(k)) ?? fieldFp(k, undefined);
    const l = fieldFp(k, local[k]), c = fieldFp(k, cloud[k]);
    if (l === c) continue;
    const lMoved = l !== b, cMoved = c !== b;
    if (lMoved === cMoved) continue;
    const src = lMoved ? local : cloud;
    if (lMoved) localKept = true;
    if (src[k] === undefined) delete out[k]; else out[k] = src[k];
  }
  return { row: out, localKept };
}

// Cheap equality before any hashing: the same primitives, and arrays with the
// same items — true for the overwhelming majority of rows in any merge.
function sameRow(a, b) {
  if (a === b) return true;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    const x = a[k], y = b[k];
    if (x === y) continue;
    if (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => v === y[i])) continue;
    return false;
  }
  return true;
}

/** threeWayGuestRow over every id both sides hold, on an already-unioned list;
 *  what mergeArrivals decided on each merged row is kept. */
export function threeWayGuests(mergedRows, localRows, cloudRows, baseGuests, preferLocal) {
  if (!baseGuests || !Array.isArray(mergedRows) || !Array.isArray(localRows) || !Array.isArray(cloudRows)) {
    return { rows: mergedRows, localKept: false };
  }
  const L = new Map(localRows.filter(g => g?.id).map(g => [g.id, g]));
  const C = new Map(cloudRows.filter(g => g?.id).map(g => [g.id, g]));
  let localKept = false;
  const rows = mergedRows.map(g => {
    const l = L.get(g?.id), c = C.get(g?.id);
    if (!l || !c || sameRow(l, c)) return g;   // almost every row: nothing to decide
    const r = threeWayGuestRow(l, c, baseGuests[g.id], preferLocal);
    if (r.localKept) localKept = true;
    const merged = { ...r.row };
    for (const k of ARRIVAL_KEYS) { if (k in g) merged[k] = g[k]; else delete merged[k]; }
    return merged;
  });
  return { rows, localKept };
}

/* Task and vendor rows, per field like tables (audit G1-03, 11.12): a task
 * ticked done on the computer was reverted by any unrelated, later edit on the
 * phone, because the newer copy of the event brought its own copy of the row. */
function rowFingerprints(rows, key) {
  if (!Array.isArray(rows)) return null;
  const out = {};
  for (const r of normalizeEvent({ [key]: rows })[key] || []) {
    if (!r?.id) continue;
    out[r.id] = Object.keys(r).filter(k => k !== "id")
      .map(k => [k, fieldFp(k, r[k])]).filter(([k, fp]) => fp !== fieldFp(k, undefined))
      .map(([k, fp]) => `${code(k)}:${fp}`).join(",");
  }
  return out;
}

/* Id sets with a base (audit G1-01, G1-02, 11.12): guest and table locks and
 * the pairs marked "שני אנשים שונים". They went whole with whichever copy was
 * newer — an unrelated edit on the other device wiped a lock, or put back one
 * that was removed. Stored as the sorted ids, since a SET merge needs the base
 * set itself, not a fingerprint. */
const SET_FIELDS = { lockedGuests: "lg", lockedTables: "lt", dismissedDuplicates: "dd" };
const setString = (list) => JSON.stringify([...new Set((Array.isArray(list) ? list : []).map(String))].sort());

/**
 * Three-way merge of an id set. Per id: both sides agree → that; they differ →
 * the side that moved from the base. No base (an older copy) → `fallback`, the
 * list the old rule built. Order: `fallback` first, then additions.
 * Returns `{ list, localKept }`.
 */
export function threeWaySet(fallback, local, cloud, syncBase, field, exists = () => true) {
  const raw = syncBase?.[SET_FIELDS[field]];
  if (typeof raw !== "string") return { list: (fallback || []).filter(exists), localKept: false };
  let base;
  try { base = new Set(JSON.parse(raw)); } catch { return { list: (fallback || []).filter(exists), localKept: false }; }
  const L = new Set((local || []).map(String)), C = new Set((cloud || []).map(String));
  const keep = new Set();
  let localKept = false;
  for (const id of new Set([...L, ...C])) {
    const l = L.has(id), c = C.has(id);
    let v;
    if (l === c) v = l;
    else {
      const lMoved = l !== base.has(id);
      v = lMoved ? l : c;
      if (lMoved && l) localKept = true;
    }
    if (v && exists(id)) keep.add(id);
  }
  const out = [];
  for (const id of [...(fallback || []), ...(local || []), ...(cloud || [])]) {
    const k = String(id);
    if (keep.has(k) && !out.includes(id)) { out.push(id); keep.delete(k); }
  }
  // A local removal the cloud still holds is also "more than the cloud".
  if (!localKept) for (const id of C) if (!out.map(String).includes(id) && exists(id)) { localKept = true; break; }
  return { list: out, localKept };
}

/* ── What guests can open (107, 31.12) ───────────────────────────────────────
 * Which of the event's pages the cloud's copy has PUBLISHED: "site:1,
 * saveTheDate:0,…". The fingerprints above say a field moved, not which way,
 * and the editors have to know whether the publish itself has arrived — an
 * edit to the text of a page already out must not read "מפרסמים". Written by
 * publishedPages.js; a base from before 31.12 gets it in normalizeEvent. */
/** Is `page` ("site" or an announcement's key) published in the copy the cloud
 *  last held? null when this device does not know (no base yet). */
export function cloudPublished(syncBase, page) {
  if (typeof syncBase?.pub !== "string") return null;
  return syncBase.pub.split(",").includes(`${page}:1`);
}

/** Fingerprints of `ev`'s scalar fields, as normalizeEvent would store them —
 *  so a copy read back from the cloud and the copy that was sent agree — and
 *  of every guest's fields, under `guests`. */
export function syncBaseOf(ev) {
  const f = fingerprints(ev);
  if (f) {
    const g = guestFingerprints(ev?.guests, ev?.seating);
    if (g) { f.guests = g; f.arrivalsBase = "1"; f.seatingBase = "1"; }
    const t = tableFingerprints(ev?.tables);
    if (t) f.tables = t;
    const tk = rowFingerprints(ev?.tasks, "tasks");
    if (tk) f.tasks = tk;
    const vd = rowFingerprints(ev?.vendors, "vendors");
    if (vd) f.vendors = vd;
    for (const [field, k] of Object.entries(SET_FIELDS)) f[k] = setString(ev?.[field]);
    f.siteKeys = siteKeysString(siteOf(ev));
    f.pub = publishedString(ev);
  }
  return f;
}

/**
 * Per field, overrides `merged` where exactly one side moved from `base`.
 * Returns `{ event, localKept }` — `localKept` says a local value survived
 * that the cloud does not hold, so the result has to be pushed.
 */
export function threeWayScalars(merged, local, cloud, base) {
  if (!base || !local || !cloud) return { event: merged, localKept: false };
  const fl = fingerprints(local);
  const fc = fingerprints(cloud);
  const fm = fingerprints(merged);
  let event = merged;
  let localKept = false;
  for (const f of SCALAR_FIELDS) {
    const b = base?.[f];
    if (typeof b !== "string") continue;
    const lMoved = fl[f] !== b;
    const cMoved = fc[f] !== b;
    if (lMoved && cMoved && f === "eventSite" && typeof base.siteKeys === "string") {
      const r = mergeSiteByKey(event, local, cloud, base.siteKeys);
      if (r.changed) event = { ...event, eventSite: r.site };
      if (r.localKept) localKept = true;
      continue;
    }
    if (lMoved === cMoved) continue;   // a real conflict (old rule), or no change
    if (cMoved) {
      if (fm[f] !== fc[f]) event = { ...event, [f]: cloud[f] };
    } else {
      if (fm[f] !== fl[f]) event = { ...event, [f]: local[f] };
      localKept = true;
    }
  }
  return { event, localKept };
}
