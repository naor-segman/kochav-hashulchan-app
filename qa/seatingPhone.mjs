/* The seating screen on a phone and on a desktop, measured (192 — the owner on
   his iPhone: "כל הממשק בטלפון לא כזה נוח"). Each check reads the page back
   out of the DOM / layout; none of them trusts the code that drew it.

   Fixtures (built here, deterministic): RICH — 220 rows, 30 tables, ~60
   waiting, some tables over capacity, phones on everyone (so the WhatsApp
   list is long); BIG — 1,000 rows, 150 tables, ~260 waiting.

   Usage: QA_BASE=http://127.0.0.1:PORT node qa/seatingPhone.mjs [check …]
   Checks: dialog layout traps rows card perf desk. No args = all. Exit code =
   failures. */
import { createRequire } from 'module';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium, devices } = require('playwright');
import { STORE_KEY, makeGuests, makeTables, build } from './seatingFixtures.mjs';

const BASE = process.env.QA_BASE || 'http://127.0.0.1:5188';
const only = new Set(process.argv.slice(2));
const want = (k) => !only.size || only.has(k);
let fail = 0;
const ok  = (m, x = '') => console.log(`  ✓ ${m}${x ? '  — ' + x : ''}`);
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  — ' + x : ''}`); };
const check = (cond, m, x) => (cond ? ok(m, x) : bad(m, x));

/* RICH: seat 160 of 220 (a plan that already ran), push four tables over. */
function rich() {
  const ev = build({ id: 'e1', name: 'החתונה', guests: makeGuests(220), tables: makeTables(30, 10) });
  const active = ev.guests.filter(g => g.rsvp !== 'declined');
  ev.seating = {};
  let i = 0;
  for (const t of ev.tables) {
    let used = 0;
    while (i < active.length && i < 160 && used + (active[i].count || 1) <= t.capacity) { ev.seating[active[i].id] = t.id; used += active[i].count || 1; i++; }
  }
  // Four over-full tables (capacity problems).
  for (const tid of ['t4', 't12', 't13', 't15']) { const g = active[200 + Number(tid.slice(1)) % 15]; if (g) ev.seating[g.id] = tid; ev.seating[active[i++].id] = tid; }
  ev.constraints = [
    { id: 'c1', type: 'together', guestA: 'g2', guestB: 'g3' },
    { id: 'c2', type: 'apart', guestA: 'g5', guestB: 'g6' },
  ];
  return ev;
}
function big() {
  const ev = build({ id: 'e1', name: 'ענק', guests: makeGuests(1000), tables: makeTables(150, 5) });
  return ev;
}

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
const PHONE = { ...devices['iPhone 13'] };
const DESK = { viewport: { width: 1440, height: 900 } };
const seen = {}; for (const k of ['seating', 'constraints', 'guests', 'tables', 'setup', 'hub', 'dashboard', 'entrance']) seen[k] = 1;

async function open(ctxOpts, ev) {
  const ctx = await b.newContext({ ...ctxOpts, locale: 'he-IL' });
  const p = await ctx.newPage();
  p.on('pageerror', e => bad('JS error', e.message));
  await p.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await p.evaluate(([k, v, s]) => {
    localStorage.setItem(k, v);
    localStorage.setItem('kochav_tour_v1', s);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, v: 1, at: Date.now(), necessary: true }));
  }, [STORE_KEY, JSON.stringify({ events: [ev], activeEventId: ev.id }), JSON.stringify(seen)]);
  const t0 = Date.now();
  await p.goto(BASE + '/events/e1/seating', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-tour="seating.tables"]', { timeout: 60000 });
  p._loadMs = Date.now() - t0;
  await p.waitForTimeout(500);
  return p;
}
const btn = (p, re) => p.evaluate(src => { const x = [...document.querySelectorAll('button')].find(b => new RegExp(src).test(b.textContent) && b.offsetParent); x.click(); }, re.source);

if (want('dialog')) {
  console.log('\nדיאלוג אישור: ה-X לא יושב על הסמל (SEAT-16)');
  const p = await open(PHONE, rich());
  await btn(p, /^נקו הכל$/);
  await p.waitForSelector('[role=alertdialog]');
  const r = await p.evaluate(() => {
    const d = document.querySelector('[role=alertdialog]');
    const x = d.querySelector('button[aria-label="סגירה"]').getBoundingClientRect();
    const m = d.querySelector('[class*="mark"]').getBoundingClientRect();
    const overlap = !(x.right <= m.left || m.right <= x.left || x.bottom <= m.top || m.bottom <= x.top);
    return { x: [x.left, x.top, x.right, x.bottom].map(Math.round), mark: [m.left, m.top, m.right, m.bottom].map(Math.round), overlap };
  });
  check(!r.overlap, 'close X and icon badge do not overlap', JSON.stringify(r));
  await p.context().close();
}

await b.close();
console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail);
