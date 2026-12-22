import { VENUE_ELEMENTS } from "../data/constants.js";

/* 160 — the host's wishes about GROUPS (owner, 7.12): which groups may fill
 * each other's empty seats ("צבא ↔ לימודים"), and where in the hall a group
 * would rather sit ("קרוב לרחבה", "רחוק מהבמה").
 *
 *   ev.groupPrefs = {
 *     fill:  [["לימודים", "צבא"], …]          // pairs, by group name, both ways
 *     place: { "משפחה": { want: "near", kind: "dancefloor" }, … }
 *   }
 *
 * By group NAME, so a pair covers the group on both sides of the event. One
 * normaliser for every way in — localStorage, the cloud, the screen — so a
 * hand-edited or half-written value can never reach the engine.
 */

export const PLACE_WANTS = ["near", "far"];
const KINDS = new Set(VENUE_ELEMENTS.map(e => e.value));
const MAX_NAME = 120;

const name = (v) => (typeof v === "string" ? v.trim().slice(0, MAX_NAME) : "");

/** A pair, in one fixed order, so ["a","b"] and ["b","a"] are the same pair. */
export const pairKey = (a, b) => (a < b ? [a, b] : [b, a]);

export function normalizeGroupPrefs(p) {
  const src = p && typeof p === "object" && !Array.isArray(p) ? p : {};
  const seen = new Set();
  const fill = [];
  for (const pair of Array.isArray(src.fill) ? src.fill : []) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const a = name(pair[0]), b = name(pair[1]);
    if (!a || !b || a === b) continue;
    const k = pairKey(a, b);
    const id = k.join("\u0001");
    if (seen.has(id)) continue;
    seen.add(id);
    fill.push(k);
  }
  fill.sort((x, y) => (x[0] === y[0] ? x[1].localeCompare(y[1]) : x[0].localeCompare(y[0])));
  const place = {};
  const rawPlace = src.place && typeof src.place === "object" && !Array.isArray(src.place) ? src.place : {};
  for (const [g, v] of Object.entries(rawPlace)) {
    const gr = name(g);
    // "__proto__" as a key would replace the object's prototype, not add a group.
    if (!gr || gr === "__proto__" || !v || typeof v !== "object") continue;
    if (!PLACE_WANTS.includes(v.want) || !KINDS.has(v.kind)) continue;
    place[gr] = { want: v.want, kind: v.kind };
  }
  return { fill, place };
}

/**
 * A group's wish, or null. Own keys only: a group may be called anything,
 * and `place["constructor"]` is Object's constructor — a "wish" that put
 * that group first in line (found 12.12).
 */
export const wishOf = (prefs, group) =>
  (prefs?.place && Object.hasOwn(prefs.place, group) ? prefs.place[group] : null);

/** Is this pair allowed? */
export function canFill(prefs, a, b) {
  const [x, y] = pairKey(a, b);
  return (prefs?.fill || []).some(([p, q]) => p === x && q === y);
}

/** Add or remove a pair; returns new prefs. */
export function toggleFill(prefs, a, b) {
  const n = normalizeGroupPrefs(prefs);
  const [x, y] = pairKey(name(a), name(b));
  const has = n.fill.some(([p, q]) => p === x && q === y);
  return normalizeGroupPrefs({ ...n, fill: has ? n.fill.filter(([p, q]) => !(p === x && q === y)) : [...n.fill, [x, y]] });
}

/** Set a group's place wish, or clear it with null. */
export function setPlace(prefs, group, wish) {
  const n = normalizeGroupPrefs(prefs);
  const place = { ...n.place };
  if (Object.hasOwn(place, name(group))) delete place[name(group)];
  if (wish) place[name(group)] = wish;
  return normalizeGroupPrefs({ ...n, place });
}

/** Has the host said anything at all? */
export const hasGroupPrefs = (p) => {
  const n = normalizeGroupPrefs(p);
  return n.fill.length > 0 || Object.keys(n.place).length > 0;
};

/**
 * What the seating engine needs from the event: the wishes, plus the hall's
 * fixtures and proportions to measure "near" with. Positions are fractions of
 * the map, so x is scaled by its width ÷ height, or a wide hall would read
 * every table as near the dance floor across the room.
 */
export function seatingPrefsOf(ev) {
  const fp = ev?.floorPlan;
  return {
    ...normalizeGroupPrefs(ev?.groupPrefs),
    fixtures: Array.isArray(fp?.elements) ? fp.elements.filter(el => el && typeof el === "object") : [],
    aspect: Number.isFinite(fp?.aspect) && fp.aspect > 0 ? fp.aspect : 1,
  };
}

/**
 * The fixtures a group can be near or far from, one per kind, in the order
 * VENUE_ELEMENTS lists them — and whether the hall can measure it at all:
 * a fixture and at least two tables with a place on the map.
 *
 * @returns {{ kinds: Array<{kind, label}>, reason: null | "noFixtures" | "noPositions" }}
 */
export function placeOptions(ev) {
  const fp = ev?.floorPlan;
  const pos = fp?.tablePositions && typeof fp.tablePositions === "object" ? fp.tablePositions : {};
  const placed = (ev?.tables || []).filter(t => Number.isFinite(pos[t.id]?.x) && Number.isFinite(pos[t.id]?.y)).length;
  const present = new Set((Array.isArray(fp?.elements) ? fp.elements : [])
    .filter(el => el && Number.isFinite(el.x) && Number.isFinite(el.y)).map(el => el.kind));
  const kinds = VENUE_ELEMENTS.filter(e => present.has(e.value) && e.value !== "entrance" && e.value !== "giftbox")
    .map(e => ({ kind: e.value, label: e.label }));
  if (placed < 2) return { kinds, reason: "noPositions" };
  if (!kinds.length) return { kinds, reason: "noFixtures" };
  return { kinds, reason: null };
}

/* "קרוב לרחבת הריקודים" / "רחוק מהבמה" — the preposition joins the word,
   with its article, so each fixture carries both forms. */
const PLACE_WORDS = {
  chuppah:    ["לחופה", "מהחופה"],
  stage:      ["לבמה", "מהבמה"],
  buffet:     ["לבופה", "מהבופה"],
  bar:        ["לבר", "מהבר"],
  dancefloor: ["לרחבת הריקודים", "מרחבת הריקודים"],
  dj:         ["לעמדת ה-DJ", "מעמדת ה-DJ"],
  entrance:   ["לכניסה", "מהכניסה"],
  giftbox:    ["לקופסת המתנות", "מקופסת המתנות"],
};

/** "קרוב לבמה" / "רחוק מהבמה", or null. */
export function placeText(wish) {
  const w = PLACE_WORDS[wish?.kind];
  if (!w || !PLACE_WANTS.includes(wish.want)) return null;
  return wish.want === "near" ? `קרוב ${w[0]}` : `רחוק ${w[1]}`;
}

/** Said once, behind an ⓘ. */
export const GROUP_PREFS_HELP =
  "ההושבה האוטומטית מושיבה כל קבוצה יחד, בכמה שפחות שולחנות, אחד ליד השני. " +
  "כשנשארים מקומות פנויים בשולחן, היא משלימה אותם רק מקבוצה שסימנתם — למשל חברים מהצבא וחברים מהלימודים. " +
  "בלי סימון, קבוצה מצטרפת לאחרת רק כשחסרים שולחנות. " +
  "הכללים שלכם קודמים להעדפות: מי שנעול נשאר במקומו, \"יחד\" ו\"לא יחד\" נשמרים, ואף אחד לא נשאר בלי מקום בגלל העדפה.";

/**
 * 195.4 — how many wishes the "העדפות" part holds, for the event map's card:
 * a table set for a group or a side (159 stage B), a pair of groups that may
 * fill each other's seats, a group's near/far wish.
 */
export function preferenceCount(ev) {
  const prefs = normalizeGroupPrefs(ev?.groupPrefs);
  const anchors = (Array.isArray(ev?.tables) ? ev.tables : [])
    .filter(t => t?.prefer && (t.prefer.group || t.prefer.side)).length;
  return anchors + prefs.fill.length + Object.keys(prefs.place).length;
}
