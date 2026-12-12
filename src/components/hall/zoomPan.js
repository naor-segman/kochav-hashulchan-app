/**
 * 192 T-12 (owner 12.12: "אפשר זום וגלילה") — the arithmetic of zoom and pan
 * in the whole-hall window, kept pure so it is tested without a browser.
 *
 * A view is { s, x, y }: the room's content is drawn at scale `s` from its
 * top-left corner, then moved by (x, y) px inside the window. Physical px —
 * a CSS transform does not care that the page is RTL.
 *
 * dims: { cw, ch } the content's own size at scale 1, { vw, vh } the window's.
 */
export const ZOOM_MIN = 1;
export const ZOOM_STEP = 1.5;

/** The scale bounded to [1, max], and the content kept on the window: along an
 *  axis where it is smaller than the window it is centred, where it is larger
 *  its edges never come inside the window's (no empty band beside the room). */
export function clampView({ s, x, y }, { cw, ch, vw, vh }, max) {
  const sc = Math.min(max, Math.max(ZOOM_MIN, s));
  const fit = (t, c, v) => (c * sc <= v ? (v - c * sc) / 2 : Math.min(0, Math.max(v - c * sc, t)));
  return { s: sc, x: fit(x, cw, vw), y: fit(y, ch, vh) };
}

/** Zoom to `s2` keeping the point (px, py) of the window — the fingers, the
 *  mouse — over the same spot of the room. */
export function zoomAt(view, px, py, s2, dims, max) {
  const sc = Math.min(max, Math.max(ZOOM_MIN, s2));
  const k = sc / view.s;
  return clampView({ s: sc, x: px - (px - view.x) * k, y: py - (py - view.y) * k }, dims, max);
}

/** The opening view: the whole room, fitted, centred. */
export const fitView = (dims, max) => clampView({ s: ZOOM_MIN, x: 0, y: 0 }, dims, max);

/** A wheel's turn as a zoom factor. A mouse notch is ~100px (or 3 lines); a
 *  trackpad pinch comes as small deltas with ctrlKey and needs more gain. */
export function wheelFactor({ deltaY, deltaMode = 0, ctrlKey = false }) {
  const px = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1);
  return Math.exp(-px * (ctrlKey ? 0.01 : 0.0015));
}

/** How far a finger or the mouse may move and still be a tap, in px. */
export const TAP_SLOP = 8;
