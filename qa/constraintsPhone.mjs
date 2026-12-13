/* The constraints screen on a phone (192 M-06, SEAT-17), measured in a real
   browser — not argued from the CSS.

   1. Tap "אורח א׳" and type: the suggestions must be on screen, above where the
      keyboard would be (the audit found 10 options, 0 inside the viewport).
   2. At 360px a list row "X ● יחד עם ● Y" may wrap, but a dot never ends a line
      without its name.
   3. "together" and "apart" icons are different shapes at 16px (pixel diff).

   Usage: QA_BASE=http://127.0.0.1:PORT node qa/constraintsPhone.mjs
   (any build of the app; the event is seeded here). Exit code = failures. */
import { createRequire } from 'module';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium, devices } = require('playwright');
import { STORE_KEY } from './seatingFixtures.mjs';

import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const BASE = process.env.QA_BASE || 'http://127.0.0.1:5188';
let fail = 0;
const ok  = (m, x = '') => console.log(`  ✓ ${m}${x ? '  — ' + x : ''}`);
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  — ' + x : ''}`); };

const names = ['רונית אברהם', 'מאיה עמר', 'מאיה כהן', 'מאיה לוי', 'מאיה פרץ', 'מאיה דהן', 'מאיה ביטון', 'דוד כהן', 'אורי יוסף', 'מיכל פרידמן'];
const guests = names.map((n, i) => ({ id: 'g' + i, name: n, side: i % 2 ? 'groom' : 'bride', group: 'משפחה', count: 1 }));
const ev = { id: 'e1', name: 'בדיקה', type: 'חתונה', brideName: 'דנה', groomName: 'יוסי', guests, tables: [], seating: {},
  constraints: [{ id: 'c1', type: 'together', guestA: 'g0', guestB: 'g1' }, { id: 'c2', type: 'apart', guestA: 'g2', guestB: 'g3' }],
  tasks: [], vendors: [], createdAt: 1700000000000, updatedAt: 1700000000000 };
const seen = {}; for (const k of ['seating', 'constraints', 'guests', 'tables', 'setup', 'hub', 'dashboard']) seen[k] = 1;

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
const open = async (ctxOpts) => {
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
  }, [STORE_KEY, JSON.stringify({ events: [ev], activeEventId: 'e1' }), JSON.stringify(seen)]);
  await assertSeedHeld(p, [STORE_KEY]);
  await p.goto(BASE + '/events/e1/constraints', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[role=combobox]');
  await p.waitForTimeout(600);
  return p;
};

console.log('\n1 · iPhone 13: the suggestions open where they can be seen');
{
  const p = await open(devices['iPhone 13']);
  const input = p.locator('[role=combobox]').first();
  await input.tap();
  await input.fill('מאיה');
  await p.waitForTimeout(900);   // the smooth scroll
  const r = await p.evaluate(() => {
    const opts = [...document.querySelectorAll('[role=option]')];
    // Above the keyboard: iOS takes roughly the lower half of a 664px screen.
    const kb = Math.round(innerHeight * 0.5);
    const vis = opts.filter(o => { const q = o.getBoundingClientRect(); return q.top >= 0 && q.bottom <= kb; });
    const i = document.querySelector('[role=combobox]').getBoundingClientRect();
    return { n: opts.length, aboveKeyboard: vis.length, inputTop: Math.round(i.top), kb };
  });
  r.aboveKeyboard >= 3 ? ok('options visible above the keyboard line', JSON.stringify(r)) : bad('options visible above the keyboard line', JSON.stringify(r));
  await p.context().close();
}

console.log('\n2 · 360px: a dot stays with its name');
{
  const p = await open({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const rows = await p.evaluate(() => [...document.querySelectorAll('[class*="cRowMain"]')].map(row => {
    // Every dot is followed, on the SAME line, by the name it belongs to.
    const dots = [...row.querySelectorAll('[class*="dot"], [class*="Dot"]')].filter(d => d.getBoundingClientRect().width > 0);
    return dots.map(d => {
      const name = d.nextElementSibling;
      if (!name) return 'no-name';
      const a = d.getBoundingClientRect(), n = name.getBoundingClientRect();
      return Math.abs((a.top + a.bottom) / 2 - (n.top + n.bottom) / 2) < 12 ? 'same-line' : `split ${Math.round(a.top)}/${Math.round(n.top)}`;
    });
  }));
  const flat = rows.flat();
  flat.length && flat.every(x => x === 'same-line') ? ok('every dot sits beside its name', JSON.stringify(rows)) : bad('every dot sits beside its name', JSON.stringify(rows));
  await p.context().close();
}

console.log('\n3 · "together" and "apart" are told apart at 16px');
{
  const p = await open({ viewport: { width: 1280, height: 900 } });
  // Both icons copied onto one neutral ground, same ink, same 16px — the
  // segmented buttons they live in have different grounds (one is pressed),
  // which would count as a difference that the icons themselves do not have.
  await p.evaluate(() => {
    const pick = re => [...document.querySelectorAll('button')].find(x => re.test(x.textContent)).querySelector('svg').outerHTML;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:#fff;color:#000;padding:4px;display:flex;gap:8px';
    box.innerHTML = [pick(/חייבים לשבת יחד/), pick(/לא יכולים לשבת יחד/)].map((s, i) => `<span id="ic${i}" style="display:inline-block;width:16px;height:16px">${s}</span>`).join('');
    box.querySelectorAll('svg').forEach(s => { s.setAttribute('width', 16); s.setAttribute('height', 16); });
    document.body.append(box);
  });
  const shots = [await p.locator('#ic0').screenshot(), await p.locator('#ic1').screenshot()];
  const diff = await p.evaluate(async ([a, b]) => {
    const load = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + src; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const px = img => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data; };
    const da = px(ia), db = px(ib);
    let n = 0, d = 0;
    for (let i = 0; i < Math.min(da.length, db.length); i += 4) { n++; if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 90) d++; }
    return Math.round(1000 * d / n) / 10;
  }, shots.map(s => s.toString('base64')));
  diff >= 15 ? ok('pixels that differ between the two icons', diff + '%') : bad('pixels that differ between the two icons', diff + '%');
  await p.context().close();
}

console.log('\n4 · iPhone 13: a tap on a control under an OPEN list lands (192 r3)');
{
  // The list opens in the page on a phone. It closed on mousedown, so what
  // was under it moved up before the click: a tap on "הוסיפו" under the
  // open list hit something else and did nothing.
  const p = await open(devices['iPhone 13']);
  const input = p.locator('[role=combobox]').first();
  await input.tap();
  await input.fill('מאיה');
  await p.waitForTimeout(900);
  const n = await p.locator('[role=option]').count();
  const add = p.locator('button', { hasText: /^הוסיפו$/ });
  await add.scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  const bx = await add.boundingBox();
  await p.touchscreen.tap(bx.x + bx.width / 2, bx.y + bx.height / 2);
  await p.waitForTimeout(500);
  const err = await p.evaluate(() => document.getElementById('cst-form-err')?.innerText || '');
  n > 0 && /בחרו/.test(err) ? ok('the tap reached "הוסיפו" (it says what is missing)', JSON.stringify({ options: n, err }))
    : bad('the tap reached "הוסיפו" (it says what is missing)', JSON.stringify({ options: n, err }));
  await p.context().close();
}

await b.close();
console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail);
