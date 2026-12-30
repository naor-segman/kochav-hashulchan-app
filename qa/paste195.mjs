// 195.1 — a free-text list pasted into the REAL guests screen ("תדביקו רשימה
// שכבר יש לכם"), the review rows read back out of the DOM, confirmed, and the
// guests read back out of localStorage. At iPhone 13 and 1440x900.
//
//   npm run build && npx vite preview --port 5291 --strictPort &
//   APP_BASE=http://127.0.0.1:5291 node qa/paste195.mjs
import { createRequire } from 'module';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium } = require('playwright');
const BASE = process.env.APP_BASE || 'http://127.0.0.1:5291';

const PASTE = [
  'דניאל ואודליה',
  'דני ומיכל כהן 050-1234567',
  'יוסי+אשתו',
  'משפחת לוי (4)',
  'Dan & Maya',
  'אבי לוי + אשתו + 2 ילדים',
  'ורד כהן',
  'רונית ורד',
  'כהן, דוד',
  // owner, 29.12 (195 q1): a couple "+1" is three seats; Venus is a surname,
  // one guest. (Not "דניאל" again: the review merges a repeated name.)
  'יואב ואודליה +1',
  'דניאל ונוס',
].join('\n');
// name, seats, companions, phone, flagged "בדקו"
const WANT = [
  ['דניאל', 2, ['אודליה'], '', false],
  ['דני כהן', 2, ['מיכל כהן'], '0501234567', false],
  ['יוסי', 2, ['אשתו'], '', false],
  ['משפחת לוי', 4, [], '', false],
  ['Dan', 2, ['Maya'], '', false],
  ['אבי לוי', 4, ['אשתו'], '', false],
  ['ורד כהן', 1, [], '', false],
  ['רונית ורד', 1, [], '', true],
  ['כהן דוד', 1, [], '', true],
  ['יואב', 3, ['אודליה'], '', false],
  ['דניאל ונוס', 1, [], '', false],
];

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  — ' + detail : ''));
};

// WCAG contrast of an element's text against the ground it actually sits on
// (bug class 5: a tint is a ground).
const contrastOf = (page, sel) => page.$$eval(sel, (els) => els.map(el => {
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  let bg = null;
  for (let n = el; n; n = n.parentElement) {
    const c = getComputedStyle(n).backgroundColor;
    const v = rgb(c);
    if (v.length >= 3 && (v.length < 4 || v[3] > 0.99)) { bg = v; break; }
  }
  const fg = rgb(getComputedStyle(el).color);
  const L1 = lum(fg), L2 = lum(bg || [255, 255, 255]);
  return { text: el.textContent.trim(), ratio: (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05) };
}));

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
for (const vp of [{ name: 'iPhone 13', width: 390, height: 844, mobile: true }, { name: '1440x900', width: 1440, height: 900 }]) {
  const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.mobile, hasTouch: !!vp.mobile, deviceScaleFactor: vp.mobile ? 3 : 1 });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|net::|Failed to load resource/i.test(m.text())) errs.push(m.text().slice(0, 200)); });
  const tag = (s) => `[${vp.name}] ${s}`;

  const ev = {
    id: 'e1', name: 'החתונה של נועה ואלון', type: 'חתונה', date: '2027-06-01', venue: 'אולם',
    guests: [], tables: [], seating: {}, constraints: [], tasks: [], vendors: [],
    tokens: { rsvp: 'r1', album: 'al1', invite: 'i1', gift: 'gi1', hostess: 'h1', collab: 'c1' },
    cloudId: null, createdAt: Date.now(), updatedAt: Date.now(),
  };
  await p.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await waitForMount(p);
  await p.evaluate(e => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify({ events: [e], activeEventId: 'e1' })), ev);
  await assertSeedHeld(p);
  await p.goto(BASE + '/events/e1/guests', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(800);

  check(tag('page is RTL'), await p.evaluate(() => document.documentElement.dir === 'rtl'));
  const way = p.locator('button:has-text("להדביק רשימה שכבר יש לכם")').first();
  if (await way.count()) await way.click(); else check(tag('paste chooser found'), false);
  await p.waitForTimeout(400);
  await p.locator('textarea').first().fill(PASTE);
  await p.waitForTimeout(300);
  await p.locator('button:has-text("בדקו")').first().click();
  await p.waitForTimeout(700);

  // ── The review rows, as the host sees them ───────────────────────────────
  const rows = await p.$$eval('li', lis => lis.filter(li => li.querySelector('input[aria-label^="שם, שורה"]')).map(li => {
    const ins = [...li.querySelectorAll('input')];
    const val = (pred) => (ins.find(pred) || {}).value ?? null;
    return {
      name: val(i => (i.getAttribute('aria-label') || '').startsWith('שם, שורה')),
      phone: val(i => i.type === 'tel'),
      seats: Number(val(i => i.inputMode === 'numeric')),
      companions: val(i => i.placeholder === 'מופרדים בפסיק') || '',
      flagged: /בדקו את השורה הזו/.test(li.textContent),
    };
  }));
  check(tag(`review shows ${WANT.length} rows`), rows.length === WANT.length, `got ${rows.length}`);
  WANT.forEach(([name, seats, comps, phone, flag], i) => {
    const r = rows[i] || {};
    const ok = r.name === name && r.seats === seats && r.companions === comps.join(', ') && r.phone === phone && r.flagged === flag;
    check(tag(`review row ${i + 1}: ${name}`), ok, JSON.stringify(r));
  });

  // ── Looks: overflow, class="undefined", 44px, contrast of the flag ───────
  const scrolled = await p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x; });
  check(tag('no sideways scroll'), scrolled === 0, `scrollX=${scrolled}`);
  check(tag('no class="undefined"'), (await p.$$('[class*="undefined"]')).length === 0);
  const small = await p.$$eval('button, input, [role="button"]', els => els.filter(el => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return false;
    if (el.type === 'checkbox') return false;
    return Math.min(r.width, r.height) < 44 && el.closest('li, [class*="actions"]');
  }).map(el => `${el.tagName}:${(el.getAttribute('aria-label') || el.textContent || el.value || '').trim().slice(0, 20)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`));
  // A touch target is a touch-screen rule; at 1440 (a mouse) the sizes are
  // printed, not judged — the app's shared buttons and inputs are 41-42px there.
  if (vp.mobile) check(tag('review controls are 44px or more'), small.length === 0, small.slice(0, 5).join(' · '));
  else console.log(`INFO  ${tag('under 44px with a mouse')}: ${small.length ? small.join(' · ') : 'none'}`);
  const flags = await contrastOf(p, 'li span');
  const flagRatios = flags.filter(f => /בדקו את השורה הזו/.test(f.text));
  check(tag('the "בדקו" flag is readable on its ground (≥4.5)'), flagRatios.length > 0 && flagRatios.every(f => f.ratio >= 4.5), flagRatios.map(f => f.ratio.toFixed(2)).join(', '));

  // ── Confirm, and read the guests back out of localStorage ────────────────
  await p.locator('button:has-text("הוסיפו")').first().click();
  await p.waitForTimeout(900);
  const guests = await p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events[0].guests);
  check(tag(`${WANT.length} guests stored`), guests.length === WANT.length, `got ${guests.length}`);
  WANT.forEach(([name, seats, comps, phone], i) => {
    const g = guests[i] || {};
    const ok = g.name === name && (g.count || 1) === seats && JSON.stringify(g.companions || []) === JSON.stringify(comps) && (g.phone || '') === phone;
    check(tag(`stored guest ${i + 1}: ${name}`), ok, JSON.stringify({ name: g.name, count: g.count, companions: g.companions, phone: g.phone }));
  });
  const seats = guests.reduce((n, g) => n + (g.count || 1), 0);
  check(tag('seats add up'), seats === WANT.reduce((n, w) => n + w[1], 0), `seats=${seats}`);
  check(tag('no console errors'), errs.length === 0, errs.join(' | '));
  await ctx.close();
}
await b.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
