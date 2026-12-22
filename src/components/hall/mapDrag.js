/* 195.3 — moving a table or a fixture on the hall map itself (owner 22.12:
 * "באחד מהם אני יכול לשחק עם השולחנות, באחד מהם אני לא"). The sketch tab
 * could drag and the hall could not; there is one map now, and it does both.
 *
 * A mouse picks a thing up once it has moved MOUSE_SLOP px; a finger has to
 * rest on it for TOUCH_HOLD_MS first, and a swipe that starts on it scrolls
 * the page (192 T-04 — the rule the sketch editor kept). While it moves, the
 * node is shifted with the CSS `translate` property only — nothing re-renders
 * — and on release `onDrop(dx, dy)` gets the distance in px. A press that
 * never moved is a tap: `state.dragged` stays false and the click goes on. */

export const TOUCH_HOLD_MS = 220;
export const TOUCH_TOLERANCE = 6;
export const MOUSE_SLOP = 6;

/** A position kept inside the room, to 3 decimals. */
export const clampPos = (v) => Math.min(0.96, Math.max(0.04, Math.round(v * 1000) / 1000));

/**
 * @param {PointerEvent} e        the pointerdown on the thing
 * @param {{ node: HTMLElement, state: { dragged: boolean }, onDrop: (dx: number, dy: number) => void }} o
 */
export function followPointer(e, { node, state, onDrop }) {
  if (!node || (e.pointerType === "mouse" && e.button !== 0)) return;
  const x0 = e.clientX, y0 = e.clientY;
  state.dragged = false;
  let last = [0, 0];
  const show = (dx, dy) => {
    last = [dx, dy];
    node.style.translate = `${dx}px ${dy}px`;
    node.dataset.moving = "";
  };
  const clear = () => {
    node.style.translate = "";
    delete node.dataset.moving;
    delete node.dataset.lifted;
  };

  if (e.pointerType === "touch") {
    let live = false;
    const timer = setTimeout(() => { live = true; node.dataset.lifted = ""; }, TOUCH_HOLD_MS);
    // Non-passive, so a drag that has started can keep the page still.
    const move = (evt) => {
      const t = evt.touches[0];
      if (!t) return;
      const dx = t.clientX - x0, dy = t.clientY - y0;
      if (!live) { if (Math.hypot(dx, dy) > TOUCH_TOLERANCE) end(false); return; }
      evt.preventDefault();
      state.dragged = true;
      show(dx, dy);
    };
    const done = () => end(true);
    const cancel = () => end(false);
    function end(commit) {
      clearTimeout(timer);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", done);
      window.removeEventListener("touchcancel", cancel);
      clear();
      if (commit && state.dragged) onDrop(last[0], last[1]);
    }
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", done);
    window.addEventListener("touchcancel", cancel);
    return;
  }

  const move = (evt) => {
    const dx = evt.clientX - x0, dy = evt.clientY - y0;
    if (!state.dragged && Math.hypot(dx, dy) <= MOUSE_SLOP) return;
    state.dragged = true;
    evt.preventDefault();
    show(dx, dy);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    clear();
    if (state.dragged) onDrop(last[0], last[1]);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** The arrow keys' step on a focused table or fixture: 1% of the room, 5% with
 *  Shift. Null for any other key. */
export function arrowStep(e) {
  const s = e.shiftKey ? 0.05 : 0.01;
  return { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key] || null;
}

/** Where on the room a new table is furthest from every placed one — the
 *  keyboard marker starts there (192 T-06). Positions are fractions of the
 *  room; distances are measured in its real proportions. */
export function emptiestSpot(positions, aspect = 1.5) {
  let best = { x: 0.5, y: 0.5 }, bestD = -1;
  for (let y = 0.1; y <= 0.9001; y += 0.05) for (let x = 0.1; x <= 0.9001; x += 0.05) {
    let d = Infinity;
    for (const p of positions) d = Math.min(d, Math.hypot((p.x - x) * aspect, p.y - y));
    if (d > bestD + 1e-9) { bestD = d; best = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }; }
  }
  return best;
}
