// Regenerates every static picture of the logo from ONE source,
// src/components/brand/logoGeometry.js. Since 12.12 they are the two words
// "unica" and "plan", stacked as in the logo, with no table (owner: "האייקון
// צריך לכלול את שתי המילים תסדר את זה"). What goes in each file is built in
// qa/lib/brandIcons.mjs (pure, so brandIcons.test.mjs reads the same strings):
//   public/favicon.svg            the words set heavier, on a white tile (browser tab)
//   public/apple-touch-icon.png   180 — iPhone home screen
//   public/pwa-192x192.png        192 — Android / installed app
//   public/pwa-512x512.png        512
//   public/pwa-maskable-512.png   512, the words inside the 80% safe zone
//   public/favicon-48x48.png      48 and 96 — favicon.svg as PNG, for Google's
//   public/favicon-96x96.png      search result (a multiple of 48 px)
//   public/favicon.ico            16 / 32 / 48 inside, for every client that
//                                 asks for /favicon.ico regardless (12.12)
// Colours are read from tokens.css, so a palette change is one re-run away.
// Deterministic: the same tree writes the same bytes.
//   node qa/brandAssets.mjs
import { createRequire } from 'module';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { brandColours, iconSpecs, packIco } from './lib/brandIcons.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const specs = iconSpecs(brandColours(readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8')));

writeFileSync(join(ROOT, 'public', specs.svg.file), specs.svg.svg + '\n');
console.log(`public/${specs.svg.file} written`);

const { chromium } = createRequire(ROOT + '/')('playwright');
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  const p = await b.newPage();
  for (const { file, size, svg } of specs.png) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0">${svg}</body></html>`);
    await p.screenshot({ path: join(ROOT, 'public', file), clip: { x: 0, y: 0, width: size, height: size } });
    console.log(`public/${file} written`);
  }
  // The favicon's raster copies keep favicon.svg's rounded corners, so the
  // ground outside the tile is transparent (omitBackground).
  const render = async (size, svg) => {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
    return p.screenshot({ clip: { x: 0, y: 0, width: size, height: size }, omitBackground: true });
  };
  for (const { file, size, svg } of specs.favicon.png) {
    writeFileSync(join(ROOT, 'public', file), await render(size, svg));
    console.log(`public/${file} written`);
  }
  const { ico } = specs.favicon;
  const images = [];
  for (const size of ico.sizes) images.push({ size, png: await render(size, ico.svg(size)) });
  writeFileSync(join(ROOT, 'public', ico.file), packIco(images));
  console.log(`public/${ico.file} written (${ico.sizes.join(' / ')})`);
} finally {
  await b.close();
}
