// The icons carry the two words and no table (owner, 12.12: "האייקון צריך
// לכלול את שתי המילים תסדר את זה"). The PNGs are rendered from these exact
// strings by qa/brandAssets.mjs; their pixels are checked by
// qa/brandIconsPixels.mjs (chair colours, safe zone, sizes).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as geometry from '../../src/components/brand/logoGeometry.js';
import { brandColours, iconSpecs, FAVICON_WEIGHT, SAFE_ZONE } from './brandIcons.mjs';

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
