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

/* The favicon tile — the heavier words on a rounded white square — at a given
   pixel size (or none, for favicon.svg itself). */
export function faviconSvg(colours, size) {
  return tileSvg(wordLogo(FAVICON_WEIGHT), colours, { fit: { width: 0.94 }, rounded: true, size });
}

/* The raster copies of favicon.svg (12.12). Google's search result shows the
   page's declared icon and wants a square of a multiple of 48 px; many
   crawlers and older browsers ask for /favicon.ico whatever the page says,
   and with no such file Netlify's `/*` fallback answered it with index.html
   (200, text/html). Same drawing as favicon.svg, corners transparent. */
export const FAVICON_PNG_SIZES = [48, 96];
export const ICO_SIZES = [16, 32, 48];

/* Every file qa/brandAssets.mjs writes, with what goes in it. */
export function iconSpecs(colours) {
  const logo = wordLogo();
  return {
    svg: { file: 'favicon.svg', svg: faviconSvg(colours) },
    favicon: {
      png: FAVICON_PNG_SIZES.map(size => ({ file: `favicon-${size}x${size}.png`, size, svg: faviconSvg(colours, size) })),
      ico: { file: 'favicon.ico', sizes: ICO_SIZES, svg: size => faviconSvg(colours, size) },
    },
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

/* An .ico holding PNG images (the format every browser and crawler since
   Windows Vista reads): a 6-byte header, a 16-byte directory entry per image,
   then the PNG bytes. `images` is [{ size, png }] with png a Buffer/Uint8Array. */
export function packIco(images) {
  const head = 6 + 16 * images.length;
  const total = head + images.reduce((n, i) => n + i.png.length, 0);
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  v.setUint16(0, 0, true); v.setUint16(2, 1, true); v.setUint16(4, images.length, true);
  let off = head;
  images.forEach(({ size, png }, k) => {
    const e = 6 + 16 * k;
    v.setUint8(e, size >= 256 ? 0 : size); v.setUint8(e + 1, size >= 256 ? 0 : size);
    v.setUint8(e + 2, 0); v.setUint8(e + 3, 0);
    v.setUint16(e + 4, 1, true); v.setUint16(e + 6, 32, true);
    v.setUint32(e + 8, png.length, true); v.setUint32(e + 12, off, true);
    out.set(png, off); off += png.length;
  });
  return out;
}

/* The directory of an .ico, read back: [{ w, h, png }] — `png` is the image's
   own bytes. Throws on anything that is not an icon file (an HTML page served
   in its place, say). */
export function readIco(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 6 || v.getUint16(0, true) !== 0 || v.getUint16(2, true) !== 1) throw new Error('not an .ico file');
  const n = v.getUint16(4, true);
  return Array.from({ length: n }, (_, k) => {
    const e = 6 + 16 * k;
    const len = v.getUint32(e + 8, true), off = v.getUint32(e + 12, true);
    return { w: v.getUint8(e) || 256, h: v.getUint8(e + 1) || 256, png: b.subarray(off, off + len) };
  });
}

/* Width and height out of a PNG's IHDR. */
export function pngSize(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((x, i) => b[i] === x)) throw new Error('not a PNG');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: v.getUint32(16), h: v.getUint32(20) };
}
