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
const btn = (p, re) => p.evaluate(src => { const x = [...document.querySelectorAll('button')].find(b => new RegExp(src).test(b.textContent) && b.offsetParent); if (x) x.click(); return !!x; }, re.source);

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

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const layout = (p) => p.evaluate(() => {
  const r = (el) => { if (!el) return null; const q = el.getBoundingClientRect(); return { top: Math.round(q.top + scrollY), bottom: Math.round(q.bottom + scrollY), left: Math.round(q.left), right: Math.round(q.right), h: Math.round(q.height) }; };
  const cls = (frag) => [...document.querySelectorAll('[class]')].find(x => typeof x.className === 'string' && x.className.split(' ').some(c => c.includes(frag)));
  return {
    run: r(document.querySelector('[data-tour="seating.run"]')),
    viol: r(cls('violCard')),
    waiting: r(document.querySelector('[data-tour="seating.waiting"]')),
    tables: r(document.querySelector('[data-tour="seating.tables"]')),
    assistantOpen: document.querySelector('button[aria-expanded][class*="toggle"]')?.getAttribute('aria-expanded'),
    waOpen: cls('waNotifyToggle')?.getAttribute('aria-expanded'),
    vh: innerHeight, doc: document.documentElement.scrollHeight,
  };
});

if (want('layout')) {
  console.log('\nסדר המסך בטלפון: הממתינים והשולחנות מיד אחרי כפתור ההושבה (SEAT-01, M-04)');
  const p = await open(PHONE, rich());
  const L = await layout(p);
  console.log('    ' + JSON.stringify(L));
  check(L.waiting && L.waiting.top < 2 * L.vh, 'waiting list starts within 2 screens', `top ${L.waiting?.top}, ${(L.waiting?.top / L.vh).toFixed(1)} screens`);
  check(L.tables && L.tables.top < 3 * L.vh, 'tables start within 3 screens', `top ${L.tables?.top}, ${(L.tables?.top / L.vh).toFixed(1)} screens`);
  check(L.assistantOpen === 'false', 'the assistant starts closed', L.assistantOpen);
  check(L.waOpen === 'false', 'the WhatsApp list starts closed', L.waOpen);
  // Order on the page: run → (violations) → waiting → tables → assistant → WhatsApp.
  const order = await p.evaluate(() => {
    const y = (el) => el ? el.getBoundingClientRect().top + scrollY : null;
    const cls = (frag) => [...document.querySelectorAll('[class]')].find(x => typeof x.className === 'string' && x.className.split(' ').some(c => c.includes(frag)));
    return { waiting: y(document.querySelector('[data-tour="seating.waiting"]')), tables: y(document.querySelector('[data-tour="seating.tables"]')), assistant: y(cls('_panel_')), wa: y(cls('waNotifyCard')) };
  });
  check(order.waiting < order.tables && order.tables < order.assistant && order.assistant < order.wa, 'order: waiting → tables → assistant → WhatsApp', JSON.stringify(order));
  // The WhatsApp list, opened: tables in number order (SEAT-09).
  await btn(p, /שלחו מספר שולחן בווטסאפ/);
  await sleep(300);
  const waTables = await p.evaluate(() => [...document.querySelectorAll('[class*="waNotifyTable"]')].map(e => Number((e.textContent.match(/\d+/) || [])[0])));
  const sortedOk = waTables.length > 20 && waTables.every((n, i) => i === 0 || n >= waTables[i - 1]);
  check(sortedOk, 'WhatsApp list in table-number order', waTables.slice(0, 30).join(','));
  await p.context().close();

  console.log('\nמחשב 1440: הממתינים לצד השולחנות, דביקים (SEAT-05, M-21, AV-02)');
  const d = await open(DESK, rich());
  const D = await layout(d);
  console.log('    ' + JSON.stringify(D));
  check(D.tables.top < 1.6 * D.vh, 'tables start within 1.6 screens at 1440', `top ${D.tables.top}`);
  const beside = D.waiting && D.waiting.top < D.tables.bottom && (D.waiting.left >= D.tables.right - 2 || D.waiting.right <= D.tables.left + 2);
  check(beside, 'waiting list is beside the tables, not above them', `waiting x ${D.waiting?.left}-${D.waiting?.right}, tables x ${D.tables.left}-${D.tables.right}`);
  // Deep into the tables, but not past the board's end (where a sticky box
  // rightly leaves with its container).
  await d.evaluate(() => { const q = document.querySelector('[data-tour="seating.tables"]').getBoundingClientRect(); window.scrollTo({ top: q.bottom + scrollY - innerHeight - 40, behavior: 'instant' }); });
  await sleep(300);
  const stuck = await d.evaluate(() => { const q = document.querySelector('[data-tour="seating.waiting"]').getBoundingClientRect(); return { top: Math.round(q.top), bottom: Math.round(q.bottom), y: Math.round(scrollY) }; });
  check(stuck.top >= 0 && stuck.top < 200 && stuck.bottom <= 900, 'waiting list stays in view while the tables scroll', JSON.stringify(stuck));
  const cards = await d.evaluate(() => { const vh = innerHeight; return [...document.querySelectorAll('[data-tour="seating.tables"] > *')].filter(c => { const q = c.getBoundingClientRect(); return q.bottom > 0 && q.top < vh; }).length; });
  check(cards >= 8, 'table cards on screen together with the waiting list', String(cards));
  await d.context().close();
}

/* A real finger: CDP touch events, so the browser's own scroll chaining
   decides — not a synthetic wheel. */
async function swipe(p, cdp, x, y0, y1) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / 12 }] }); await sleep(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
}

if (want('traps')) {
  console.log('\nאין מלכודות גלילה: החלקה על רשימה מזיזה את הדף (SEAT-02, M-05)');
  const p = await open(PHONE, rich());
  const cdp = await p.context().newCDPSession(p);
  const inner = await p.evaluate(() => [...document.querySelectorAll('[class*="unassignedList"], [class*="waNotifyList"]')].map(e => { const c = getComputedStyle(e); return [c.overflowY, c.overscrollBehaviorY]; }));
  console.log('    lists overflow/overscroll: ' + JSON.stringify(inner));
  for (const [name, sel, open] of [['waiting list', '[class*="unassignedList"]', null], ['WhatsApp list', '[class*="waNotifyList"]', /שלחו מספר שולחן בווטסאפ/]]) {
    if (open) { await btn(p, open); await sleep(300); }
    await p.evaluate((sel) => { const e = document.querySelector(sel); window.scrollTo({ top: scrollY + e.getBoundingClientRect().top - 120, behavior: 'instant' }); }, sel);
    await sleep(300);
    const y0 = await p.evaluate(() => Math.round(scrollY));
    // The finger starts INSIDE the list — that is where the trap was — and on
    // the name side of a row (right, in Hebrew): a finger on a select opens it.
    const at = await p.evaluate((sel) => { const q = document.querySelector(sel).getBoundingClientRect(); return { x: Math.round(q.right - 50), y: Math.round(Math.min(q.top + 260, q.bottom - 20, innerHeight - 40)) }; }, sel);
    await swipe(p, cdp, at.x, at.y, at.y - 250);
    const y1 = await p.evaluate(() => Math.round(scrollY));
    check(y1 - y0 > 150, `a swipe starting on the ${name} scrolls the page`, `scrollY ${y0} → ${y1}, finger at ${JSON.stringify(at)}`);
  }
  await p.context().close();
}

if (want('rows')) {
  console.log('\nשורת ממתין קומפקטית (SEAT-03)');
  for (const [kind, opts] of [['iPhone 13', PHONE], ['360px', { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }]]) {
    const p = await open(opts, rich());
    const rows = await p.evaluate(() => [...document.querySelectorAll('[data-tour="seating.waiting"] [class*="waitRow"]')].slice(0, 6).map(r => {
      const q = r.getBoundingClientRect(), s = r.querySelector('select').getBoundingClientRect(), n = r.querySelector('[class*="gName"]').getBoundingClientRect();
      return { h: Math.round(q.height), selSameLine: Math.abs((s.top + s.bottom) / 2 - (q.top + q.bottom) / 2) < 8, nameW: Math.round(n.width) };
    }));
    const vis = await p.evaluate(() => {
      const card = document.querySelector('[data-tour="seating.waiting"]');
      window.scrollTo({ top: card.getBoundingClientRect().top + scrollY - 70, behavior: 'instant' });
      return [...card.querySelectorAll('[class*="waitRow"]')].filter(r => { const q = r.getBoundingClientRect(); return q.top >= 0 && q.bottom <= innerHeight; }).length;
    });
    console.log(`    ${kind}: ${JSON.stringify(rows.slice(0, 3))}, rows fully on one screen: ${vis}`);
    check(rows.length && rows.every(r => r.h <= 72 && r.selSameLine && r.nameW >= 60), `${kind}: every row ≤ 72px, picker on the name's line, name ≥ 60px wide`, rows.map(r => r.h).join(','));
    check(vis >= 6, `${kind}: at least 6 waiting guests on one screen`, String(vis));
    await p.context().close();
  }
}

await b.close();
console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail);
