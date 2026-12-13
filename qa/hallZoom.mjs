// Zoom and pan in the whole-hall window (WORKPLAN 192 T-12; owner 12.12:
// "אפשר זום וגלילה"). A dense hall (150 tables) fitted to an iPhone draws
// each table smaller than a finger. Here, on an emulated iPhone 13 and on a
// 1440×900 desktop:
//   - fitted, the table at the window's centre is under a finger's 44×44 (the
//     reason for this item — measured, not assumed);
//   - a real two-finger pinch (CDP touch points) zooms the room; after it every
//     table wholly in view has a hit box (elementFromPoint, the contiguous run
//     through its centre, both ways) of at least 44×44;
//   - a one-finger drag that starts ON a table moves the room and opens nothing;
//   - a tap on a table then returns to editing that table;
//   - "+" / "−" / "התאמה למסך" are ≥44, work from the keyboard, and fit-to-screen
//     brings all 150 tables back inside the window;
//   - the page behind never scrolls sideways and stays locked;
//   - desktop: the wheel zooms, "+" / "−" work, a mouse drag pans and opens
//     nothing.
//
//   npx vite build --outDir <dist> && DIST=<dist> node qa/hallZoom.mjs
// Seed: SEED=<seed-big.json> (event "big"), default the audit seed.
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

const SCRATCH = '/tmp/claude-0/s/094327049041/scratchpad';
const DIST = process.env.DIST || null;
const SEED = JSON.parse(readFileSync(process.env.SEED || `${SCRATCH}/audit/seed-big.json`, 'utf8'));
const PORT = Number(process.env.PORT || 5711);
const N = SEED.events.find(e => e.id === 'big').tables.length;

let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const WHOLE = 'dialog[open][aria-label="האולם כולו"]';

async function open(p, base) {
  const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  await p.goto(base + '/app');
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(p);
  await p.evaluate((s) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify(s)), SEED);
  await assertSeedHeld(p);
  await p.goto(base + '/events/big/tables', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.querySelectorAll('[role="group"][aria-label="מפת האולם"] [aria-label*="לחצו לעריכה"]').length > 10, null, { timeout: 30000 });
  await p.keyboard.press('Escape').catch(() => {});
  return errs;
}
async function openWhole(p) {
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'לראות את כל האולם').click());
  await p.waitForSelector(WHOLE, { timeout: 5000 });
  await p.waitForTimeout(600);
}

// In the page: the window's viewport, the room, and every table's hit box —
// the contiguous run of points, through the button's centre, where
// elementFromPoint lands on that button (or inside it), across and down.
const measure = () => {
  const d = document.querySelector('dialog[open][aria-label="האולם כולו"]');
  if (!d) return null;
  const room = d.querySelector('[role="group"][aria-label="מפת האולם"]');
  const vp = room.closest('[data-scale]')?.parentElement || room.parentElement.parentElement;
  const v = vp.getBoundingClientRect(), r = room.getBoundingClientRect();
  const view = { left: Math.max(v.left, 0), top: Math.max(v.top, 0), right: Math.min(v.right, innerWidth), bottom: Math.min(v.bottom, innerHeight) };
  const inView = (x, y) => x >= view.left && x < view.right && y >= view.top && y < view.bottom;
  const on = (btn, x, y) => inView(x, y) && !!document.elementFromPoint(x, y)?.closest('button') && document.elementFromPoint(x, y).closest('button') === btn;
  const tables = [...d.querySelectorAll('[role="group"][aria-label="מפת האולם"] button[aria-label*="מתוך"]')].map(btn => {
    const b = btn.getBoundingClientRect();
    const cx = Math.round(b.left + b.width / 2), cy = Math.round(b.top + b.height / 2);
    const whole = b.left >= view.left && b.right <= view.right && b.top >= view.top && b.bottom <= view.bottom;
    let w = 0, h = 0;
    if (whole && on(btn, cx, cy)) {
      let a = cx, z = cx; while (on(btn, a - 1, cy)) a--; while (on(btn, z + 1, cy)) z++;
      let t = cy, u = cy; while (on(btn, cx, t - 1)) t--; while (on(btn, cx, u + 1)) u++;
      w = z - a + 1; h = u - t + 1;
    }
    return { name: btn.getAttribute('aria-label').split(',')[0], cx, cy, whole, w, h,
      inside: b.left >= v.left - 1 && b.right <= v.right + 1 && b.top >= v.top - 1 && b.bottom <= v.bottom + 1 };
  });
  const vc = { x: (view.left + view.right) / 2, y: (view.top + view.bottom) / 2 };
  const centre = tables.filter(t => t.whole).sort((a, b) => Math.hypot(a.cx - vc.x, a.cy - vc.y) - Math.hypot(b.cx - vc.x, b.cy - vc.y))[0];
  return { view: { ...view, w: v.width, h: v.height }, room: { left: r.left, top: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom },
    tables, centre, scale: Number(room.closest('[data-scale]')?.dataset.scale || 1),
    lock: getComputedStyle(document.documentElement).overflow, vpScroll: vp.scrollLeft + vp.scrollTop };
};
const sideScroll = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 1e5, behavior: 'instant' }); return x || window.scrollX; });
const tableOpen = (p) => p.evaluate(() => [...document.querySelectorAll('dialog[open]')].map(d => d.getAttribute('aria-label')).filter(l => l !== 'האולם כולו'));

const { base, stop } = await startPreview(PORT, process.cwd(), DIST ? ['--outDir', DIST] : []);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  // ── iPhone 13 ──
  console.log('iPhone 13, seed-big (' + N + ' tables)');
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errs = await open(p, base);
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: q.x, y: q.y, id })) });
  async function pinch(cx, cy, from, to) {
    await touch('touchStart', [{ x: cx - from, y: cy }, { x: cx + from, y: cy }]);
    for (let i = 1; i <= 12; i++) { const d = from + (to - from) * i / 12; await touch('touchMove', [{ x: cx - d, y: cy }, { x: cx + d, y: cy }]); await p.waitForTimeout(16); }
    await touch('touchEnd', []);
  }
  async function drag(x, y, dx, dy) {
    await touch('touchStart', [{ x, y }]);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: x + dx * i / 10, y: y + dy * i / 10 }]); await p.waitForTimeout(16); }
    await touch('touchEnd', []);
  }

  await openWhole(p);
  const m0 = await p.evaluate(measure);
  ok(m0.tables.length === N && m0.tables.every(t => t.inside), `opens fitted: all ${N} tables inside the window`, `${m0.tables.filter(t => t.inside).length}/${N}`);
  // 0×0: the centre of its drawing is under the next table's tap box.
  const small0 = m0.tables.filter(t => t.whole && (t.w < 44 || t.h < 44));
  ok(small0.length > 0, 'fitted, tables are under a finger (the reason for 192 T-12)',
    `${small0.length} of ${N} under 44×44 (0×0 = its centre taps another table), e.g. ${small0.slice(0, 3).map(t => `${t.name} ${t.w}×${t.h}`).join(', ')}`);

  // Fitted, a tap on a table's own drawing opens THAT table — the dense
  // hall's overlapping tap boxes sent it to the neighbour (found here).
  for (const name of ['שולחן 56', 'שולחן 100', 'שולחן 7']) {
    const at = await p.evaluate((n) => {
      const d = document.querySelector('dialog[open][aria-label="האולם כולו"]');
      const btn = [...d.querySelectorAll('[data-table-id] > button')].find(b => b.getAttribute('aria-label').startsWith(n + ','));
      const r = btn.parentElement.getBoundingClientRect();
      return { x: r.left, y: r.top, lands: document.elementFromPoint(r.left, r.top)?.closest('button')?.getAttribute('aria-label').split(',')[0] };
    }, name);
    await p.touchscreen.tap(at.x, at.y);
    await p.waitForTimeout(400);
    const got = await tableOpen(p);
    ok(!(await p.$(WHOLE)) && got.length === 1 && got[0] === name, `fitted, a tap on the drawing of "${name}" opens it`, `opened ${JSON.stringify(got)}; the box on top there: ${at.lands}`);
    await p.evaluate(() => document.querySelector('dialog[open] [aria-label="סגירה"]')?.click());
    await p.waitForTimeout(300);
    await openWhole(p);
  }

  // A two-finger pinch at the window's centre.
  const vc = { x: Math.round((m0.view.left + m0.view.right) / 2), y: Math.round((m0.view.top + m0.view.bottom) / 2) };
  await pinch(vc.x, vc.y, 25, 150);
  await p.waitForTimeout(300);
  const m1 = await p.evaluate(measure);
  const grew = m1.room.w / m0.room.w;
  ok(grew >= 3, 'a pinch zooms the room in the window', `room ${Math.round(m0.room.w)} → ${Math.round(m1.room.w)}px (×${grew.toFixed(2)})`);
  const full = m1.tables.filter(t => t.whole);
  const minW = Math.min(...full.map(t => t.w)), minH = Math.min(...full.map(t => t.h));
  ok(full.length > 0 && minW >= 44 && minH >= 44, 'zoomed: every table wholly in view has a hit box ≥ 44×44 (elementFromPoint)',
    `${full.length} tables, smallest ${minW}×${minH}`);
  ok(m1.lock === 'hidden' && (await sideScroll(p)) === 0 && m1.vpScroll === 0, 'the page behind is locked, no sideways scroll', `overflow ${m1.lock}`);
  ok(!!(await p.$(WHOLE)) && (await tableOpen(p)).length === 0, 'a pinch opens no table');

  // A one-finger drag that starts on a table: the room moves, nothing opens.
  const start = m1.centre;
  await drag(start.cx, start.cy, -90, -60);
  await p.waitForTimeout(300);
  const m2 = await p.evaluate(measure);
  const moved = Math.hypot(m2.room.left - m1.room.left, m2.room.top - m1.room.top);
  ok(moved >= 60, 'a one-finger drag pans the room', `moved ${Math.round(moved)}px`);
  ok(!!(await p.$(WHOLE)) && (await tableOpen(p)).length === 0, 'a drag that starts on a table does not open it', JSON.stringify(await tableOpen(p)));
  ok(m2.vpScroll === 0 && (await sideScroll(p)) === 0, 'panning does not scroll the page or the window');

  // A tap on a (now finger-size) table: back to editing it.
  const target = m2.centre;
  ok(target && target.w >= 44 && target.h >= 44, `the table to tap is finger-size`, target && `${target.name} ${target.w}×${target.h}`);
  await p.touchscreen.tap(target.cx, target.cy);
  await p.waitForTimeout(400);
  ok(!(await p.$(WHOLE)) && (await tableOpen(p)).includes(target.name), `a tap on "${target?.name}" returns to editing that table`, JSON.stringify(await tableOpen(p)));
  await p.evaluate(() => document.querySelector('dialog[open] [aria-label="סגירה"]')?.click());
  await p.waitForTimeout(300);

  // The buttons: finger-size, "+" zooms (from the keyboard too), fit restores.
  await openWhole(p);
  const btn = async (name) => p.$(`${WHOLE} button[aria-label="${name}"]`);
  const sizes = await p.evaluate(() => {
    const d = document.querySelector('dialog[open][aria-label="האולם כולו"]');
    return ['הגדלה', 'הקטנה', 'התאמה למסך'].map(n => {
      const e = [...d.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === n || x.textContent.trim() === n);
      if (!e) return { n, w: 0, h: 0 };
      const r = e.getBoundingClientRect();
      return { n, w: Math.round(r.width), h: Math.round(r.height), hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === e };
    });
  });
  ok(sizes.every(s => s.w >= 44 && s.h >= 44 && s.hit), '"+", "−" and "התאמה למסך" are there, ≥ 44×44', JSON.stringify(sizes));
  const plus = await btn('הגדלה');
  if (plus) { await plus.focus(); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await p.waitForTimeout(200); }
  const m3 = await p.evaluate(measure);
  ok(m3.room.w / m0.room.w >= 2, '"+" from the keyboard zooms in', `×${(m3.room.w / m0.room.w).toFixed(2)}`);
  const minus = await btn('הקטנה');
  if (minus) { await minus.tap(); await p.waitForTimeout(200); }
  const m4 = await p.evaluate(measure);
  ok(minus && m4.room.w < m3.room.w - 5, '"−" zooms out', `${Math.round(m3.room.w)} → ${Math.round(m4.room.w)}`);
  await drag(vc.x, vc.y, 80, 40);
  await p.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => x.textContent.trim() === 'התאמה למסך')?.click());
  await p.waitForTimeout(300);
  const m5 = await p.evaluate(measure);
  ok(Math.abs(m5.room.w - m0.room.w) < 1 && m5.tables.every(t => t.inside),
    '"התאמה למסך" brings the whole room back into the window', `${m5.tables.filter(t => t.inside).length}/${N}, room ${Math.round(m5.room.w)} (fitted ${Math.round(m0.room.w)})`);
  await p.screenshot({ path: `${SCRATCH}/hall-zoom-phone.png` }).catch(() => {});
  ok(errs.length === 0, 'no page errors (phone)', errs.join(' | '));
  await ctx.close();

  // ── Desktop 1440×900 ──
  console.log('desktop 1440×900');
  const dctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const q = await dctx.newPage();
  const derrs = await open(q, base);
  await openWhole(q);
  const d0 = await q.evaluate(measure);
  const dc = { x: (d0.view.left + d0.view.right) / 2, y: (d0.view.top + d0.view.bottom) / 2 };
  await q.mouse.move(dc.x, dc.y);
  await q.mouse.wheel(0, -400);
  await q.waitForTimeout(300);
  const d1 = await q.evaluate(measure);
  ok(d1.room.w / d0.room.w >= 1.5, 'the wheel zooms the room', `×${(d1.room.w / d0.room.w).toFixed(2)}`);
  ok((await sideScroll(q)) === 0 && (await q.evaluate(() => window.scrollY)) === 0, 'the wheel does not scroll the page');
  const dplus = await q.$(`${WHOLE} button[aria-label="הגדלה"]`);
  if (dplus) { await dplus.click(); await q.waitForTimeout(200); }
  const d2 = await q.evaluate(measure);
  ok(d2.room.w > d1.room.w + 5, '"+" zooms in', `${Math.round(d1.room.w)} → ${Math.round(d2.room.w)}`);
  const dminus = await q.$(`${WHOLE} button[aria-label="הקטנה"]`);
  if (dminus) { await dminus.click(); await q.waitForTimeout(200); }
  const d3 = await q.evaluate(measure);
  ok(d3.room.w < d2.room.w - 5, '"−" zooms out', `${Math.round(d2.room.w)} → ${Math.round(d3.room.w)}`);
  // The keyboard: Shift+Tab from "+" lands on the last table, off the window
  // while zoomed — the room moves to show it.
  if (dplus) {
    await dplus.focus(); await q.keyboard.press('Enter'); await q.waitForTimeout(150);
    await q.keyboard.press('Shift+Tab'); await q.waitForTimeout(200);
    const f = await q.evaluate(() => {
      const a = document.activeElement, d = document.querySelector('dialog[open][aria-label="האולם כולו"]');
      const vp = d.querySelector('[data-scale]').parentElement.getBoundingClientRect(), r = a.getBoundingClientRect();
      return { r: [r.left, r.top, r.right, r.bottom].map(Math.round), vp: [vp.left, vp.top, vp.right, vp.bottom].map(Math.round), label: (a.getAttribute('aria-label') || a.textContent).split(',')[0], inView: r.left >= vp.left - 1 && r.right <= vp.right + 1 && r.top >= vp.top - 1 && r.bottom <= vp.bottom + 1,
        scrolled: d.querySelector('[data-scale]').parentElement.scrollLeft + d.querySelector('[data-scale]').parentElement.scrollTop };
    });
    ok(f.label.startsWith('שולחן') || f.label.startsWith('רזרבה') ? f.inView && f.scrolled === 0 : false, 'a table reached by the keyboard while zoomed is moved into view', JSON.stringify(f));
    await dminus.focus(); await q.keyboard.press('Enter'); await q.waitForTimeout(150);
  }
  // A mouse drag that starts on a table pans and opens nothing.
  const s0 = d3.centre;
  await q.mouse.move(s0.cx, s0.cy); await q.mouse.down();
  for (let i = 1; i <= 10; i++) await q.mouse.move(s0.cx - 15 * i, s0.cy - 8 * i);
  await q.mouse.up();
  await q.waitForTimeout(300);
  const d4 = await q.evaluate(measure);
  ok(Math.hypot(d4.room.left - d3.room.left, d4.room.top - d3.room.top) >= 60 && !!(await q.$(WHOLE)) && (await tableOpen(q)).length === 0,
    'a mouse drag from a table pans the room and opens nothing', `moved ${Math.round(Math.hypot(d4.room.left - d3.room.left, d4.room.top - d3.room.top))}px, open: ${JSON.stringify(await tableOpen(q))}`);
  const t = d4.centre;
  await q.mouse.click(t.cx, t.cy);
  await q.waitForTimeout(300);
  ok(!(await q.$(WHOLE)) && (await tableOpen(q)).includes(t.name), `a click on "${t.name}" returns to editing it`);
  ok(derrs.length === 0, 'no page errors (desktop)', derrs.join(' | '));
} finally { await b.close(); await stop(); }
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
