import { arrangeGrid } from "../floorplan/arrangeGrid.js";
import { aspectOf } from "../../utils/eventHelpers.js";

/* 195.3 — "פרסו על המפה": every table that has no place on the hall map yet
 * gets one, in one tap — the sketch editor's "סדרו את השולחנות על הסקיצה",
 * now on the one map.
 *
 * A grid across the middle of the room in Hebrew reading order (table 1
 * top-right), the edges left for the walls, the stage and the entrance. A
 * STARTING POINT: the host then drags each table where it stands.
 *
 * The grid is sized for the WHOLE room, and a slot a placed table already
 * holds is skipped — sizing it by the missing tables alone put a table
 * exactly on top of a hand-placed one (it bit twice on the sketch: arrange,
 * add a table, arrange again).
 *
 * A hall with no proportions yet (built in taps, no map) is given a room of
 * DEFAULT_ASPECT; a map's own proportions are never changed. */

export const DEFAULT_ASPECT = 1.5;
// The room in px the grid is laid out against, and a table's box in it (a
// typical table is 7% of the room wide, plus its "0/10" line).
const ROOM_PX = 1000, CHIP_PX = 96;

const placedAt = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/**
 * @param {object} ev  the event
 * @returns {{ ev: object, added: number, fits: boolean }}  the event with the
 *   missing tables placed (the same object when there was nothing to do)
 */
export function spreadTables(ev) {
  const fp = ev.floorPlan || {};
  const aspect = aspectOf(fp.aspect) ?? DEFAULT_ASPECT;
  const cur = fp.tablePositions && typeof fp.tablePositions === "object" ? fp.tablePositions : {};
  const all = ev.tables || [];
  const missing = all.filter(t => !placedAt(cur[t.id]));
  const box = { width: ROOM_PX, height: ROOM_PX / aspect, chipW: CHIP_PX, chipH: CHIP_PX };
  const grid = arrangeGrid(all.length, box);
  if (!missing.length) return { ev, added: 0, fits: grid.fits };

  const { cols, rows, dx, dy, slot } = grid;
  // Under half the pitch, so a placed table blocks only the slot it is on.
  const minSep = Math.min(0.07, 0.4 * Math.min(dx, dy));
  const taken = all.map(t => cur[t.id]).filter(placedAt).map(p => ({ x: p.x, y: p.y }));
  const isFree = (p) => taken.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= minSep);

  const next = { ...cur };
  let i = 0;
  const limit = cols * rows + all.length + 8;
  for (const t of missing) {
    let p = slot(i);
    while (!isFree(p) && i < limit) { i += 1; p = slot(i); }
    i += 1;
    // A stale entry (a broken x) is replaced; anything else on it is kept.
    next[t.id] = { ...(cur[t.id] && typeof cur[t.id] === "object" ? cur[t.id] : {}), x: p.x, y: p.y };
    taken.push(p);
  }
  return {
    ev: {
      ...ev,
      floorPlan: {
        image: fp.image ?? null,
        elements: Array.isArray(fp.elements) ? fp.elements : [],
        ...fp,
        tablePositions: next,
        aspect,
      },
    },
    added: missing.length,
    fits: grid.fits,
  };
}
