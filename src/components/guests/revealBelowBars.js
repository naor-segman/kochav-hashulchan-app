/* Bring a part of the page into view BELOW the bars stuck at the top of the
 * screen (192 r3, G-01 / M-02 / AV-01 / G-02).
 *
 * scrollIntoView({ block: "nearest" }) and the page's scroll-padding both
 * count a control that sits behind a sticky bar as "in view". The guests
 * screen has three bars that can stick — the app's top bar and area tabs
 * (Shell) and, on a phone, the search bar — and which of them is stuck, and
 * how tall it is, changes with the width, with the filters panel and with an
 * open editor. So the bars are MEASURED, not assumed: every element marked
 * data-sticky-bar that is position sticky or fixed and is at its stuck place
 * right now. Measured on 744 (iPad mini) and 390: the row's "עריכה" button,
 * focused after the editor closed, was at 60–117px under the search bar, and
 * a tap there hit the bar's "סינון ומיון".
 */

/** The lowest edge of the bars stuck at the top of the screen, in px. */
export function stuckBarsBottom(doc = document) {
  const win = doc.defaultView;
  let bottom = 0;
  for (const bar of doc.querySelectorAll("[data-sticky-bar]")) {
    const cs = win.getComputedStyle(bar);
    if (cs.position !== "sticky" && cs.position !== "fixed") continue;
    const r = bar.getBoundingClientRect();
    if (!r.height) continue;
    // Stuck = drawn at its `top`. A sticky bar still in its place in the flow
    // further down the page covers nothing.
    const stuckAt = parseFloat(cs.top);
    if (Number.isFinite(stuckAt) && Math.abs(r.top - stuckAt) > 1) continue;
    bottom = Math.max(bottom, r.bottom);
  }
  return bottom;
}

/**
 * Scroll so that `topEl`'s top is clear of the stuck bars and, room
 * permitting, `bottomEl`'s bottom is above the foot of the visible screen
 * (the visual viewport: a phone's keyboard takes its share). Nothing moves
 * when both already are. Two passes: a bar can stick or let go on the way.
 *
 * @returns {boolean} whether the page was scrolled
 */
export function revealBelowBars(topEl, bottomEl = topEl, { gap = 8, doc = document } = {}) {
  if (!topEl) return false;
  const win = doc.defaultView;
  let moved = false;
  for (let pass = 0; pass < 2; pass++) {
    const room = stuckBarsBottom(doc) + gap;
    const top = topEl.getBoundingClientRect().top;
    const bottom = (bottomEl || topEl).getBoundingClientRect().bottom;
    const vv = win.visualViewport;
    const foot = vv ? vv.offsetTop + vv.height : win.innerHeight;
    if (top >= room - 0.5 && bottom <= foot + 0.5) return moved;
    // The top always wins: a block taller than the screen starts under the bars.
    const by = top < room ? top - room : Math.min(bottom - foot, top - room);
    if (Math.abs(by) < 1) return moved;
    // "instant": reset.css makes the page scroll smooth by default, and a
    // glide would be measured half-way.
    win.scrollBy?.({ top: by, behavior: "instant" });
    moved = true;
  }
  return moved;
}
