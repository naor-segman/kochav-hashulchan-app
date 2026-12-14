// The hall map on the tables screen (not the whole-hall window): does a tap on
// the centre of a table's drawing open THAT table? (WORKPLAN 192 T-12 follow-up.)
// In the whole-hall window a dense hall's 44px tap boxes overlapped and a tap
// opened the neighbour (fixed in cddf994); this measures the main map the same
// way, on an emulated iPhone 13 and on 1440×900, with seed-big and seed-rich.
//
// For EVERY table: its drawing's centre is scrolled to the middle of the screen
// and elementFromPoint says which table button is on top there. Then a sample
// of real taps (touch on the phone, a click on desktop) reads which table's
// window opened — the mismatches first.
//
//   npx vite build --outDir <dist> && DIST=<dist> node qa/hallMapTap.mjs
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

const SCRATCH = '/tmp/claude-0/s/094327049041/scratchpad';
const DIST = process.env.DIST || null;
const PORT = Number(process.env.PORT || 5714);
const SEEDS = [
  { name: 'seed-big', file: process.env.SEED_BIG || `${SCRATCH}/audit/seed-big.json`, id: 'big' },
  { name: 'seed-rich', file: process.env.SEED_RICH || `${SCRATCH}/audit/seed-rich.json`, id: 'e1' },
];
const VIEWS = [
  { name: 'iPhone 13', ctx: { ...devices['iPhone 13'] }, touch: true },
  { name: '1440×900', ctx: { viewport: { width: 1440, height: 900 } }, touch: false },
];
const SAMPLE = 6;

let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const MAP = '[role="group"][aria-label="מפת האולם"]';

// In the page: table i's drawing centre, brought to the middle of the screen,
// and the table button on top of it.
const probe = (i) => {
  const map = [...document.querySelectorAll('[role="group"][aria-label="מפת האולם"]')].find(m => !m.closest('dialog'));
  const btn = map.querySelectorAll('[data-table-id] > button')[i];
  const svg = btn.querySelector('svg');
  svg.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = svg.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  const hit = top?.closest('[data-table-id] > button');
  const name = (b) => b?.getAttribute('aria-label').split(',')[0];
  return { name: name(btn), x, y, w: Math.round(r.width), h: Math.round(r.height),
    got: hit ? name(hit) : null, other: hit ? null : (top?.getAttribute('aria-label') || top?.tagName || 'nothing') };
};

const { base, stop } = await startPreview(PORT, process.cwd(), DIST ? ['--outDir', DIST] : []);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  for (const seed of SEEDS) {
    const data = JSON.parse(readFileSync(seed.file, 'utf8'));
    for (const view of VIEWS) {
      console.log(`${seed.name} · ${view.name}`);
      const ctx = await b.newContext(view.ctx);
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
      await p.goto(base + '/app');
      // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
      await waitForMount(p);
      await p.evaluate((s) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify(s)), data);
      await assertSeedHeld(p);
      await p.goto(base + `/events/${seed.id}/tables`, { waitUntil: 'domcontentloaded' });
      await p.waitForFunction((sel) => document.querySelectorAll(sel + ' [data-table-id] > button').length > 5, MAP, { timeout: 60000 });
      await p.keyboard.press('Escape').catch(() => {});
      await p.waitForTimeout(300);
      const n = await p.locator(`${MAP} [data-table-id] > button`).count();
      const rows = [];
      for (let i = 0; i < n; i++) rows.push(await p.evaluate(probe, i));
      // How close it came: the least distance from a drawing's centre to any
      // OTHER table's tap box (0 = inside it). Rects relative to each other
      // do not change with scrolling.
      const margin = await p.evaluate((sel) => {
        const map = [...document.querySelectorAll(sel)].find(m => !m.closest('dialog'));
        const btns = [...map.querySelectorAll('[data-table-id] > button')];
        const boxes = btns.map(b => b.getBoundingClientRect());
        let least = Infinity;
        btns.forEach((b, i) => {
          const r = b.querySelector('svg').getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          boxes.forEach((o, j) => {
            if (i === j) return;
            const dx = Math.max(o.left - cx, 0, cx - o.right), dy = Math.max(o.top - cy, 0, cy - o.bottom);
            least = Math.min(least, Math.hypot(dx, dy));
          });
        });
        return Math.round(least * 10) / 10;
      }, MAP);
      const wrong = rows.filter(r => r.got && r.got !== r.name);
      const covered = rows.filter(r => !r.got);
      const minW = Math.min(...rows.map(r => r.w)), minH = Math.min(...rows.map(r => r.h));
      console.log(`    ${n} tables; smallest drawing ${minW} wide, ${minH} tall; centre on a neighbour: ${wrong.length}; on something else: ${covered.length}; closest a drawing's centre comes to another table's tap box: ${margin}px`);
      if (wrong.length) console.log('    e.g. ' + wrong.slice(0, 6).map(r => `${r.name}→${r.got}`).join(', '));
      if (covered.length) console.log('    covered: ' + covered.slice(0, 4).map(r => `${r.name}→${r.other}`).join(', '));
      ok(wrong.length === 0, 'the centre of every table\'s drawing is that table\'s own tap', `${wrong.length} of ${n} land on a neighbour`);

      // Real taps: the mismatches first, then some that matched.
      const sample = [...wrong.slice(0, SAMPLE), ...rows.filter(r => r.got === r.name).slice(0, Math.max(2, SAMPLE - wrong.length))];
      let bad = 0;
      const seen = [];
      for (const r of sample) {
        const i = rows.indexOf(r);
        const at = await p.evaluate(probe, i);
        if (view.touch) await p.touchscreen.tap(at.x, at.y); else await p.mouse.click(at.x, at.y);
        await p.waitForTimeout(300);
        const opened = await p.evaluate(() => [...document.querySelectorAll('dialog[open]')].map(d => d.getAttribute('aria-label')));
        if (!(opened.length === 1 && opened[0] === r.name)) bad++;
        seen.push(`${r.name}→${opened.join('|') || 'nothing'}`);
        await p.evaluate(() => document.querySelector('dialog[open] [aria-label="סגירה"]')?.click());
        await p.waitForTimeout(250);
        if (await p.$('dialog[open]')) { await p.keyboard.press('Escape'); await p.waitForTimeout(200); }
      }
      ok(bad === 0, `real ${view.touch ? 'taps' : 'clicks'} on ${sample.length} tables' drawings open those tables`, seen.join(', '));
      ok(errs.length === 0, 'no page errors', errs.join(' | '));
      await ctx.close();
    }
  }
} finally { await b.close(); await stop(); }
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
