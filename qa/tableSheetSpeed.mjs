// The table sheet on a phone (owner 11.12: "כשאני נכנס לערוך שולחן בטלפון
// דרך המפה, הוא מקרטע… ואם אני מחליק למעלה ולמטה… הוא מחליק את המסך
// האחורי"). A hall of 150 tables and 600 guests on an emulated iPhone with the
// CPU slowed 4×: the page behind is locked while the sheet is open, and a tap
// on "+" in the sheet re-renders in under 160ms (median of 12). Measured
// 11.12: 266ms before (every table re-scanned every guest, and re-drew its
// chairs), 98ms after. A timing check, so it has a margin — it guards against
// the old shape coming back, not against noise.
//
//   npm run build && node qa/tableSheetSpeed.mjs
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');
const N = +process.argv[2] || 150;
const tables = Array.from({ length: N }, (_, i) => ({ id: 't' + i, name: 'שולחן ' + (i + 1), capacity: 10, shape: 'round' }));
const tablePositions = Object.fromEntries(tables.map((t, i) => [t.id, { x: 0.05 + (i % 15) * 0.063, y: 0.08 + Math.floor(i / 15) * 0.09, len: 0.045 }]));
const guests = Array.from({ length: N * 4 }, (_, i) => ({ id: 'g' + i, name: 'אורח ' + i, count: 2, side: 'bride', group: 'משפחה', rsvp: 'confirmed' }));
const seating = Object.fromEntries(guests.map((g, i) => [g.id, 't' + (i % N)]));
const ev = { id: 'e1', name: 'החתונה', type: 'חתונה', date: '2027-06-01', guests, tables, seating, constraints: [], floorPlan: { tablePositions, aspect: 1.5, elements: [] }, createdAt: 1, updatedAt: 1 };
const { base, stop } = await startPreview(5217);
let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  await p.goto(base + '/app');
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(p);
  await p.evaluate((e) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify({ events: [e], activeEventId: 'e1' })), ev);
  await assertSeedHeld(p);
  await p.goto(base + '/events/e1/tables', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.querySelectorAll('[aria-label*="לחצו לעריכה"]').length > 10, null, { timeout: 30000 });
  await p.keyboard.press('Escape').catch(() => {});
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await p.evaluate(() => document.querySelector('[aria-label^="שולחן 3,"]').click());
  await p.waitForSelector('dialog[open]');
  const times = await p.evaluate(async () => {
    const out = [];
    for (let k = 0; k < 13; k++) {
      const btn = document.querySelector('dialog[open] [aria-label="יותר מקומות"]');
      const t0 = performance.now();
      btn.click();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      out.push(Math.round(performance.now() - t0));
    }
    return out;
  });
  const sorted = times.slice(1).sort((a, b) => a - b);
  ok(sorted[6] < 160, `${N} tables: a tap on "+" in the sheet, median under 160ms at 4× CPU`, `median ${sorted[6]}ms · ${times.join(' ')}`);
  const lock = await p.evaluate(() => getComputedStyle(document.documentElement).overflow + ' / ' + getComputedStyle(document.body).overflow);
  ok(lock === 'hidden / hidden', 'the page behind the sheet is locked', lock);
  const y0 = await p.evaluate(() => scrollY);
  await p.mouse.wheel(0, 600);
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => scrollY) === y0, 'scrolling over the sheet does not move the page behind it');
  await p.evaluate(() => document.querySelector('dialog[open] [aria-label="סגירה"]').click());
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => getComputedStyle(document.documentElement).overflow) !== 'hidden', 'closed: the page scrolls again');
} finally { await b.close(); await stop(); }
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
