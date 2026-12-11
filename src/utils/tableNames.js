import { isReserveLabel, tableNumber } from "./tableOrder.js";

/**
 * Fresh table names that cannot collide with the ones already in the event.
 *
 * Two tables answering to one name is not cosmetic. The WhatsApp message, the
 * printed entry card and the violation list all address a table BY NAME, so a
 * duplicate sends two families to the same words and SeatingScreen's rename
 * guard refuses one outright. Anything that CREATES tables owes the same
 * promise the rename does.
 *
 * Counting from `tables.length` does not keep it: delete "שולחן 5" from a
 * fourteen-table event and the next table is named "שולחן 14", which is already
 * on the floor. So the count continues from the highest number ALREADY used
 * with this prefix, and every candidate is still checked against the names in
 * hand — a host who renamed a table by hand can have left "שולחן 20" sitting
 * above a much shorter list.
 *
 * TableBuilderScreen's batch-add and its preview call this too (fourth review
 * 30.9: the preview numbered from the table count and promised "רזרבה 7" for a
 * table saved as "רזרבה 1").
 *
 * @param {Array<{name?: string}>} existing — the event's current tables.
 * @param {number} count — how many new names are wanted.
 * @param {string} [prefix] — the word the numbering hangs off.
 * @returns {string[]} `count` names, unique against `existing` and each other.
 */
export function nextTableNames(existing, count, prefix = "שולחן") {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (n === 0) return [];

  const tables = Array.isArray(existing) ? existing : [];
  const taken  = new Set(tables.map(t => String(t?.name ?? "").trim()));

  // The prefix is data — a host can call their tables "שולחן (VIP)" — so it is
  // escaped before it becomes a pattern.
  const rx = new RegExp("^" + prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+(\\d+)$");
  let highest = 0;
  for (const name of taken) {
    const m = rx.exec(name);
    if (m) highest = Math.max(highest, Number(m[1]));
  }

  const names = [];
  let next = highest;
  while (names.length < n) {
    let candidate = prefix + " " + (++next);
    while (taken.has(candidate)) candidate = prefix + " " + (++next);
    taken.add(candidate);
    names.push(candidate);
  }
  return names;
}

/**
 * Names for tables read off a venue map (158): the venue's own numbering,
 * because the host will stand in that hall with the venue's manager saying
 * "table 7" (owner 9.12: "המספור… זהה למפה של האולם").
 *
 *   "7"        → "שולחן 7"      a bare number is a table number
 *   "(R)2", "2R", "R2" → "רזרבה 2"   the venue's reserve mark, in Hebrew (187a);
 *                                    the table is flagged `reserve` by applyDetection
 *   "רזרבה 2"  → "רזרבה 2"      anything else is the venue's own name for it
 *   null       → the next free "שולחן N"
 *
 * Still unique against the event and against each other: a label that is
 * taken (the hall already has "שולחן 7", or the map printed 7 twice) falls back
 * to the next free number rather than producing a duplicate.
 *
 * @param {Array<{name?: string}>} existing  the event's current tables
 * @param {Array<string|null>} labels        one per detected table, in order
 * @returns {string[]}
 */
export function detectedTableNames(existing, labels) {
  const list = Array.isArray(labels) ? labels : [];
  const taken = new Set((Array.isArray(existing) ? existing : []).map(t => String(t?.name ?? "").trim()));
  const named = list.map(l => {
    const t = typeof l === "string" ? l.trim() : "";
    if (!t) return null;
    const num = tableNumber(t);
    const name = /^\d+$/.test(t) ? `שולחן ${Number(t)}`
      : isReserveLabel(t) ? (num !== null ? `רזרבה ${num}` : "רזרבה")
      : t;
    if (taken.has(name)) return null;
    taken.add(name);
    return name;
  });
  // The rest are numbered after EVERYTHING above, the map's names included.
  const fresh = nextTableNames([...taken].map(name => ({ name })), named.filter(n => n === null).length);
  let i = 0;
  return named.map(n => n ?? fresh[i++]);
}

export default nextTableNames;
