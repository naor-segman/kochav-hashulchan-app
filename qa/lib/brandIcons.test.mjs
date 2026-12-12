// The icons carry the two words and no table (owner, 12.12: "האייקון צריך
// לכלול את שתי המילים תסדר את זה"). The PNGs are rendered from these exact
// strings by qa/brandAssets.mjs; their pixels are checked by
// qa/brandIconsPixels.mjs (chair colours, safe zone, sizes).
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import * as geometry from '../../src/components/brand/logoGeometry.js';
import { brandColours, iconSpecs, FAVICON_WEIGHT, SAFE_ZONE, FAVICON_PNG_SIZES, ICO_SIZES, packIco, readIco, pngSize } from './brandIcons.mjs';

const ROOT = new URL('../..', import.meta.url).pathname;
const tokens = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8');
const C = brandColours(tokens);
const specs = iconSpecs(C);
const all = [specs.svg, ...specs.png];
const tok = name => tokens.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))[1];

describe('icons — the two words, no table (12.12)', () => {
  it('every icon is a tile and the nine letters of "unica" + "plan" — no circles, no chairs', () => {
    for (const { file, svg } of all) {
      expect(svg, file).not.toMatch(/<circle/);
      expect(svg.match(/<rect/g), file).toHaveLength(1);          // the tile itself
      for (const chair of ['logo-teal', 'logo-yellow', 'logo-orange'])
        expect(svg.toUpperCase(), `${file} ${chair}`).not.toContain(tok(chair).toUpperCase());
      const letters = [...svg.matchAll(/<path d="[^"]*" fill="none" stroke="(#[0-9A-Fa-f]{6})" stroke-width="([\d.]+)"/g)]
        .filter(m => +m[2] > 10);
      expect(letters.filter(m => m[1] === C.ink), `${file}: unica`).toHaveLength(5);
      expect(letters.filter(m => m[1] === C.accent), `${file}: plan`).toHaveLength(4);
    }
  });

  it('the logo module no longer draws a table at all', () => {
    expect(geometry.markLogo).toBeUndefined();
    expect(geometry.stackedLogo).toBeUndefined();
    expect(readFileSync(join(ROOT, 'src/components/brand/logoGeometry.js'), 'utf8')).not.toMatch(/chair\d|tag: "(circle|rect)"/);
  });

  it('the words fill the square: "unica" spans most of the side', () => {
    for (const { file, svg } of all) {
      const side = +svg.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+) /)[1];
      const logo = file === 'favicon.svg' ? geometry.wordLogo(FAVICON_WEIGHT) : geometry.wordLogo();
      const share = logo.box.w / side;
      expect(share, file).toBeGreaterThan(file.includes('maskable') ? 0.68 : 0.85);
      expect(share, file).toBeLessThan(0.97);
    }
  });

  it('the maskable icon keeps every corner of the words inside the 80% safe circle', () => {
    const { svg } = specs.png.find(s => s.file === 'pwa-maskable-512.png');
    const [vx, vy, side] = svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) /).slice(1).map(Number);
    const cx = vx + side / 2, cy = vy + side / 2, r = (SAFE_ZONE * side) / 2;
    const { x, y, w, h } = geometry.wordLogo().box;
    for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]])
      expect(Math.hypot(px - cx, py - cy)).toBeLessThanOrEqual(r);
  });

  it('the favicon is the words set heavier, "plan" larger — legible at 16–48 px', () => {
    const fav = geometry.wordLogo(FAVICON_WEIGHT);
    const logo = geometry.wordLogo();
    expect(fav.groups[0].shapes[0].strokeWidth).toBeGreaterThan(logo.groups[0].shapes[0].strokeWidth * 1.5);
    expect(fav.groups[1].transform).toMatch(/scale\(0\.85\)$/);
    // letters keep their white: the extra weight is added to the advance
    const xs = fav.groups[0].shapes.filter(s => s.strokeWidth > 10).map(s => s.x);
    const base = logo.groups[0].shapes.filter(s => s.strokeWidth > 10).map(s => s.x);
    xs.slice(1).forEach((x, i) => expect(x - xs[i]).toBeCloseTo(base[i + 1] - base[i] + (FAVICON_WEIGHT.stroke - 17.6), 5));
  });

  it('public/favicon.svg is what the generator writes (re-run qa/brandAssets.mjs after a change)', () => {
    expect(readFileSync(join(ROOT, 'public/favicon.svg'), 'utf8')).toBe(specs.svg.svg + '\n');
  });

  it('the logo itself is unchanged by the icon options (the app draws the defaults)', () => {
    expect(geometry.wordLogo().viewBox).toBe('-4 -4 456.0 220.8');
    expect(geometry.wordLogo().groups[1].transform).toBe('translate(116.65 128) scale(0.62)');
  });
});

/* Google's result icon and /favicon.ico (owner 12.12: "הלוגו לא ירד… מהסימן
   בגוגל"). Google reads the icon the page DECLARES and wants a square of a
   multiple of 48 px; crawlers and older clients ask for /favicon.ico whatever
   the page says, and with no such file netlify.toml's `/*` → /index.html
   answered it with the HTML page (200, text/html). */
describe('favicon.ico and the 48 px icon (12.12)', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const icons = [...html.matchAll(/<link rel="icon"([^>]*)>/g)].map(m => ({
    href: (m[1].match(/href="([^"]+)"/) || [])[1],
    sizes: (m[1].match(/sizes="([^"]+)"/) || [])[1],
    type: (m[1].match(/type="([^"]+)"/) || [])[1],
  }));

  it('index.html declares /favicon.ico, the SVG and a 48×48 PNG — and every file is in public/', () => {
    const hrefs = icons.map(i => i.href);
    expect(hrefs).toContain('/favicon.ico');
    expect(hrefs).toContain('/favicon.svg');
    const png48 = icons.find(i => i.type === 'image/png' && i.sizes === '48x48');
    expect(png48?.href).toBe('/favicon-48x48.png');
    for (const { href } of icons) expect(existsSync(join(ROOT, 'public', href)), href).toBe(true);
  });

  it('every PNG icon declared is the size it says, and a multiple of 48', () => {
    for (const { href, sizes, type } of icons.filter(i => i.type === 'image/png')) {
      const [w, h] = sizes.split('x').map(Number);
      expect(w % 48, href).toBe(0);
      expect(pngSize(readFileSync(join(ROOT, 'public', href))), `${href} (${type})`).toEqual({ w, h });
    }
    expect(FAVICON_PNG_SIZES.every(s => existsSync(join(ROOT, `public/favicon-${s}x${s}.png`)))).toBe(true);
  });

  it('public/favicon.ico is a real icon holding 16, 32 and 48 px PNGs — the sizes it is declared with', () => {
    const entries = readIco(readFileSync(join(ROOT, 'public/favicon.ico')));
    expect(entries.map(e => e.w)).toEqual(ICO_SIZES);
    for (const e of entries) expect(pngSize(e.png), `${e.w}px`).toEqual({ w: e.w, h: e.h });
    const ico = icons.find(i => i.href === '/favicon.ico');
    expect(ico.sizes).toBe(ICO_SIZES.map(s => `${s}x${s}`).join(' '));
  });

  it('the raster favicons are drawn from the same tile as favicon.svg', () => {
    const body = svg => svg.replace(/^<svg[^>]*>/, '');
    for (const { file, size, svg } of specs.favicon.png) {
      expect(svg, file).toContain(`width="${size}" height="${size}"`);
      expect(body(svg), file).toBe(body(specs.svg.svg));
    }
    for (const s of specs.favicon.ico.sizes) expect(body(specs.favicon.ico.svg(s))).toBe(body(specs.svg.svg));
  });

  it('packIco / readIco round-trip, and readIco refuses an HTML page served in its place', () => {
    const fake = s => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, s, 0, 0, 0, s, s]);
    const out = readIco(packIco([{ size: 16, png: fake(16) }, { size: 48, png: fake(48) }]));
    expect(out.map(e => [e.w, e.h, pngSize(e.png).w, e.png.at(-1)])).toEqual([[16, 16, 16, 16], [48, 48, 48, 48]]);
    expect(() => readIco(new TextEncoder().encode('<!doctype html><html>'))).toThrow(/not an .ico/);
  });
});
