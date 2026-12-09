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
 * @returns {Array<{ area: boolean, box: {left,top,w,h}, compact: boolean, labelAt: "center"|"top"|"bottom" }>}
 *   area: drawn as its own outline; box: where (px, before any rotation);
 *   compact: too crowded for its name — a small marker, the name in its title;
 *   labelAt: where inside an area the name goes.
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
    if (!tableBoxes.some(t => overlaps(full, t))) return { area, box: full, compact: false, labelAt: "center" };
    const s = MARK_H;
    return { area, compact: true, labelAt: "center",
      box: { left: clamp(cx - s / 2, PAD, roomW - s - PAD), top: clamp(cy - s / 2, PAD, roomH - s - PAD), w: s, h: s } };
  });
}
