// Reads the PIXELS of the generated icons and share image back (12.12: the
// icons carry the two words, no table). brandIcons.test.mjs checks the SVG
// strings; this checks what actually landed in public/:
//   - every file has its declared pixel size;
//   - not one pixel in a chair colour (teal / yellow / orange — the table's
//     chairs, the only place those tokens were ever used in a picture);
//   - the ink of "unica" and the accent of "plan" are both there;
//   - the maskable icon has nothing but ground outside the 80% safe circle;
//   - favicon.svg rasterised at 16, 32 and 48 px still shows both colours;
//   - favicon-48x48.png / favicon-96x96.png and every image inside
//     favicon.ico (16 / 32 / 48) — the declared size, no chair colour, both
//     words there (12.12: Google's result icon and /favicon.ico).
// It also writes the favicon at those sizes, enlarged, to <out>/favicon-sizes.png
// so a person can look at it.
//   node qa/brandIconsPixels.mjs [dir-with-the-files] [out-dir]
import { createRequire } from 'module';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { readIco, pngSize, FAVICON_PNG_SIZES, ICO_SIZES } from './lib/brandIcons.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const DIR = process.argv[2] || join(ROOT, 'public');
const OUT = process.argv[3] || tmpdir();
mkdirSync(OUT, { recursive: true });
const tokens = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8');
const hex = name => tokens.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))[1];
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const COL = { ink: rgb(hex('text')), accent: rgb(hex('accent')), paper: rgb(hex('surface')),
  teal: rgb(hex('logo-teal')), yellow: rgb(hex('logo-yellow')), orange: rgb(hex('logo-orange')) };

const FILES = [
  ['apple-touch-icon.png', 180, 180], ['pwa-192x192.png', 192, 192], ['pwa-512x512.png', 512, 512],
  ['pwa-maskable-512.png', 512, 512, { safe: 0.8 }], ['og-image.png', 1200, 630],
];

const { chromium } = createRequire(ROOT + '/')('playwright');
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
const failures = [];
const fail = m => { failures.push(m); console.log('  FAIL ' + m); };
try {
  const p = await b.newPage();
  await p.setContent('<body></body>');
  // Counts per colour, within a distance of 40 in RGB; outside-the-circle ink.
  // `white`: composite on white first — the favicon copies have transparent
  // corners, which read back as (0,0,0,0) and would count as ink.
  const measure = (url, size, safe, COL, white = false) => p.evaluate(async ({ url, size, safe, COL, white }) => {
    const img = new Image(); img.src = url; await img.decode();
    const w = size ? size : img.naturalWidth, h = size ? size : img.naturalHeight;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (white) { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const near = (i, k) => Math.hypot(d[i] - k[0], d[i + 1] - k[1], d[i + 2] - k[2]) < 40;
    // At 16 px no pixel is pure ink: a 1-px stroke always straddles two. So
    // the favicon is also counted by kind — dark grey (unica) and pink (plan).
    const n = { ink: 0, accent: 0, teal: 0, yellow: 0, orange: 0, outside: 0, dark: 0, pink: 0 };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (const k of ['ink', 'accent', 'teal', 'yellow', 'orange']) if (near(i, COL[k])) n[k]++;
      if (d[i] < 150 && Math.abs(d[i] - d[i + 1]) < 30 && Math.abs(d[i + 1] - d[i + 2]) < 30) n.dark++;
      if (d[i] - d[i + 1] > 60 && d[i] > 180) n.pink++;
      if (safe && !near(i, COL.paper) && Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2) > (safe * w) / 2) n.outside++;
    }
    return { w: img.naturalWidth, h: img.naturalHeight, n, area: w * h };
  }, { url, size, safe, COL, white });

  for (const [file, W, H, opt = {}] of FILES) {
    const path = join(DIR, file);
    if (!existsSync(path)) { fail(`${file}: missing`); continue; }
    const url = 'data:image/png;base64,' + readFileSync(path).toString('base64');
    const r = await measure(url, 0, opt.safe, COL);
    console.log(`${file}: ${r.w}×${r.h}`, JSON.stringify(r.n));
    if (r.w !== W || r.h !== H) fail(`${file}: ${r.w}×${r.h}, expected ${W}×${H}`);
    const chairs = r.n.teal + r.n.yellow + r.n.orange;
    if (chairs) fail(`${file}: ${chairs} pixels in the chair colours — the table is still drawn`);
    if (r.n.ink < r.area * 0.02) fail(`${file}: too little ink for "unica" (${r.n.ink})`);
    if (r.n.accent < r.area * 0.01) fail(`${file}: too little accent for "plan" (${r.n.accent})`);
    if (opt.safe && r.n.outside) fail(`${file}: ${r.n.outside} non-ground pixels outside the ${opt.safe * 100}% safe circle`);
  }

  // The favicon, rasterised the way a browser tab does — and kept for a look.
  const fav = join(DIR, 'favicon.svg');
  const favUrl = 'data:image/svg+xml;base64,' + readFileSync(fav).toString('base64');
  for (const s of [16, 32, 48]) {
    const r = await measure(favUrl, s, 0, COL);
    console.log(`favicon.svg @${s}px`, JSON.stringify(r.n));
    if (r.n.teal + r.n.yellow + r.n.orange) fail(`favicon.svg @${s}: chair colours`);
    if (r.n.dark < s || r.n.pink < s) fail(`favicon.svg @${s}: lost "unica" or "plan" (dark ${r.n.dark}, pink ${r.n.pink})`);
  }
  /* The raster favicons: the two PNGs, and each image inside favicon.ico. */
  const rasters = [];
  for (const s of FAVICON_PNG_SIZES) {
    const file = `favicon-${s}x${s}.png`, path = join(DIR, file);
    if (!existsSync(path)) { fail(`${file}: missing`); continue; }
    rasters.push({ label: file, s, buf: readFileSync(path) });
  }
  const icoPath = join(DIR, 'favicon.ico');
  if (!existsSync(icoPath)) fail('favicon.ico: missing');
  else {
    let entries = [];
    try { entries = readIco(readFileSync(icoPath)); } catch (e) { fail(`favicon.ico: ${e.message}`); }
    const got = entries.map(e => e.w).join('/');
    if (got !== ICO_SIZES.join('/')) fail(`favicon.ico holds ${got || 'nothing'}, expected ${ICO_SIZES.join('/')}`);
    for (const e of entries) rasters.push({ label: `favicon.ico ${e.w}px`, s: e.w, buf: Buffer.from(e.png), dir: e });
  }
  for (const { label, s, buf, dir } of rasters) {
    let size;
    try { size = pngSize(buf); } catch { fail(`${label}: not a PNG`); continue; }
    if (size.w !== s || size.h !== s || (dir && (dir.w !== s || dir.h !== s))) fail(`${label}: ${size.w}×${size.h}, expected ${s}×${s}`);
    const r = await measure('data:image/png;base64,' + buf.toString('base64'), 0, 0, COL, true);
    console.log(`${label}: ${r.w}×${r.h}`, JSON.stringify(r.n));
    if (r.n.teal + r.n.yellow + r.n.orange) fail(`${label}: ${r.n.teal + r.n.yellow + r.n.orange} pixels in the chair colours`);
    if (r.n.dark < s || r.n.pink < s) fail(`${label}: lost "unica" or "plan" (dark ${r.n.dark}, pink ${r.n.pink})`);
  }

  await p.setViewportSize({ width: 560, height: 200 });
  await p.setContent(`<body style="margin:12px;background:#dcdcdc;display:flex;gap:16px;align-items:flex-start">
    ${[16, 32, 48].map(s => `<div><canvas data-s="${s}"></canvas><div style="font:12px sans-serif">${s}px</div></div>`).join('')}</body>`);
  await p.evaluate(async url => {
    const img = new Image(); img.src = url; await img.decode();
    for (const c of document.querySelectorAll('canvas')) {
      const s = +c.dataset.s, z = Math.round(144 / s);
      const o = document.createElement('canvas'); o.width = o.height = s;
      o.getContext('2d').drawImage(img, 0, 0, s, s);
      c.width = c.height = s * z; const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(o, 0, 0, s * z, s * z);
    }
  }, favUrl);
  await p.screenshot({ path: join(OUT, 'favicon-sizes.png') });
  console.log('favicon at 16/32/48 (enlarged): ' + join(OUT, 'favicon-sizes.png'));
  // And the files themselves, enlarged without smoothing, on grey.
  await p.setViewportSize({ width: 900, height: 260 });
  await p.setContent(`<body style="margin:12px;background:#dcdcdc;display:flex;gap:16px;align-items:flex-start;font:12px sans-serif">
    ${rasters.map(r => `<div><img style="width:${r.s * Math.round(144 / r.s)}px;image-rendering:pixelated" src="data:image/png;base64,${r.buf.toString('base64')}"><div>${r.label}</div></div>`).join('')}</body>`);
  await p.waitForTimeout(200);
  await p.screenshot({ path: join(OUT, 'favicon-files.png') });
  console.log('favicon files (enlarged): ' + join(OUT, 'favicon-files.png'));
} finally {
  await b.close();
}
if (failures.length) { console.log(`\n${failures.length} failure(s)`); process.exit(1); }
console.log('\nall icon pixel checks passed');
