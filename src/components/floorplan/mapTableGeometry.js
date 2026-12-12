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
// bounds() depends only on its three arguments and a hall map asks it for every
// table on every render — 150 tables re-measured on each tap in the table
// sheet (11.12). Kept per (shape, seats, angle); a hall has a handful.
const boundsCache = new Map();
export function bounds(shape, capacity, angle = 0) {
  const key = shape + "|" + capacity + "|" + angle;
  let b = boundsCache.get(key);
  if (!b) {
    if (boundsCache.size > 500) boundsCache.clear();
    b = measureBounds(shape, capacity, angle);
    boundsCache.set(key, b);
  }
  return { ...b };
}

function measureBounds(shape, capacity, angle) {
  const top = topSize(shape);
  const { w, h } = chairSize(capacity);
  const r = Math.max(w, h) / 2 + 1.5;
  // 158: a table the venue's map draws at an angle. The drawing turns about
  // the centre, so the box is taken over the TURNED points — the tabletop's
  // corners and every chair (a circle of radius r turns into itself).
  const a = ((Number(angle) || 0) * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const turn = (x, y) => [C + (x - C) * cos - (y - C) * sin, C + (x - C) * sin + (y - C) * cos];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const take = (x, y, pad) => {
    x0 = Math.min(x0, x - pad); x1 = Math.max(x1, x + pad);
    y0 = Math.min(y0, y - pad); y1 = Math.max(y1, y + pad);
  };
  if (top.kind === "rect") {
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) take(...turn(C + cx * top.hw, C + cy * top.hh), 0);
  } else {
    // An ellipse's own extent when turned — its bounding box's corners would
    // stick out past it (a round table turned 45° came out 40% too wide).
    const ex = Math.hypot(top.hw * cos, top.hh * sin), ey = Math.hypot(top.hw * sin, top.hh * cos);
    take(C - ex, C - ey, 0); take(C + ex, C + ey, 0);
  }
  for (const ch of chairs(shape, capacity)) take(...turn(ch.x, ch.y), r);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** "full" exactly at capacity, "over" past it, "open" below. */
export function fullness(taken, capacity) {
  const t = Math.max(0, Math.round(taken) || 0), c = Math.max(1, Math.round(capacity) || 1);
  return t > c ? "over" : t === c ? "full" : "open";
}
