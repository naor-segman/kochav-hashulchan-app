/* The Unica Plan logo, as geometry (owner, 6.10: direction B2).
 *
 * Built like Unica's own logo — the name, and in place of Unica's tripod the
 * word "plan" under it. (Until 12.12 a round table with chairs sat above the
 * name.) The letters of "unica" are Unica's own, re-measured from the original
 * logo (cap height 100, stroke 17.6, round ends; the I is shorter than the rest,
 * the A has no crossbar and carries the drop). "plan" is set in the same
 * letters: p = stem + the n's bowl, l = a stem with an ascender (without it the
 * word read "pIan"), the same A with its drop (without it the A read Λ), n.
 *
 * Since 12.12 (WORKPLAN 133) the logo is the words only — wordLogo(). The
 * table went first from the app, then (owner, 12.12: "האייקון צריך לכלול את
 * שתי המילים") from the favicon, the home-screen icons and the og-image.
 *
 * Shapes are described with colour ROLES, not colours, so the React component
 * can paint them with CSS tokens and the asset script with hex values:
 *   ink    — the letters of "unica" and the drop's outline in "unica"
 *   accent — "plan" and the drop in "unica"
 *   white  — the highlight on that drop
 * Pure: no DOM, no React — node imports it to write public/favicon.svg.
 */

const STROKE = 17.6;
const TOP = 8.8;
const BASE = 91.2;

function arc(cx, cy, r, a0, a1) {
  const at = a => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)];
  const [x0, y0] = at(a0), [x1, y1] = at(a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${large} ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/* One glyph per letter: centre-line path, advance width, gap to the next. */
const GLYPHS = {
  u: { w: 91.8, gap: 13.7, d: `M8.8 ${TOP} V54.1 A37.1 37.1 0 0 0 83 54.1 V${TOP}` },
  n: { w: 90.5, gap: 16.4, d: `M8.8 ${BASE} V45.3 A36.45 36.45 0 0 1 81.7 45.3 V${BASE}` },
  i: { w: 17.8, gap: 15, d: `M8.9 17 V${BASE}` },
  c: { w: 87.7, gap: 9.6, d: arc(50.5, 50.5, 41.7, 43, 317) },
  a: { w: 105.5, gap: 14, d: `M8.8 ${BASE} L55.3 14 L96.8 ${BASE}`, drop: true },
  p: { w: 90.5, gap: 14, d: `M8.8 ${TOP} V128 M8.8 50 A36.45 36.45 0 1 1 81.7 50 A36.45 36.45 0 1 1 8.8 50` },
  l: { w: 17.8, gap: 14, d: `M8.9 -16 V${BASE}` },
};

const DROP = "M37.5 62 C 40 54, 50 53.5, 55 59 L 82.5 82.3 L 47 82.6 C 38 82.6, 34.5 70, 37.5 62 Z";
const HIGHLIGHT = "M47 61 C 51 58, 55 60, 59 64 C 55 63, 51 63, 47 61 Z";

/* A word as shapes, starting at x0. In "unica" the drop is the accent with an
   ink outline and a white highlight, as in Unica's logo; in "plan" (already
   the accent) the drop takes the ink colour so the A still reads as an A.
   `stroke` heavier than the logo's own is for the favicon (see wordLogo): each
   letter moves right by half the extra weight and the advance grows by all of
   it, so the white between the letters stays what it is at 17.6. */
function word(text, role, x0, dropRole, stroke = STROKE) {
  const extra = stroke - STROKE;
  const shapes = [];
  let x = x0;
  for (const ch of text) {
    const g = GLYPHS[ch];
    const at = x + extra / 2;
    shapes.push({ tag: "path", d: g.d, x: at, stroke: role, strokeWidth: stroke });
    if (g.drop) {
      if (dropRole === "accent") {
        shapes.push({ tag: "path", d: DROP, x: at, fill: "accent", stroke: role, strokeWidth: 2.2 });
        shapes.push({ tag: "path", d: HIGHLIGHT, x: at, fill: "white" });
      } else {
        shapes.push({ tag: "path", d: DROP, x: at, fill: dropRole });
      }
    }
    x += g.w + g.gap + extra;
  }
  const lastGap = GLYPHS[text[text.length - 1]].gap;
  return { shapes, width: x - x0 - lastGap };
}

/* "unica" with "plan" centred under it. In the logo "plan" is 0.62 of "unica"
   and its baseline sits at 128; the white between the two lines (the bottom of
   "unica" to the top of the l) is kept whatever the weights and scale. */
const PLAN_SCALE = 0.62;
const PLAN_Y = 128;
const LINE_GAP = PLAN_Y - (BASE + STROKE / 2) - PLAN_SCALE * (16 + STROKE / 2);
const PAD = 4;
const num = v => +v.toFixed(2);

/* The logo — the words only (owner, 12.12, WORKPLAN 133: "להוריד את הסימן
   הזה של השולחן מכל המקומות ולהשאיר רק את המילים"). The app, the icons and
   the link-preview image all draw it from here; there is no table any more.
   The box is the ink's own bounds plus PAD: the round stroke ends reach 0 and
   the width of "unica" across, the top of the u reaches TOP − stroke/2, and
   the p's descender reaches the bottom of "plan".
   Options (defaults = the logo): `stroke` the weight of "unica", `planStroke`
   the weight of "plan" in its own units (it is then scaled by `planScale`),
   `planScale` the size of "plan" against "unica". `box` is the same bounds as
   numbers, for composing the logo onto a tile. */
export function wordLogo({ stroke = STROKE, planStroke = STROKE, planScale = PLAN_SCALE } = {}) {
  const unica = word("unica", "ink", 0, "accent", stroke);
  const plan = word("plan", "accent", 0, "ink", planStroke);
  const top = TOP - stroke / 2;
  const unicaBottom = BASE + stroke / 2;
  const planY = unicaBottom + LINE_GAP + planScale * (16 + planStroke / 2);
  const bottom = planY + planScale * (128 + planStroke / 2);
  const width = Math.max(unica.width, plan.width * planScale);
  const box = { x: -PAD, y: num(top - PAD), w: num(width + 2 * PAD), h: num(bottom - top + 2 * PAD) };
  return {
    viewBox: `${box.x} ${box.y} ${(width + 2 * PAD).toFixed(1)} ${(bottom - top + 2 * PAD).toFixed(1)}`,
    box,
    groups: [
      { transform: "", shapes: unica.shapes },
      { transform: `translate(${((unica.width - plan.width * planScale) / 2).toFixed(2)} ${num(planY)}) scale(${planScale})`, shapes: plan.shapes },
    ],
  };
}

/* Serialise to an SVG string with concrete colours (for the static assets). */
export function toSvgString(logo, colours, { width, height, background } = {}) {
  const [vx, vy, vw, vh] = logo.viewBox.split(" ").map(Number);
  const paint = role => (role === "none" ? "none" : colours[role] || role);
  const attrs = s => {
    const a = [];
    if (s.fill) a.push(`fill="${paint(s.fill)}"`); else a.push('fill="none"');
    if (s.stroke) a.push(`stroke="${paint(s.stroke)}" stroke-width="${s.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`);
    if (s.x != null) a.push(`transform="translate(${s.x.toFixed(2)} 0)"`);
    return a.join(" ");
  };
  const shape = s => `<path d="${s.d}" ${attrs(s)}/>`;
  const body = logo.groups.map(g => `<g${g.transform ? ` transform="${g.transform}"` : ""}>${g.shapes.map(shape).join("")}</g>`).join("");
  const bg = background ? `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${background}"/>` : "";
  const size = (width ? ` width="${width}"` : "") + (height ? ` height="${height}"` : "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${logo.viewBox}"${size}>${bg}${body}</svg>`;
}
