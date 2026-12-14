/* The seating screen on a phone and on a desktop, measured (192 — the owner on
   his iPhone: "כל הממשק בטלפון לא כזה נוח"). Each check reads the page back
   out of the DOM / layout; none of them trusts the code that drew it.

   Fixtures (built here, deterministic): RICH — 220 rows, 30 tables, ~60
   waiting, some tables over capacity, phones on everyone (so the WhatsApp
   list is long); BIG — 1,000 rows, 150 tables, ~260 waiting.

   Usage: QA_BASE=http://127.0.0.1:PORT node qa/seatingPhone.mjs [check …]
   Checks: dialog layout traps rows seatkeep card perf. No args = all. Exit code =
   failures. */
import { createRequire } from 'module';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium, devices } = require('playwright');
import { STORE_KEY, makeGuests, makeTables, build } from './seatingFixtures.mjs';

import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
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
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(p);
  await p.evaluate(([k, v, s]) => {
    localStorage.setItem(k, v);
    localStorage.setItem('kochav_tour_v1', s);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, v: 1, at: Date.now(), necessary: true }));
  }, [STORE_KEY, JSON.stringify({ events: [ev], activeEventId: ev.id }), JSON.stringify(seen)]);
  const t0 = Date.now();
  await assertSeedHeld(p, [STORE_KEY]);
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
  // The finding's own bar: within a screen or two of the run card — measured
  // from the card's TOP, not the page's (verifier, 192: 2.3 on its event).
  check(L.tables && L.run && L.tables.top - L.run.top < 2 * L.vh, 'tables start within 2 screens below the run card', `${((L.tables?.top - L.run?.top) / L.vh).toFixed(2)} screens`);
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

  // A 1024 laptop too (verifier, 192 M-21): the two columns started at 1100,
  // and at 1024 the list sat above the tables, 2.6 screens down.
  console.log('\nמחשב 1024: גם שם הממתינים לצד השולחנות (M-21)');
  const s = await open({ viewport: { width: 1024, height: 768 } }, rich());
  const S = await layout(s);
  const besideS = S.waiting && S.waiting.top < S.tables.bottom && (S.waiting.left >= S.tables.right - 2 || S.waiting.right <= S.tables.left + 2);
  check(besideS, '1024: waiting list beside the tables', `waiting x ${S.waiting?.left}-${S.waiting?.right} y ${S.waiting?.top}, tables x ${S.tables.left}-${S.tables.right} y ${S.tables.top}`);
  check(S.tables.top < 1.6 * S.vh, '1024: tables start within 1.6 screens', `top ${S.tables.top}`);
  const twoUp = await s.evaluate(() => { const c = [...document.querySelectorAll('[data-tour="seating.tables"] > *')].slice(0, 2).map(e => e.getBoundingClientRect().top); return c.length === 2 && Math.abs(c[0] - c[1]) < 2; });
  check(twoUp, '1024: two table cards a row beside the list', String(twoUp));
  await s.context().close();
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

  // A touch tablet on its side is wide enough for the two columns — and the
  // sticky column's inner scroller was a trap there: two swipes moved only
  // the list (verifier, 192, iPad Pro 11 landscape).
  console.log('\nטאבלט לרוחב (מגע): החלקה על הרשימה מזיזה את הדף');
  const t = await open({ ...devices['iPad Pro 11 landscape'] }, rich());
  const tc = await t.context().newCDPSession(t);
  const listCss = await t.evaluate(() => { const e = document.querySelector('[data-tour="seating.waiting"] [class*="unassignedList"]'); return [getComputedStyle(e).overflowY, e.scrollHeight, e.clientHeight]; });
  await t.evaluate(() => { const e = document.querySelector('[data-tour="seating.waiting"]'); window.scrollTo({ top: scrollY + e.getBoundingClientRect().top - 60, behavior: 'instant' }); });
  await sleep(300);
  const ty0 = await t.evaluate(() => Math.round(scrollY));
  const tat = await t.evaluate(() => { const q = document.querySelector('[data-tour="seating.waiting"] [class*="unassignedList"]').getBoundingClientRect(); return { x: Math.round(q.right - 60), y: Math.round(Math.min(q.top + 300, innerHeight - 60)) }; });
  await swipe(t, tc, tat.x, tat.y, tat.y - 250);
  const ty1 = await t.evaluate(() => Math.round(scrollY));
  check(ty1 - ty0 > 150, 'tablet: the first swipe on the waiting list scrolls the page', `scrollY ${ty0} → ${ty1}, list ${JSON.stringify(listCss)}`);
  await t.context().close();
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

if (want('seatkeep')) {
  console.log('\nשיבוץ מהרשימה: הרשימה לא זזה מתחת לאגודל, ונאמר מה קרה (SEAT-11)');
  // Five waiting, so seating one really shrinks the list.
  const ev = rich();
  const waiting = ev.guests.filter(g => g.rsvp !== 'declined' && !ev.seating[g.id]);
  for (const g of waiting.slice(5)) ev.seating[g.id] = 't20';
  ev.tables.push({ id: 't99', name: 'שולחן 31', capacity: 20, type: 'regular', shape: 'round' });
  for (const g of waiting.slice(5)) ev.seating[g.id] = 't99';
  const p = await open(PHONE, ev);
  await p.evaluate(() => { const c = document.querySelector('[data-tour="seating.waiting"]'); window.scrollTo({ top: c.getBoundingClientRect().top + scrollY - 100, behavior: 'instant' }); });
  await sleep(300);
  const tops = [];
  const said = [];
  for (let k = 0; k < 3; k++) {
    const sel = p.locator('[data-tour="seating.waiting"] select').first();
    await sel.focus();
    const v = await sel.evaluate(s => [...s.options].find(o => o.value && !o.disabled)?.value);
    await sel.selectOption(v);
    await sleep(400);
    tops.push(await p.evaluate(() => Math.round(document.querySelector('[data-tour="seating.waiting"]').getBoundingClientRect().top)));
    said.push(await p.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert]')].map(e => e.innerText.trim()).filter(Boolean).pop() || ''));
  }
  console.log('    waiting card top after each seat: ' + tops.join(', ') + ' · toasts: ' + said.join(' | '));
  check(tops.every(t => Math.abs(t - 100) <= 4), 'the waiting card stays where it was (±4px)', tops.join(', '));
  check(said.every(t => /שובצ\/ה ב/.test(t)), 'each seat is said in a toast', said.join(' | '));
  await p.context().close();
}

if (want('card')) {
  console.log('\nשורות בכרטיס שולחן פתוח: אותם מקומות בכל שורה, 44px, "הסירו" במילים (SEAT-12, M-10, AV-11)');
  const ev = rich();
  // Half of table 2 without a phone — the row shape that shifted.
  ev.guests.forEach(g => { if (ev.seating[g.id] === 't2' && Number(g.id.slice(1)) % 2) delete g.phone; });
  const p = await open(PHONE, ev);
  await p.locator('[data-tour="seating.tables"] button[aria-label="פתחו את שולחן 2"]').click();
  await sleep(500);
  const rows = await p.evaluate(() => {
    const body = [...document.querySelectorAll('[class*="tGuestList"]')].find(b => b.offsetParent);
    return [...body.querySelectorAll('[class*="tGuestRow"]:not([class*="tAddGuestRow"])')].map(r => {
      const box = (el) => { if (!el) return null; const q = el.getBoundingClientRect(); return { x: Math.round(q.left), w: Math.round(q.width), h: Math.round(q.height) }; };
      const lock = r.querySelector('[class*="tGuestLockBtn"]'), rm = r.querySelector('[class*="tGuestRemoveBtn"]'), sel = r.querySelector('select');
      const wa = r.querySelector('[class*="tGuestWaBtn"]') || r.querySelector('[class*="tGuestWaSlot"]');
      // A real finger: the point 20px inside each edge lands on the control itself.
      const hits = [lock, rm].map(el => { el.scrollIntoView({ block: 'center', behavior: 'instant' }); const q = el.getBoundingClientRect(); const cx = q.left + q.width / 2, cy = q.top + q.height / 2; return [[cx - 20, cy], [cx + 20, cy], [cx, cy - 20], [cx, cy + 20]].every(([x, y]) => el.contains(document.elementFromPoint(x, y))); });
      return { phone: !!r.querySelector('[class*="tGuestWaBtn"]'), lock: box(lock), wa: box(wa), rm: box(rm), sel: box(sel), rmText: rm.textContent.trim(), hits };
    });
  });
  const sig = rows.map(r => [r.sel, r.lock, r.wa, r.rm].map(q => q ? q.x : '-').join('/'));
  console.log('    slots per row (select/lock/wa/remove x): ' + sig.join(' · ') + ` · phones ${rows.map(r => r.phone ? 1 : 0).join('')}`);
  check(rows.length >= 3 && rows.some(r => r.phone) && rows.some(r => !r.phone), 'the table mixes rows with and without a phone', String(rows.length));
  check(new Set(sig).size === 1, 'every row has its controls in the same places', [...new Set(sig)].join(' | '));
  check(rows.every(r => r.lock.w >= 44 && r.lock.h >= 44 && r.rm.w >= 44 && r.rm.h >= 44), 'lock and remove are at least 44×44', JSON.stringify(rows[0]));
  check(rows.every(r => r.hits.every(Boolean)), 'a tap 20px off-centre still lands on the control', JSON.stringify(rows.map(r => r.hits)));
  check(rows.every(r => r.rmText === 'הסירו'), 'remove says הסירו', rows.map(r => r.rmText).join(','));
  const chips = await p.evaluate(() => [...document.querySelectorAll('[class*="tChip"]:not([class*="tChipRow"])')].slice(0, 2).map(c => c.textContent.trim()));
  check(chips.length && chips.every(t => /[א-ת]/.test(t)), 'side chips name the side in words', chips.join(' | '));
  await p.context().close();
}

if (want('perf')) {
  console.log('\nאירוע של 1,000 שורות בטלפון, מעבד איטי פי 4 (SEAT-04, M-09, P-01, P-02, P-04)');
  const ctx = await b.newContext({ ...PHONE, locale: 'he-IL' });
  const p = await ctx.newPage();
  p.on('pageerror', e => bad('JS error', e.message));
  await p.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await waitForMount(p);
  await p.evaluate(([k, v, s]) => { localStorage.setItem(k, v); localStorage.setItem('kochav_tour_v1', s); localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, v: 1, at: Date.now(), necessary: true })); },
    [STORE_KEY, JSON.stringify({ events: [big()], activeEventId: 'e1' }), JSON.stringify(seen)]);
  await assertSeedHeld(p, [STORE_KEY]);
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  // Long tasks and interaction durations, as the page itself sees them.
  await p.addInitScript(() => {
    window.__lt = [];
    new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true });
  });
  const t0 = Date.now();
  await p.goto(BASE + '/events/e1/seating', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-tour="seating.tables"]', { timeout: 90000 });
  const loadMs = Date.now() - t0;
  const dom = await p.evaluate(() => ({ elements: document.querySelectorAll('*').length, options: document.querySelectorAll('option').length, waiting: document.querySelector('[data-tour="seating.waiting"]')?.querySelectorAll('*').length, lt: Math.max(0, ...window.__lt) }));
  console.log(`    load ${loadMs} ms, ${JSON.stringify(dom)}`);
  check(dom.options < 2000, 'fewer than 2,000 <option> elements on the page', String(dom.options));
  check(dom.elements < 15000, 'fewer than 15,000 elements on the page', String(dom.elements));
  check(loadMs < 6000, 'the screen is up in under 6 s at 4x', loadMs + ' ms');

  // Seat the first waiting guest through its picker, time to the next paint.
  await p.evaluate(() => { window.__lt = []; });
  const before = await p.evaluate(() => document.querySelector('[class*="unassignedCount"]')?.textContent);
  const sel = p.locator('[data-tour="seating.waiting"] select').first();
  await sel.focus();
  const firstOpen = await p.evaluate(() => [...document.querySelector('[data-tour="seating.waiting"] select').options].find(o => !o.disabled && o.value)?.value);
  const t1 = Date.now();
  await sel.selectOption(firstOpen);
  await p.waitForFunction((b) => document.querySelector('[class*="unassignedCount"]')?.textContent !== b, before, { timeout: 30000 });
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const seatMs = Date.now() - t1;
  const seatLt = await p.evaluate(() => Math.max(0, ...window.__lt));
  console.log(`    seat one guest: ${seatMs} ms to paint, longest task ${seatLt} ms`);
  check(seatMs < 800, 'seating one guest paints in under 800 ms at 4x', seatMs + ' ms');

  // The run: the button must say it is working before the work. The main
  // thread is busy for seconds once the work starts, so polling from outside
  // cannot see the window; the page records it itself — a frame that ran
  // while the button read "מחשב…" is a frame the host saw it in.
  await p.evaluate(() => {
    window.__busy = { seen: false, framed: false, frames: 0, lt: [] };
    new MutationObserver(() => {
      const busy = [...document.querySelectorAll('button')].some(b => /מחשב/.test(b.textContent) && b.disabled);
      if (busy && !window.__busy.seen) {
        window.__busy.seen = true;
        requestAnimationFrame(() => { window.__busy.framed = [...document.querySelectorAll('button')].some(b => /מחשב/.test(b.textContent)); });
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    // Frames painted, and long tasks, WHILE the button says it is working —
    // the page staying live is the other half of P-04 (verifier: one 2,387ms
    // task at 4x, so ~3 frames in the whole run).
    const tick = () => { if ([...document.querySelectorAll('button')].some(b => /מחשב/.test(b.textContent))) window.__busy.frames++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    new PerformanceObserver(l => l.getEntries().forEach(e => { if (window.__busy.seen && [...document.querySelectorAll('button')].some(b => /מחשב/.test(b.textContent))) window.__busy.lt.push(Math.round(e.duration)); })).observe({ type: 'longtask' });
  });
  const t2 = Date.now();
  await btn(p, /^חשבו מחדש$|^לחצו להושבה אוטומטית$/);
  const confirmBtn = p.locator('[role=alertdialog] button', { hasText: 'חשבו מחדש' });
  if (await confirmBtn.count()) await confirmBtn.click();
  await p.waitForFunction(() => window.__busy.seen && ![...document.querySelectorAll('button')].some(b => /מחשב/.test(b.textContent)), null, { timeout: 120000 }).catch(() => {});
  const busy = await p.evaluate(() => window.__busy);
  check(busy.seen && busy.framed, 'the run button shows that it is working, for at least one frame', JSON.stringify(busy));
  check(busy.frames >= 10 && Math.max(0, ...busy.lt) < 400, 'the page keeps painting while the run works (no task of 400 ms+)', `${busy.frames} frames, long tasks ${JSON.stringify(busy.lt)}`);
  console.log(`    run total ${Date.now() - t2} ms`);
  await ctx.close();
}

await b.close();
console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail);
