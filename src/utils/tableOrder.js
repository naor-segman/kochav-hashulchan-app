/**
 * Tables in the order a person reads a hall: by number (owner, 11.12 — a list
 * read off a venue map came out in the model's order, 7, 6, 5, 4, 3, 2(R)…:
 * "למה הם לא מסודרים לפי מספרים ברצף? זה מוזר"), and reserve tables marked
 * (187a — the venue's "(R)").
 *
 * Display order only: the event keeps its tables in the order they were made.
 */

// "(R)1", "1(R)", "R1", "R 1", "1R", "R-1", "רזרבה 1", "רזרבה" — a reserve
// table, with or without its number.
const RESERVE_RE = /(^|[^A-Za-zא-ת])R($|[^A-Za-zא-ת])|רזרב/;

/** A venue label or a table name that says "reserve". */
export const isReserveLabel = (s) => RESERVE_RE.test(String(s ?? ""));

/** A table the host should see as reserve: the flag, or a name from before it. */
export const isReserve = (t) => t?.reserve === true || (t?.reserve !== false && isReserveLabel(t?.name));

/** The table's number — the LAST number in its name ("שולחן 12" → 12,
 *  "(R)28" → 28), or null. */
export function tableNumber(name) {
  const all = String(name ?? "").match(/\d+/g);
  return all ? Number(all[all.length - 1]) : null;
}

const collator = typeof Intl !== "undefined" ? new Intl.Collator("he", { numeric: true }) : null;

/**
 * Numbered tables by number (a reserve table after a regular one of the same
 * number), then the named ones ("שולחן הורים") by name. Stable.
 */
export function tablesInOrder(tables) {
  const list = Array.isArray(tables) ? tables : [];
  return list
    .map((t, i) => ({ t, i, n: tableNumber(t?.name), r: isReserve(t) ? 1 : 0 }))
    .sort((a, b) => {
      if (a.n !== null && b.n !== null && a.n !== b.n) return a.n - b.n;
      if ((a.n === null) !== (b.n === null)) return a.n === null ? 1 : -1;
      if (a.r !== b.r) return a.r - b.r;
      if (a.n === null && collator) {
        const c = collator.compare(String(a.t?.name ?? ""), String(b.t?.name ?? ""));
        if (c) return c;
      }
      return a.i - b.i;
    })
    .map(x => x.t);
}
