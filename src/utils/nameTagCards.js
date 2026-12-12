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


/**
 * Fits the cards a page at a time, and only the pages asked for (192 r3, P-06).
 *
 * fitAll is cheap once the cards are laid out (37ms for 1,038 place cards at
 * 4x CPU, measured), but it READS every card, and that forces the browser to
 * style and lay out the whole sheet at once: switching a 1,000-guest event to
 * place cards spent 350ms of a 430–560ms long task inside the first
 * scrollHeight, laying out ~50 pages nobody was looking at. The pages now skip
 * that work while off screen (content-visibility in the CSS), and the screen
 * fits the pages on or near the screen, the others as they scroll in, and all
 * of them before printing.
 */
export function pageFitter(pages, fit = fitAll) {
  const done = new Set();
  const fitPages = (list) => {
    const todo = list.filter(p => !done.has(p));
    if (!todo.length) return;
    todo.forEach(p => done.add(p));
    fit(todo.flatMap(p => [...p.querySelectorAll("[data-fit]")]));
  };
  return {
    fitPages,
    /** Every page — before printing. */
    fitEvery: () => fitPages(pages),
    /** Again, the pages already fitted — a font or a logo changed every width. */
    refit: () => { const again = pages.filter(p => done.has(p)); again.forEach(p => done.delete(p)); fitPages(again); },
    isFitted: (p) => done.has(p),
  };
}
