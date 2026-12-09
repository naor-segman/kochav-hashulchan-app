/* 159 — the tables screen built around the hall, not a form (owner, 7.12:
 * "להפוך את סידור השולחנות ליותר משחקי, שלב אחרי שלב, פחות רשימתי").
 *
 * A "kind" is what a venue calls a table: its shape and how many sit at it.
 * The hall's tray groups tables by kind, so "+" adds one more of the same and
 * "−" takes one away. Pure functions; the screen draws them.
 */

/** The kinds offered when the hall is first built — the tables halls have. */
export const TABLE_KINDS = [
  { key: "round-12",  shape: "round",  capacity: 12, type: "regular", label: "עגול ל-12", note: "הנפוץ באולמות" },
  { key: "round-10",  shape: "round",  capacity: 10, type: "regular", label: "עגול ל-10", note: "קצת יותר מרווח" },
  { key: "rect-20",   shape: "rect",   capacity: 20, type: "knight",  label: "אבירים ל-20", note: "שולחן ארוך" },
  { key: "square-8",  shape: "square", capacity: 8,  type: "regular", label: "ריבוע ל-8", note: "אינטימי" },
];

const SHAPE_WORD = { round: "עגול", square: "ריבוע", rect: "אבירים", ellipse: "אליפסה" };

export const kindKey = (t) => `${t.shape || "round"}-${t.capacity}`;

/** "עגול ל-12" for any shape and size. */
export const kindLabel = ({ shape = "round", capacity }) => `${SHAPE_WORD[shape] || "שולחן"} ל-${capacity}`;

/**
 * The tray: every kind the hall has, in the order first used, then the
 * standard kinds not yet used (at 0) so adding one is a tap away.
 */
export function trayKinds(tables) {
  const seen = new Map();
  for (const t of tables || []) {
    const k = kindKey(t);
    if (!seen.has(k)) seen.set(k, { key: k, shape: t.shape || "round", capacity: t.capacity, type: t.type || "regular", label: kindLabel(t), ids: [] });
    seen.get(k).ids.push(t.id);
  }
  for (const k of TABLE_KINDS) {
    if (!seen.has(k.key)) seen.set(k.key, { ...k, ids: [] });
  }
  return [...seen.values()];
}

/** How many tables of `capacity` seat `seats` people — at least one. */
export const tablesFor = (seats, capacity) =>
  Math.max(1, Math.ceil(Math.max(0, Number(seats) || 0) / Math.max(1, capacity)));

/**
 * Which table "−" removes from a kind: never a locked one, an empty one before
 * one with people at it, and the newest (last in the list) among those.
 * Returns { id, seated } or null when the kind has no removable table.
 */
export function tableToRemove(kind, tables, seatedAt, lockedIds = []) {
  const locked = new Set(lockedIds);
  const ids = kind.ids.filter(id => !locked.has(id));
  if (!ids.length) return null;
  const order = (tables || []).map(t => t.id);
  const byNewest = [...ids].sort((a, b) => order.indexOf(b) - order.indexOf(a));
  const empty = byNewest.find(id => seatedAt(id) === 0);
  const id = empty ?? byNewest[0];
  return { id, seated: seatedAt(id) };
}
