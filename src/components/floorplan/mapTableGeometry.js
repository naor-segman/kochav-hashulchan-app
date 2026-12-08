/* 157 — the drawing of a table on the hall plan, as numbers (MapTable.jsx draws
 * them). A plan is read the way a venue manager reads one: the tabletop, a
 * chair for every place, facing the table. So each chair has a position AND a
 * rotation — a chair on the long side of a banquet table faces it, it is not a
 * dot that happens to be nearby.
 *
 * Units are the 120 × 120 viewBox, centre (60, 60).
 */
export const VB = 120;
const C = VB / 2;

/** The tabletop's half-sizes per shape. */
export function topSize(shape) {
  if (shape === "rect")    return { kind: "rect", hw: 42, hh: 20 };
  if (shape === "square")  return { kind: "rect", hw: 30, hh: 30 };
  if (shape === "ellipse" || shape === "oval") return { kind: "ellipse", hw: 40, hh: 27 };
  return { kind: "ellipse", hw: 31, hh: 31 };
}

/** Chair size shrinks as a table gets crowded, so chairs never touch. */
export function chairSize(capacity) {
  if (capacity > 18) return { w: 6, h: 5 };
  if (capacity > 12) return { w: 8, h: 6 };
  return { w: 10, h: 7 };
}

const GAP = 3;   // between the tabletop's edge and the chair

/** n evenly spaced centres along a side of length `len`, centred on 0. */
const along = (n, len) => Array.from({ length: n }, (_, i) => -len / 2 + (len * (i + 0.5)) / n);

/**
 * One chair per place: { x, y, rot } — the chair's centre and its rotation in
 * degrees (0 = the chair's long side horizontal, i.e. a chair above or below).
 *
 * A long table seats people the way a banquet table does: along both long
 * sides, plus one at each end once it is big enough — not walked around the
 * perimeter, which put chairs on the corners. A square table shares its
 * places between its four sides; a round one spaces them evenly.
 */
export function chairs(shape, capacity) {
  const n = Math.max(1, Math.min(30, Math.round(capacity) || 1));
  const top = topSize(shape);
  const { h } = chairSize(n);
  const off = GAP + h / 2;
  const out = [];
  if (top.kind === "rect") {
    const square = top.hw === top.hh;
    let sides;   // [top, right, bottom, left]
    if (square) {
      const base = Math.floor(n / 4), extra = n % 4;
      sides = [0, 1, 2, 3].map(i => base + (i < extra ? 1 : 0));
      // spread the extras to opposite sides first: top, bottom, then sides
      sides = [sides[0], sides[2], sides[1], sides[3]];
    } else {
      const ends = n >= 6 ? 2 : 0;
      const long = n - ends;
      sides = [Math.ceil(long / 2), ends / 2, Math.floor(long / 2), ends / 2];
    }
    along(sides[0], top.hw * 2).forEach(x => out.push({ x: C + x, y: C - top.hh - off, rot: 0 }));
    along(sides[1], top.hh * 2).forEach(y => out.push({ x: C + top.hw + off, y: C + y, rot: 90 }));
    along(sides[2], top.hw * 2).reverse().forEach(x => out.push({ x: C + x, y: C + top.hh + off, rot: 0 }));
    along(sides[3], top.hh * 2).reverse().forEach(y => out.push({ x: C - top.hw - off, y: C + y, rot: 90 }));
    return out;
  }
  const rx = top.hw + off, ry = top.hh + off;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;     // first chair at the top
    const x = C + rx * Math.cos(a), y = C + ry * Math.sin(a);
    // Facing the centre: the chair's long side is tangent to the table.
    const rot = (Math.atan2(y - C, x - C) * 180) / Math.PI + 90;
    out.push({ x, y, rot: Math.round(rot * 10) / 10 });
  }
  return out;
}

/**
 * The box the drawing actually fills, so a table is drawn at its own size and
 * the words under it sit under it — a fixed square left a round table using
 * half its box and its count floating far below.
 */
export function bounds(shape, capacity) {
  const top = topSize(shape);
  const { w, h } = chairSize(capacity);
  const r = Math.max(w, h) / 2 + 1.5;
  let x0 = C - top.hw, x1 = C + top.hw, y0 = C - top.hh, y1 = C + top.hh;
  for (const ch of chairs(shape, capacity)) {
    x0 = Math.min(x0, ch.x - r); x1 = Math.max(x1, ch.x + r);
    y0 = Math.min(y0, ch.y - r); y1 = Math.max(y1, ch.y + r);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** "full" exactly at capacity, "over" past it, "open" below. */
export function fullness(taken, capacity) {
  const t = Math.max(0, Math.round(taken) || 0), c = Math.max(1, Math.round(capacity) || 1);
  return t > c ? "over" : t === c ? "full" : "open";
}
