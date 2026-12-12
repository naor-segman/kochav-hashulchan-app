/* 158 — where a fixture's name goes on the hall map, so it neither runs off
 * the room nor sits on a table (found on the first real map, 9.12: "ספסלי
 * ישיבה" over table 17, "בר לאונג'" cut at the right-hand wall).
 *
 * Pure: px in, px out. HallMap measures nothing — a label's width is
 * estimated from its length, which is all the decision needs. */

const PAD = 2;
const MARK_H = 22;
const CHAR_PX = 7;       // a bold step--3 Hebrew letter, measured ≈ 6.4–7px
const ICON_PX = 18;
const NUDGE = 6, NUDGE_MAX = 72, EDGE = 12;
// How far a fixture's NAME may move to get clear of the tables. Further, and
// the name would point at the wrong place; a small mark goes up to NUDGE_MAX.
const NAMED_MAX = 36;
const HIT = 44;

const overlaps = (a, b) =>
  a.left < b.left + b.w - PAD && b.left < a.left + a.w - PAD &&
  a.top < b.top + b.h - PAD && b.top < a.top + a.h - PAD;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** The px box a label of this text needs (estimated). */
export function labelBox(text, hasIcon) {
  return { w: Math.round(String(text || "").length * CHAR_PX + (hasIcon ? ICON_PX : 0) + 14), h: MARK_H };
}

/**
 * @param {Array<{x:number,y:number,len?:number,wid?:number,angle?:number,label:string,icon?:string}>} fixtures
 *        positions as fractions of the room, sizes as fractions of its width
 * @param {Array<{left:number,top:number,w:number,h:number}>} tableBoxes  px
 * @param {number} roomW
 * @param {number} roomH
 * @returns {Array<{ area: boolean, box: {left,top,w,h}, compact: boolean, labelAt: "center"|"top"|"bottom", reach?: number }>}
 *   area: drawn as its own outline; box: where (px, before any rotation);
 *   compact: too crowded for its name — a small marker, the name in its title;
 *   labelAt: where inside an area the name goes;
 *   reach (compact only): px a finger's target may reach past the mark's edge
 *   with no table under it — 11 makes it 44, 0 is the mark alone.
 */
export function placeFixtures(fixtures, tableBoxes, roomW, roomH) {
  return (fixtures || []).map(f => {
    const cx = f.x * roomW, cy = f.y * roomH;
    const lb = labelBox(f.label, !!f.icon);
    const area = f.len > 0 && f.wid > 0 && f.len * roomW >= 64 && f.wid * roomW >= 22;

    if (area) {
      const w = Math.max(28, f.len * roomW), h = Math.max(18, f.wid * roomW);
      // A turned area keeps its centre; an upright one is kept inside the walls.
      const box = f.angle
        ? { left: cx - w / 2, top: cy - h / 2, w, h }
        : { left: clamp(cx - w / 2, 0, roomW - w), top: clamp(cy - h / 2, 0, roomH - h), w, h };
      if (f.angle) return { area, box, compact: false, labelAt: "center" };
      // The name inside the area: the centre, else the top or bottom edge —
      // wherever no table covers it.
      const lw = Math.min(lb.w, box.w), lx = box.left + (box.w - lw) / 2;
      const spots = {
        center: { left: lx, top: box.top + (box.h - lb.h) / 2, w: lw, h: lb.h },
        top:    { left: lx, top: box.top + PAD, w: lw, h: lb.h },
        bottom: { left: lx, top: box.top + box.h - lb.h - PAD, w: lw, h: lb.h },
      };
      const free = Object.keys(spots).find(k => !tableBoxes.some(t => overlaps(spots[k], t)));
      return { area, box, compact: false, labelAt: free || "center" };
    }

    // A marker: its name if it fits between the tables and inside the walls;
    // otherwise only a small mark — the name stays in its tooltip.
    const full = {
      left: clamp(cx - lb.w / 2, PAD, roomW - lb.w - PAD),
      top: clamp(cy - lb.h / 2, PAD, roomH - lb.h - PAD), w: lb.w, h: lb.h,
    };
    // A name that opens is a finger's 44px tall on a touch screen (its
    // ::after, HallMap.module.css): that whole reach keeps off the tables, or
    // a tap beside the name lands on the fixture instead of the table.
    const reach = (b) => ({ left: b.left - Math.max(0, HIT - b.w) / 2, top: b.top - Math.max(0, HIT - b.h) / 2,
      w: Math.max(HIT, b.w), h: Math.max(HIT, b.h) });
    if (!tableBoxes.some(t => overlaps(reach(full), t))) return { area, box: full, compact: false, labelAt: "center" };
    // Strictly clear of every table — not the label's 2px of slack: a mark
    // that grazes a table's edge is a tap that can land on the table.
    const clear = (b) => !tableBoxes.some(t => b.left < t.left + t.w && t.left < b.left + b.w && b.top < t.top + t.h && t.top < b.top + b.h);
    // Nearest first, in rings of NUDGE px up to `max`; null if none is clear.
    const nearest = (boxAt, max) => {
      for (let r = NUDGE; r <= max; r += NUDGE) {
        const steps = Math.max(8, Math.round((2 * Math.PI * r) / NUDGE));
        for (let k = 0; k < steps; k++) {
          const a = (2 * Math.PI * k) / steps;
          const b = boxAt(cx + r * Math.cos(a), cy + r * Math.sin(a));
          if (clear(b)) return b;
        }
      }
      return null;
    };
    // The name, a little off the table, before a nameless mark (192 AV-22):
    // "בר" beside table 28 was a 22px icon with its name only in a tooltip
    // a finger never sees.
    const nameAt = (x, y) => ({
      left: clamp(x - lb.w / 2, PAD, roomW - lb.w - PAD),
      top: clamp(y - lb.h / 2, PAD, roomH - lb.h - PAD), w: lb.w, h: lb.h,
    });
    const named = nearest((x, y) => reach(nameAt(x, y)), NAMED_MAX);
    if (named) {
      const box = { left: named.left + (named.w - lb.w) / 2, top: named.top + (named.h - lb.h) / 2, w: lb.w, h: lb.h };
      return { area, box, compact: false, labelAt: "center" };
    }
    const s = MARK_H;
    // EDGE from the walls: room for a finger's 44px around the 22px mark,
    // which the room's own edge would otherwise cut.
    const at = (x, y) => ({ left: clamp(x - s / 2, EDGE, roomW - s - EDGE), top: clamp(y - s / 2, EDGE, roomH - s - EDGE), w: s, h: s });
    // The small mark, moved off the tables to the nearest free spot (192
    // T-13): left where it was, "בר" sat under table 28's "4/10" and a tap on
    // it opened the table. Rings of NUDGE px, nearest first, up to NUDGE_MAX;
    // if the hall is too dense for any, it stays where the map put it.
    let box = at(cx, cy);
    if (!clear(box)) box = nearest(at, NUDGE_MAX) || box;
    // How far its finger's reach goes past its edge (192 r3): up to the 11px
    // that make the 22px mark 44, but never over a table. Clear only of the
    // mark itself, or not even that in a dense hall, a full reach took 36 of
    // 121 points of table 64's drawing and a tap there opened "בר".
    const grow = (d) => ({ left: box.left - d, top: box.top - d, w: box.w + 2 * d, h: box.h + 2 * d });
    let markReach = (HIT - s) / 2;
    while (markReach > 0 && !clear(grow(markReach))) markReach--;
    return { area, compact: true, labelAt: "center", box, reach: markReach };
  });
}
