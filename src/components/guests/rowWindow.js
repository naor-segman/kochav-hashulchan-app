/* Which rows of the guest list are drawn (192, P-05; third round).
 *
 * A long list draws its first `limit` rows, with "הציגו עוד" for the rest.
 * A guest who must be on screen beyond that — the one "הראו ברשימה" goes to,
 * the one whose edit form is open — used to stretch the drawing to REACH
 * them: one "הראו ברשימה" on guest #1,001 mounted all 1,001 rows (21,819
 * elements, more than before the cap) and kept them for the rest of the
 * visit, through every search and clear. Now such a guest is drawn on their
 * own after the first `limit`, with how many rows were passed over before
 * them, and the list never holds more than `limit` + those few.
 *
 * @param {object[]} visible  the filtered, sorted list
 * @param {number} limit      how many rows from the top are drawn
 * @param {(string|null|undefined)[]} keepIds guests that must be drawn
 * @returns {{ head: object[], tail: { g: object, skipped: number }[] }}
 *   `tail` in list order; `skipped` = rows not drawn between the previous
 *   drawn row and this one.
 */
export function rowWindow(visible, limit, keepIds = []) {
  const head = visible.length > limit ? visible.slice(0, limit) : visible;
  const at = [...new Set(keepIds.filter(Boolean))]
    .map(id => visible.findIndex(g => g.id === id))
    .filter(i => i >= limit)
    .sort((a, b) => a - b);
  const tail = at.map((i, k) => ({ g: visible[i], skipped: i - (k ? at[k - 1] + 1 : limit) }));
  return { head, tail };
}
