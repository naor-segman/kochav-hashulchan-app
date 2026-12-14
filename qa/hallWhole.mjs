// The whole hall in one window (WORKPLAN 189; owner 11.12: "אם הם לוחצים על
// איזור לבן ריק על המפה, זה יקפיץ להם את המפה כ'יחידה אחת'… ואז ללחוץ איקס כדי
// לחזור לעריכה"). On an emulated iPhone, a hall wider than the screen: a tap
// on an empty spot of the room opens a window holding the WHOLE room (no
// sideways scroll, inside the screen), the page behind is locked, a tap on a
// table there returns to editing it, ✕ closes. A tap on a table on the map
// still opens the table, not the window.
//
//   npm run build && node qa/hallWhole.mjs
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
import { assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const N = 48;
const tables = Array.from({ length: N }, (_, i) => ({ id: 't' + i, name: 'שולחן ' + (i + 1), capacity: 10, shape: 'round' }));
const tablePositions = Object.fromEntries(tables.map((t, i) => [t.id, { x: 0.08 + (i % 8) * 0.12, y: 0.12 + Math.floor(i / 8) * 0.13, len: 0.06 }]));
const ev = { id: 'e1', name: 'החתונה', type: 'חתונה', date: '2027-06-01', guests: [], tables, seating: {}, constraints: [],
  floorPlan: { tablePositions, aspect: 1.6, elements: [{ id: 'd', kind: 'dancefloor', label: 'רחבת ריקודים', x: 0.5, y: 0.93, len: 0.3, wid: 0.08 }] }, createdAt: 1, updatedAt: 1 };

const { base, stop } = await startPreview(5219);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  await p.goto(base + '/app');
  // Seed after the app has mounted — its own empty store is written on mount
  // and can land after the seed since App.jsx left the entry (192 P-11; see
  // qa/announceNames.mjs).
  await p.waitForFunction(() => !document.querySelector('[data-boot]'));
  await p.waitForTimeout(300);
  await p.evaluate((e) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify({ events: [e], activeEventId: 'e1' })), ev);
  await assertSeedHeld(p);
  await p.goto(base + '/events/e1/tables', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.querySelectorAll('[aria-label*="לחצו לעריכה"]').length > 10, null, { timeout: 30000 });
  await p.keyboard.press('Escape').catch(() => {});
  const room = p.locator('[role="group"][aria-label="מפת האולם"]').first();
  await room.scrollIntoViewIfNeeded();
  const rb = await room.boundingBox();
  ok(rb.width > 390, 'on the phone the hall is wider than the screen (it scrolls sideways)', `${Math.round(rb.width)}px`);

  // A table on the map: opens the table, not the window.
  await p.locator('[role="group"][aria-label="מפת האולם"] button[aria-label^="שולחן 1,"]').first().tap();
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => !!document.querySelector('dialog[open][aria-label="שולחן 1"]') && !document.querySelector('dialog[open][aria-label="האולם כולו"]')),
    'a table tapped on the map opens that table');
  await p.evaluate(() => document.querySelector('dialog[open] [aria-label="סגירה"]').click());
  await p.waitForTimeout(300);

  // An empty spot: between the rows, away from any table.
  const spot = await room.evaluate(el => {
    const r = el.getBoundingClientRect();
    const hits = (x, y) => { const t = document.elementFromPoint(x, y); return t === el; };
    for (let y = r.top + 6; y < Math.min(r.bottom, innerHeight) - 6; y += 6)
      for (let x = r.left + 6; x < Math.min(r.right, innerWidth) - 6; x += 6) if (hits(x, y)) return { x, y };
    return null;
  });
  ok(!!spot, 'found an empty spot of the floor on screen', JSON.stringify(spot));
  await p.touchscreen.tap(spot.x, spot.y);
  await p.waitForSelector('dialog[open][aria-label="האולם כולו"]', { timeout: 5000 }).catch(() => {});
  // The window draws the room at scale 1 and fits it when its ResizeObserver
  // fires (HallMap.jsx HallWhole, 192 T-12 zoom). Read straight after the
  // dialog opened, the check twice caught that first frame (the room
  // -381…374, 755px wide) in a full sweep and passed alone. So: up to 3 s for
  // the room to come inside the window, then measure — a room that never
  // fits still fails below.
  await p.waitForFunction(() => {
    const room = document.querySelector('dialog[open][aria-label="האולם כולו"] [role="group"][aria-label="מפת האולם"]');
    if (!room) return false;
    const r = room.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth;
  }, null, { timeout: 3000 }).catch(() => {});
  const w = await p.evaluate(() => {
    const d = document.querySelector('dialog[open][aria-label="האולם כולו"]');
    if (!d) return null;
    const room = d.querySelector('[role="group"][aria-label="מפת האולם"]');
    const r = room.getBoundingClientRect();
    const frame = room.parentElement;
    return { tables: d.querySelectorAll('button[aria-label*="מתוך"]').length, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      vw: innerWidth, vh: innerHeight, sideScroll: frame.scrollWidth > frame.clientWidth + 1,
      lock: getComputedStyle(document.documentElement).overflow };
  });
  ok(!!w, 'an empty spot opens "האולם כולו"');
  ok(w && w.tables === N, `the window holds all ${N} tables`, String(w?.tables));
  ok(w && w.left >= 0 && w.right <= w.vw && w.top >= 0 && w.bottom <= w.vh && !w.sideScroll,
    'the whole room is inside the screen — no sideways scroll', JSON.stringify(w));
  ok(w && w.lock === 'hidden', 'the page behind is locked');
  await p.screenshot({ path: '/tmp/claude-0/s/094327049041/scratchpad/hall-whole.png' }).catch(() => {});

  await p.locator('dialog[open][aria-label="האולם כולו"] button[aria-label^="שולחן 12,"]').tap();
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => !document.querySelector('dialog[open][aria-label="האולם כולו"]') && !!document.querySelector('dialog[open][aria-label="שולחן 12"]')),
    'a table tapped in the window: back to editing that table');
  await p.evaluate(() => document.querySelector('dialog[open] [aria-label="סגירה"]').click());
  await p.waitForTimeout(300);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'לראות את כל האולם').click());
  await p.waitForSelector('dialog[open][aria-label="האולם כולו"]');
  await p.locator('dialog[open] [aria-label="סגירה וחזרה לעריכה"]').tap();
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => !document.querySelector('dialog[open]')), '✕ closes it, back to the map');
  ok(errs.length === 0, 'no page errors', errs.join(' | '));
} finally { await b.close(); await stop(); }
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
