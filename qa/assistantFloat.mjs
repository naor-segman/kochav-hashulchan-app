/* 195.5 — the smart assistant floats over the seating screen. Measured at an
   iPhone 13 and at 1440×900, read back from the layout, the DOM and
   localStorage; none of it trusts the code that drew it.

   1. the button stays on screen at five scroll positions (its rect inside the
      viewport), is ≥44px, and says what is wrong in words;
   2. it overlaps no other fixed/sticky control at any of them (the save chip,
      the top bar, a toast), and at the bottom of the page it covers no control
      of the screen's own;
   3. it opens a modal dialog (bottom sheet on a phone, a panel above the
      button on a desktop), focus goes in, Tab stays in, Escape closes it and
      focus comes back to the button;
   4. choosing one option changes the seating in localStorage; "בטלו" restores it;
   5. while the engine runs the button is inert/disabled;
   6. the tour lights it; contrast of every text on it against its real
      ground; no sideways scroll; no class="undefined"; no console errors.

   Usage: npm run build && node qa/assistantFloat.mjs   (exit code = failures) */
import { createRequire } from 'module';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium, devices } = require('playwright');
import { STORE_KEY, makeGuests, makeTables, build } from './seatingFixtures.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
import { startPreview } from './lib/preview.mjs';
import { outDir } from './lib/outDir.mjs';

let fail = 0;
const ok  = (m, x = '') => console.log(`  ✓ ${m}${x ? '  — ' + x : ''}`);
const bad = (m, x = '') => { fail++; console.log(`  ✗ ${m}${x ? '  — ' + x : ''}`); };
const check = (cond, m, x) => (cond ? ok(m, x) : bad(m, x));

/* 220 rows, 30 tables; 160 seated, four tables over capacity, two rules. */
function rich() {
  const ev = build({ id: 'e1', name: 'החתונה', guests: makeGuests(220), tables: makeTables(30, 10) });
  const active = ev.guests.filter(g => g.rsvp !== 'declined');
  ev.seating = {};
  let i = 0;
  for (const t of ev.tables) {
    let used = 0;
    while (i < active.length && i < 160 && used + (active[i].count || 1) <= t.capacity) { ev.seating[active[i].id] = t.id; used += active[i].count || 1; i++; }
  }
  for (const tid of ['t4', 't12', 't13', 't15']) { const g = active[200 + Number(tid.slice(1)) % 15]; if (g) ev.seating[g.id] = tid; ev.seating[active[i++].id] = tid; }
  ev.constraints = [
    { id: 'c1', type: 'together', guestA: 'g2', guestB: 'g3' },
    { id: 'c2', type: 'apart', guestA: 'g5', guestB: 'g6' },
  ];
  return ev;
}

const OUT = outDir('assistantFloat');
const { base: BASE, stop } = await startPreview(4895);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
const seen = {}; for (const k of ['seating', 'constraints', 'guests', 'tables', 'setup', 'hub', 'dashboard', 'entrance']) seen[k] = 1;

async function open(ctxOpts, ev) {
  const ctx = await b.newContext({ ...ctxOpts, locale: 'he-IL' });
  const p = await ctx.newPage();
  p._errors = [];
  p.on('pageerror', e => p._errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error') p._errors.push(m.text()); });
  await p.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await waitForMount(p);
  await p.evaluate(([k, v, s]) => {
    localStorage.setItem(k, v);
    localStorage.setItem('kochav_tour_v1', s);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, v: 1, at: Date.now(), necessary: true }));
  }, [STORE_KEY, JSON.stringify({ events: [ev], activeEventId: ev.id }), JSON.stringify(seen)]);
  await assertSeedHeld(p, [STORE_KEY]);
  await p.goto(BASE + '/events/e1/seating', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-tour="seating.assistant"]', { timeout: 60000 });
  await p.waitForTimeout(400);
  return p;
}

const seating = (p) => p.evaluate(k => JSON.parse(localStorage.getItem(k)).events[0].seating, STORE_KEY);
const fabRect = (p) => p.evaluate(() => {
  const r = document.querySelector('[data-tour="seating.assistant"]').getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight };
});

/* Every OTHER element that is fixed or sticky and painted, and every control
   (button/link/input) inside one, intersecting the button. */
const fixedOverlaps = (p) => p.evaluate(() => {
  const fab = document.querySelector('[data-tour="seating.assistant"]');
  const f = fab.getBoundingClientRect();
  const hit = (r) => r.width > 0 && r.height > 0 && r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top;
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el === fab || fab.contains(el) || el.contains(fab)) continue;
    const pos = getComputedStyle(el).position;
    if (pos !== 'fixed' && pos !== 'sticky') continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (hit(el.getBoundingClientRect())) out.push((el.className && String(el.className).slice(0, 40)) || el.tagName);
  }
  return out;
});
/* The screen's own controls under the button. */
const controlsUnder = (p) => p.evaluate(() => {
  const fab = document.querySelector('[data-tour="seating.assistant"]');
  const f = fab.getBoundingClientRect();
  return [...document.querySelectorAll('button, a[href], input, select, textarea, [role=button]')]
    .filter(el => el !== fab && !fab.contains(el) && el.offsetParent !== null)
    .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top; })
    .map(el => (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30));
});

/* WCAG contrast of an element's text against the colour actually under it
   (walks up to the first opaque background). */
const contrastOf = (p, sel) => p.evaluate((sel) => {
  const parse = (c) => { const m = c.match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ground = (el) => { for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.length < 4 || c[3] > 0.95) { if (c.length >= 3 && !(c.length === 4 && c[3] === 0)) return c.slice(0, 3); } } return [255, 255, 255]; };
  return [...document.querySelectorAll(sel)].filter(el => el.offsetParent !== null || getComputedStyle(el).position === 'fixed').map(el => {
    const fg = parse(getComputedStyle(el).color).slice(0, 3), bg = ground(el);
    const [a, c] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return { sel, text: el.textContent.trim().slice(0, 24), ratio: Math.round(((a + 0.05) / (c + 0.05)) * 100) / 100,
      size: parseFloat(getComputedStyle(el).fontSize), weight: Number(getComputedStyle(el).fontWeight) };
  });
}, sel);
const contrastPass = (rows, label) => {
  const low = rows.filter(r => r.ratio < ((r.size >= 24 || (r.size >= 18.66 && r.weight >= 700)) ? 3 : 4.5));
  check(rows.length > 0 && low.length === 0, `${label}: contrast ≥ AA`, low.length ? JSON.stringify(low) : `${rows.length} texts, lowest ${Math.min(...rows.map(r => r.ratio))}:1`);
};

for (const [vpName, ctxOpts] of [['iPhone 13', { ...devices['iPhone 13'] }], ['1440×900', { viewport: { width: 1440, height: 900 } }]]) {
  console.log(`\n── ${vpName} ──`);
  const p = await open(ctxOpts, rich());
  const phone = vpName.startsWith('iPhone');

  // The bottom card is gone — no in-flow "עוזר חכם" toggle anywhere.
  const oldCard = await p.evaluate(() => [...document.querySelectorAll('button[aria-expanded]')]
    .filter(x => /עוזר חכם/.test(x.textContent) && !x.hasAttribute('data-tour')).length);
  check(oldCard === 0, 'no second assistant card at the bottom of the page');

  // 1. On screen at every scroll position.
  const H = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  check(H > 800, 'the page is long enough to scroll', `${H}px`);
  for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
    await p.evaluate(y => window.scrollTo({ top: y, behavior: 'instant' }), Math.round(H * frac));
    await p.waitForTimeout(120);
    const r = await fabRect(p);
    const sy = await p.evaluate(() => scrollY);
    check(r.top >= 0 && r.left >= 0 && r.bottom <= r.vh && r.right <= r.vw,
      `scroll ${Math.round(frac * 100)}%: the button is inside the viewport`, `scrollY ${Math.round(sy)}, rect ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    const over = await fixedOverlaps(p);
    check(over.length === 0, `scroll ${Math.round(frac * 100)}%: overlaps no other fixed/sticky control`, over.join(', '));
    if (frac === 1) {
      const under = await controlsUnder(p);
      check(under.length === 0, 'bottom of the page: covers none of the screen\'s own controls', under.join(' | '));
    } else if (frac === 0.5) {
      console.log(`    (mid-page, content passing under it: ${(await controlsUnder(p)).length} controls — scrolls away)`);
      await p.screenshot({ path: `${OUT}/assistant-${phone ? 'phone' : 'desk'}-closed.png` });
    }
  }
  const r0 = await fabRect(p);
  check(r0.height >= 44 && r0.width >= 44, 'the button is at least 44px', `${Math.round(r0.width)}×${Math.round(r0.height)}`);
  // RTL: the END corner (left), clear of the start edge.
  check(r0.left < r0.vw / 2, 'it sits in the end (left) corner in RTL', `left ${Math.round(r0.left)}`);
  const fabText = await p.$eval('[data-tour="seating.assistant"]', x => ({ t: x.textContent, name: x.getAttribute('aria-label'), cls: x.className }));
  check(/עוזר חכם/.test(fabText.t) && /\d+ בעיות|בעיה אחת/.test(fabText.t) && /fab_bad/.test(fabText.cls),
    'something is wrong: the button says so in words and takes the alert look', fabText.t);
  check(/ציון \d+ מתוך 100/.test(fabText.name), 'its name carries the score', fabText.name);
  contrastPass([
    ...await contrastOf(p, '[data-tour="seating.assistant"] [class*="fabLabel"]'),
    ...await contrastOf(p, '[data-tour="seating.assistant"] [class*="fabStatus"]'),
    ...await contrastOf(p, '[data-tour="seating.assistant"] [class*="fabScore"]'),
  ], 'the button');

  // 3. The dialog.
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await p.click('[data-tour="seating.assistant"]');
  await p.waitForSelector('dialog[open]');
  const d = await p.evaluate(() => {
    const dl = document.querySelector('dialog[open]');
    const r = dl.getBoundingClientRect(); const f = document.querySelector('[data-tour="seating.assistant"]').getBoundingClientRect();
    return { modal: dl.matches(':modal'), focusIn: dl.contains(document.activeElement), top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width,
      vw: innerWidth, vh: innerHeight, fabTop: f.top, title: document.getElementById(dl.getAttribute('aria-labelledby'))?.textContent,
      items: dl.querySelectorAll('li').length, applies: dl.querySelectorAll('button[aria-label^="החילו"]').length,
      input: !!dl.querySelector('input, textarea') };
  });
  check(d.modal && d.title === 'עוזר חכם', 'opens a modal dialog named "עוזר חכם"');
  check(d.focusIn, 'focus moves into it');
  check(d.items > 0 && d.applies > 0, 'it lists the options, with one-tap ones', `${d.items} options, ${d.applies} with "החילו"`);
  check(!d.input, 'no chat box (stage 2 waits for the owner)');
  if (phone) check(Math.abs(d.bottom - d.vh) <= 1 && d.width >= d.vw - 1, 'phone: a bottom sheet, full width, docked to the bottom', `${Math.round(d.width)}w, bottom ${Math.round(d.bottom)}/${d.vh}`);
  else check(d.bottom <= d.fabTop && d.left < d.vw / 2 && d.width <= 460, 'desktop: a panel above the button, in its corner', `${Math.round(d.left)}..${Math.round(d.right)}, bottom ${Math.round(d.bottom)} ≤ button top ${Math.round(d.fabTop)}`);
  // Tab never reaches the page behind. A native modal hands focus to the
  // browser's own chrome after its last control (activeElement = <body>, the
  // page itself being inert) and the next Tab comes back in — that is the
  // platform's behaviour, not an escape. Landing on any element of the page is.
  const landed = new Set(); let backIn = 0;
  for (let k = 0; k < 40; k++) {
    await p.keyboard.press('Tab');
    const at = await p.evaluate(() => { const a = document.activeElement; const dl = document.querySelector('dialog[open]');
      return dl.contains(a) ? 'in' : a === document.body ? 'chrome' : (a.getAttribute('aria-label') || a.textContent || a.tagName).trim().slice(0, 30); });
    if (at === 'in') backIn++; else if (at !== 'chrome') landed.add(at);
  }
  check(landed.size === 0 && backIn > 30, 'Tab never reaches the page behind the dialog (40 presses)', landed.size ? [...landed].join(' | ') : `${backIn}/40 inside, the rest on the browser chrome`);
  contrastPass([
    ...await contrastOf(p, 'dialog[open] h2'),
    ...await contrastOf(p, 'dialog[open] [class*="statusChip"], dialog[open] [class*="scoreChip"]'),
    ...await contrastOf(p, 'dialog[open] [class*="rowText"], dialog[open] [class*="rowWhy"], dialog[open] [class*="rowAction"]'),
    ...await contrastOf(p, 'dialog[open] [class*="groupLabel"], dialog[open] [class*="applyBtn"], dialog[open] [class*="footBtn"], dialog[open] [class*="disclaimer"]'),
  ], 'the panel');
  const small = await p.evaluate(() => [...document.querySelectorAll('dialog[open] button')].map(x => {
    const r = x.getBoundingClientRect(); const a = getComputedStyle(x, '::after');
    const h = Math.max(r.height, a.content !== 'none' ? parseFloat(a.height) || 0 : 0);
    return { t: (x.getAttribute('aria-label') || x.textContent).slice(0, 20), h };
  }).filter(x => x.h < 44 - 0.5));
  if (phone) check(small.length === 0, 'phone: every control in the panel is ≥44px tall (incl. its tap area)', JSON.stringify(small.slice(0, 4)));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(150);
  const afterEsc = await p.evaluate(() => ({ open: !!document.querySelector('dialog[open]'), focus: document.activeElement?.getAttribute('data-tour') }));
  check(!afterEsc.open && afterEsc.focus === 'seating.assistant', 'Escape closes it and focus returns to the button', JSON.stringify(afterEsc));

  // 4. Choose one — the seating changes in localStorage; בטלו restores it.
  const before = await seating(p);
  await p.click('[data-tour="seating.assistant"]');
  await p.waitForSelector('dialog[open]');
  const chosen = await p.evaluate(() => { const x = document.querySelector('dialog[open] button[aria-label^="החילו"]'); const n = x.getAttribute('aria-label'); x.click(); return n; });
  await p.waitForSelector('[role=alertdialog]');
  check(!(await p.$('dialog[open]')), 'the panel closes for the confirm (which would be inert under it)');
  await p.evaluate(() => [...document.querySelectorAll('[role=alertdialog] button')].find(x => /^אישור$|^המשיכו$|^כן/.test(x.textContent.trim())).click());
  // A toast arrives — measure it against the button.
  await p.waitForTimeout(400);
  const toastHit = await p.evaluate(() => {
    const f = document.querySelector('[data-tour="seating.assistant"]').getBoundingClientRect();
    return [...document.querySelectorAll('[class*="toast"]')].filter(t => getComputedStyle(t).position === 'fixed').map(t => {
      const r = t.getBoundingClientRect(); return { hit: r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top, top: Math.round(r.top), bottom: Math.round(r.bottom) };
    });
  });
  check(toastHit.length > 0 && toastHit.every(t => !t.hit), 'the toast that reports it does not overlap the button', JSON.stringify(toastHit));
  await p.waitForTimeout(1800); // the 1500ms persist debounce
  const after = await seating(p);
  const diff = Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]);
  check(diff.length > 0, 'choosing an option changed the seating (read back from localStorage)', `${chosen} → ${diff.length} row(s) moved: ${diff.slice(0, 3).map(k => `${k}:${before[k] || '—'}→${after[k] || '—'}`).join(', ')}`);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /^\s*בטלו\s*$/.test(x.textContent) && x.offsetParent).click());
  await p.waitForTimeout(1800);
  const undone = await seating(p);
  check(JSON.stringify(undone) === JSON.stringify(before), '"בטלו" puts it back (localStorage)');

  // 5. Inert while the engine runs: watch the button through a whole run.
  await p.evaluate(() => {
    window.__fabRun = { busy: false, inert: false };
    const fab = document.querySelector('[data-tour="seating.assistant"]');
    const look = () => { if (fab.disabled) window.__fabRun.busy = true; if (fab.closest('[inert]')) window.__fabRun.inert = true; };
    new MutationObserver(look).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled', 'inert'] });
  });
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /^חשבו מחדש$/.test(x.textContent.trim()) && x.offsetParent).click());
  await p.waitForSelector('[role=alertdialog]').catch(() => {});
  await p.evaluate(() => { const x = [...document.querySelectorAll('[role=alertdialog] button')].find(y => /חשבו|המשיכו|אישור|כן/.test(y.textContent)); x?.click(); });
  await p.waitForTimeout(2500);
  // A reserve / shortage question may follow; answer "wait" if asked.
  await p.evaluate(() => { const x = [...document.querySelectorAll('[role=alertdialog] button')].find(y => /^לחכות/.test(y.textContent.trim())); x?.click(); });
  const run = await p.evaluate(() => ({ ...window.__fabRun, now: document.querySelector('[data-tour="seating.assistant"]').disabled }));
  check(run.busy && run.inert && !run.now, 'during the run the button was disabled and inside an inert block; enabled again after', JSON.stringify(run));

  // 6. The tour lights it.
  const tourBtn = await p.$('button[aria-label="סיור במסך הזה"]');
  if (tourBtn) {
    await tourBtn.click();
    let lit = null;
    for (let k = 0; k < 10; k++) {
      lit = await p.evaluate(() => {
        const c = document.querySelector('[role=dialog][data-target]'); if (!c) return null;
        if (c.getAttribute('data-target') !== 'seating.assistant') return { at: c.getAttribute('data-target') };
        const s = document.querySelector('[class*="spot"]')?.getBoundingClientRect(); const f = document.querySelector('[data-tour="seating.assistant"]').getBoundingClientRect();
        return { at: 'seating.assistant', covers: !!s && s.left <= f.left + 1 && s.right >= f.right - 1 && s.top <= f.top + 1 && s.bottom >= f.bottom - 1,
          title: c.querySelector('h2')?.textContent };
      });
      if (!lit || lit.at === 'seating.assistant') break;
      await p.evaluate(() => [...document.querySelectorAll('[role=dialog][data-target] button')].find(x => /הבא/.test(x.textContent))?.click());
      await p.waitForTimeout(350);
    }
    check(lit?.at === 'seating.assistant' && lit.covers && lit.title === 'העוזר החכם', 'the seating tour has a step that lights the button', JSON.stringify(lit));
    await p.keyboard.press('Escape');
  } else bad('tour button found');

  // Sideways scroll, undefined classes, errors.
  const sx = await p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); return window.scrollX; });
  check(sx === 0, 'no sideways scroll', `scrollX ${sx}`);
  await p.click('[data-tour="seating.assistant"]').catch(() => {});
  await p.waitForTimeout(200);
  const sx2 = await p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); return window.scrollX; });
  check(sx2 === 0, 'no sideways scroll with the panel open', `scrollX ${sx2}`);
  const undef = await p.evaluate(() => document.querySelectorAll('[class*="undefined"]').length);
  check(undef === 0, 'no class="undefined"');
  check(p._errors.length === 0, 'no console errors', p._errors.slice(0, 3).join(' | '));
  await p.screenshot({ path: `${OUT}/assistant-${phone ? 'phone' : 'desk'}.png` });
  await p.context().close();
}

await b.close();
stop();
console.log(`\nscreenshots: ${OUT}`);
console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail);
