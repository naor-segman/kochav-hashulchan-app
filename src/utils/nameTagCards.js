import { tableLabel } from "../components/seating/tableLabel.js";
import { isReserve } from "./tableOrder.js";

/** How a card names a table: tableLabel, except a reserve table named for
 *  what it is ("רזרבה 1"), which takes no "שולחן" in front (192 SI-24). */
export function cardTableLabel(t) {
  const name = String(t?.name ?? "").trim();
  if (isReserve(t) && name.startsWith("רזרבה")) return name;
  return tableLabel(t);
}

/**
 * Every card's largest --fit (1, .95, … down to .55) at which its text fits.
 *
 * The same answer the loop it replaced gave, in a different order (192 SI-17,
 * P-06). That loop finished one card before starting the next: write --fit,
 * read scrollHeight, write, read — one forced layout per step per card, and
 * on a 1,000-guest event it re-ran on every keystroke in "שורה משלכם":
 * 223–434ms per character on a phone, 506ms of it in scrollHeight alone.
 * Here ALL cards step together: write every card that still overflows, then
 * read them all — one layout per step for the whole sheet, nine at most. The
 * cards do not affect each other's size, so each still lands on its own value.
 */
export function fitAll(els) {
  const over = (el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
  const fit = new Map(els.map(el => [el, 1]));
  for (const el of els) el.style.setProperty("--fit", "1");
  let todo = els.filter(over);
  while (todo.length) {
    for (const el of todo) {
      const f = Math.round((fit.get(el) - 0.05) * 100) / 100;
      fit.set(el, f);
      el.style.setProperty("--fit", String(f));
    }
    todo = todo.filter(el => fit.get(el) > 0.55 && over(el));
  }
  return fit;
}

