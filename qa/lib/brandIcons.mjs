// The icons as SVG strings — pure, so a test can read exactly what
// qa/brandAssets.mjs renders. Since 12.12 they carry the two words "unica" and
// "plan", stacked as in the logo, and no table (owner: "האייקון צריך לכלול את
// שתי המילים תסדר את זה").
import { wordLogo, toSvgString } from '../../src/components/brand/logoGeometry.js';

// Colours come from tokens.css, so a palette change is one re-run away.
export function brandColours(tokensCss) {
  const tok = name => {
    const m = tokensCss.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`));
    if (!m) throw new Error(`token --${name} not found in tokens.css`);
    return m[1];
  };
  return { ink: tok('text'), accent: tok('accent'), white: tok('surface'), paper: tok('surface') };
}

// The favicon is drawn 16–48 px wide, where the logo's own 17.6 stroke is
// under a pixel and "plan" at 0.62 is two pixels tall. The same letters, set
// for that size: heavier, and "plan" larger and as heavy as "unica" on screen
// (its weight is in its own units, before the scale). 36 was picked by
// rendering 30 / 36 / 42 at 16, 32 and 48 px: 30 stays grey at 16, 42 closes
// the u and the n at 48. 16 px is still a smudge — five letters in 15 pixels
// cannot be read — but it is dark-over-pink, and 32 px (a tab on any HiDPI
// screen) reads. The home-screen icons (180–512 px) are the logo itself.
export const FAVICON_WEIGHT = { stroke: 36, planScale: 0.85, planStroke: +(36 / 0.85).toFixed(2) };

// The 80% circle Android may crop a maskable icon to (the "safe zone").
export const SAFE_ZONE = 0.8;

/* The words centred on a square of `paper`. `fit` is how big they are:
   { width: f }  — the words span f of the side;
   { circle: f } — the corners of the words' box touch a circle of diameter
                   f × side, so nothing a round mask can crop is ink. */
export function tileSvg(logo, colours, { fit, rounded = false, size } = {}) {
  const { x, y, w, h } = logo.box;
  const side = fit.width ? w / fit.width : Math.hypot(w, h) / fit.circle;
  const cx = x + w / 2, cy = y + h / 2;
  const n = v => +v.toFixed(2);
  const vx = n(cx - side / 2), vy = n(cy - side / 2), s = n(side);
  const body = toSvgString(logo, colours).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const dims = size ? ` width="${size}" height="${size}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${s} ${s}"${dims}>`
    + `<rect x="${vx}" y="${vy}" width="${s}" height="${s}"${rounded ? ` rx="${n(s * 0.1875)}"` : ''} fill="${colours.paper}"/>`
    + body + '</svg>';
}

/* Every file qa/brandAssets.mjs writes, with what goes in it. */
export function iconSpecs(colours) {
  const logo = wordLogo();
  return {
    svg: { file: 'favicon.svg', svg: tileSvg(wordLogo(FAVICON_WEIGHT), colours, { fit: { width: 0.94 }, rounded: true }) },
    png: [
      // iOS rounds the corners itself; the words sit in the middle band, away
      // from them.
      { file: 'apple-touch-icon.png', size: 180, svg: tileSvg(logo, colours, { fit: { width: 0.88 }, size: 180 }) },
      { file: 'pwa-192x192.png', size: 192, svg: tileSvg(logo, colours, { fit: { width: 0.88 }, size: 192 }) },
      { file: 'pwa-512x512.png', size: 512, svg: tileSvg(logo, colours, { fit: { width: 0.88 }, size: 512 }) },
      { file: 'pwa-maskable-512.png', size: 512, svg: tileSvg(logo, colours, { fit: { circle: SAFE_ZONE * 0.96 }, size: 512 }) },
    ],
  };
}
