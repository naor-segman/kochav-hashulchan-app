/* Two managers near 100% (review of 30.12 #5).
 *
 * Device B adds a guest while device A, a second earlier, added the last one
 * the package holds. B's save meets the conflict, merges A's rows in, and the
 * merged list is one over — the server refuses it (event_quota:records), and
 * every later save from B is refused the same way: B's other edits (a
 * seating change, an RSVP fixed by hand) never reach the cloud.
 *
 * So when a save is refused for records, this device lets go of ITS OWN
 * newest rows that the cloud has never had — as many as are over — and
 * saves the rest. Nothing is lost silently: the rows let go are kept on this
 * device under the event, and the guest screen says "לא נשמרו — אין מקום
 * בחבילה" with their names until the host closes it.
 *
 * "The cloud never had it" = not in syncBase.guests, the fingerprints of the
 * list as the cloud held it at the last pull or push that landed. With no
 * such base on an event that is in the cloud nothing can be told, and nothing
 * is let go.
 */

const KEY = "unica_unsaved_rows_v1";
const KEEP_EVENTS = 20;
const KEEP_ROWS = 200;
/** Said on window when rows were kept, so an open guest screen shows them. */
export const UNSAVED_ROWS_EVENT = "unica:unsaved-rows";

/** { used, allowance } of a refusal for records, or null. */
export function recordsRefusal(err) {
  const m = /event_quota:records\b[^\d]*(\d+)[^\d]+(\d+)/.exec(String(err?.message ?? ""));
  if (!m) return null;
  return { used: Number(m[1]), allowance: Number(m[2]) };
}

/** This device's rows the cloud has never had, in list order. */
export function unsyncedAdditions(ev) {
  const guests = Array.isArray(ev?.guests) ? ev.guests.filter((g) => g && g.id) : [];
  const base = ev?.syncBase?.guests;
  if (!base || typeof base !== "object") return ev?.cloudId ? [] : guests;
  return guests.filter((g) => !Object.prototype.hasOwnProperty.call(base, g.id));
}

/**
 * The event without its `over` newest additions, and those rows.
 * The rows go with everything that points at them — the seat, constraints,
 * locks — as a delete from the guest screen does.
 */
export function dropNewestAdditions(ev, over) {
  const n = Math.max(0, Math.floor(Number(over) || 0));
  const adds = unsyncedAdditions(ev);
  const dropped = n > 0 ? adds.slice(-n) : [];
  if (!dropped.length) return { event: ev, dropped: [] };
  return { event: withoutRows(ev, dropped.map((g) => g.id)), dropped };
}

/** The event without the guest rows `ids`, and what pointed at them. */
export function withoutRows(ev, ids) {
  const gone = new Set(ids);
  if (!gone.size || !Array.isArray(ev?.guests)) return ev;
  return {
    ...ev,
    guests: ev.guests.filter((g) => !gone.has(g?.id)),
    seating: Object.fromEntries(Object.entries(ev.seating || {}).filter(([gid]) => !gone.has(gid))),
    constraints: (ev.constraints || []).filter((c) => !gone.has(c?.guestA) && !gone.has(c?.guestB)),
    lockedGuests: (ev.lockedGuests || []).filter((g) => !gone.has(g)),
  };
}

function readAll() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** The rows kept for this event, oldest first. */
export function readUnsavedRows(eventId) {
  const v = eventId ? readAll()[eventId] : null;
  return Array.isArray(v) ? v.filter((g) => g && typeof g === "object") : [];
}

/** Keep `rows` for this event (beside any kept before); tells open screens. */
export function keepUnsavedRows(eventId, rows) {
  if (!eventId || !Array.isArray(rows) || !rows.length) return;
  try {
    const all = readAll();
    const had = readUnsavedRows(eventId);
    const ids = new Set(rows.map((g) => g.id));
    const next = [...had.filter((g) => !ids.has(g.id)), ...rows].slice(-KEEP_ROWS);
    delete all[eventId];
    const entries = Object.entries(all).slice(-(KEEP_EVENTS - 1));
    entries.push([eventId, next]);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* storage refused: the toast still names them */ }
  try { window.dispatchEvent(new CustomEvent(UNSAVED_ROWS_EVENT, { detail: { eventId } })); } catch { /* no window */ }
}

/** The host closed the notice. */
export function clearUnsavedRows(eventId) {
  if (!eventId) return;
  try {
    const all = readAll();
    if (!(eventId in all)) return;
    delete all[eventId];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* nothing to do */ }
  try { window.dispatchEvent(new CustomEvent(UNSAVED_ROWS_EVENT, { detail: { eventId } })); } catch { /* no window */ }
}

const nameOf = (g) => (typeof g?.name === "string" && g.name.trim()) || "אורח ללא שם";

/** "לא נשמרו — אין מקום בחבילה: דנה, יוסי ועוד 3." */
export function unsavedRowsText(rows, show = 5) {
  const list = (rows || []).map(nameOf);
  if (!list.length) return "";
  const head = list.slice(0, show).join(", ");
  const rest = list.length - show;
  return `לא נשמרו — אין מקום בחבילה: ${head}${rest > 0 ? ` ועוד ${rest}` : ""}.`;
}
