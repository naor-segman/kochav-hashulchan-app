import { bounds } from "../floorplan/mapTableGeometry.js";

/* 158 — where and how big each table is drawn on the hall map (HallMap.jsx).
 *
 * A position's `len` is the table's long extent as a fraction of the MAP'S
 * width (detectedGeometry.js). MapTable's `size` is the px width of 100 units
 * of its drawing, so a table `len` of the room wide is drawn at
 *     size = len × roomW × 100 ÷ (its drawing's width in units).
 * A table with no `len` (placed by hand on a sketch) takes the hall's typical
 * size — the median of the tables that have one — or 7% of the room. */

const DEFAULT_LEN = 0.07;
const MAX_ROOM = 2400;

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const unitsWide = (t) => bounds(t.shape, Math.max(1, Math.round(t.capacity) || 1)).w;

/**
 * @param {Array} tables      the event's tables, in order (the order numbers them)
 * @param {object} positions  floorPlan.tablePositions
 * @param {number} frameW     the px width available
 * @param {number} minPx      the size a typical table must not fall under
 * @param {{maxH?: number, aspect?: number}} [fit]  a height the whole room must
 *        fit in (the confirm screen shows the hall at a glance) — it wins over minPx
 * @returns {{ placed: Array<{t, i, pos}>, unplaced: Array<{t, i}>, roomW: number, sizeOf: (t, pos) => number }}
 */
export function hallLayout(tables, positions, frameW, minPx, fit = {}) {
  const pos = positions && typeof positions === "object" ? positions : {};
  const placed = [], unplaced = [];
  (tables || []).forEach((t, i) => {
    const p = pos[t.id];
    if (p && finite(p.x) && finite(p.y)) placed.push({ t, i, pos: p });
    else unplaced.push({ t, i });
  });

  // Size per px of room width, per table that has a measured length.
  const k = (t, p) => (finite(p?.len) && p.len > 0 ? (p.len * 100) / unitsWide(t) : null);
  const ks = placed.map(({ t, pos: p }) => k(t, p)).filter(v => v !== null).sort((a, b) => a - b);
  const typical = ks.length ? ks[Math.floor(ks.length / 2)] : (DEFAULT_LEN * 100) / unitsWide({ shape: "round", capacity: 10 });

  // Never so narrow that the typical table is unreadable — the frame scrolls.
  let roomW = Math.min(MAX_ROOM, Math.max(frameW > 0 ? frameW : 800, minPx / typical));
  if (fit.maxH > 0 && fit.aspect > 0) roomW = Math.min(roomW, fit.maxH * fit.aspect, frameW > 0 ? frameW : roomW);
  roomW = Math.round(roomW);
  // Never under 30: below it the number cannot reach 11px and still fit on the
  // tabletop (MapTable.test.jsx). `size` is the host's own scale for a table
  // (195.3 — the sketch's resize, now on the one hall map): 0.6–2, 1 without.
  const scale = (p) => (finite(p?.size) && p.size > 0 ? p.size : 1);
  const sizeOf = (t, p) => Math.round(Math.min(300, Math.max(30, (k(t, p) ?? typical) * roomW * scale(p))));
  return { placed, unplaced, roomW, sizeOf };
}
