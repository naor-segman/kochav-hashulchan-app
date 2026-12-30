/* The records notice (WORKPLAN 195.8) and, since 30.12, the block at 100%
 * with the upgrade chooser (195 decisions 25 / 27 / 27b), in a real browser,
 * at iPhone 13 and at 1440x900.
 *
 * A normal build has no Supabase, so the host is signed out and the event is a
 * free draft — the free package's 100 records (packageRecords.js FREE_RECORDS).
 * The paid path (the server's numbers) is covered by RecordsNotice.test.jsx and
 * usePackageRecords.test.jsx, and the SQL by qa/packageRecordsSql.mjs.
 *
 * Per viewport: 89 records → nothing; 90 → the 90% notice (text, contrast of
 * every text run against its REAL ground, 44px, no sideways scroll, no
 * class="undefined"); the upgrade button opens the honest "soon" and no
 * checkout; ✕ → gone, and still gone after a reload (read back from
 * localStorage); 95 → the 95% notice on the warning ground; the hub shows the
 * same; the numbers paint in reading order (Range rects).
 *
 * 30.12: the declined COUNT (87 + 3 declined = 90 → the notice); the upgrade
 * button opens the chooser (4 steps, 44px) and a step leads to the "soon" with
 * that step in the WhatsApp text. At 100 the guests screen shows the block,
 * without ✕, and the add button is shut — typing the 101st writes nothing to
 * localStorage; a paste of 5 at 98 adds the first 2 (read back from
 * localStorage) and says 3 were left out; editing at 100 still saves; on the
 * hub the 100% notice closes and stays closed (localStorage); a list already
 * past the package (120 of 100) reads "עברתם…".
 *
 *   npm run build && node qa/recordsNotice.mjs [--port 5243]
 */
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');
const portAt = process.argv.indexOf('--port');
const PORT = portAt > 0 ? Number(process.argv[portAt + 1]) : 5243;

let fails = 0, passes = 0;
const ok = (c, what, detail = '') => {
  if (c) passes++; else fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail !== '' ? '  — ' + detail : ''}`);
};

const KEY = 'kochav_hashulchan_v1';
const NOTICE_KEY = 'unica_records_notice_v1';
const event = (records, declined = 0) => ({
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests: [
    ...Array.from({ length: records }, (_, i) => ({ id: `g${i}`, name: `אורח ${i + 1}`, phone: '', count: 2, side: i % 2 ? 'bride' : 'groom', group: 'משפחה', rsvp: 'pending' })),
    ...Array.from({ length: declined }, (_, i) => ({ id: `d${i}`, name: `לא בא ${i + 1}`, count: 1, side: 'bride', group: 'חברים', rsvp: 'declined' })),
  ],
  tables: [], seating: {}, constraints: [],
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' },
  createdAt: 1, updatedAt: 1,
});

async function seed(p, base, ev, keepNotice = true) {
  await p.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  await waitForMount(p);
  await p.evaluate(([k, e, nk, keep]) => {
    localStorage.setItem(k, JSON.stringify({ events: [e], activeEventId: 'e1' }));
    if (!keep) localStorage.removeItem(nk);
  }, [KEY, ev, NOTICE_KEY, keepNotice]);
  await assertSeedHeld(p);
}
const go = async (p, base, path) => {
  await p.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
  await waitForMount(p);
  await p.waitForTimeout(600);
};
const noticeLevel = (p) => p.evaluate(() => document.querySelector('[data-records-notice]')?.getAttribute('data-records-notice') ?? null);

/** Every text run inside the notice against its composited ground; 44px controls; bidi. */
const measure = (p, sel = '[data-records-notice]') => p.evaluate((sel) => {
  const root = document.querySelector(sel);
  const parse = (c) => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(',').map(s => parseFloat(s)); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const ground = (el) => { let acc = null; for (let n = el; n; n = n.parentElement) { const bg = parse(getComputedStyle(n).backgroundColor); if (!bg || bg.a === 0) continue; acc = acc ? over(acc, bg) : bg; if (acc.a >= 0.999) return acc; } return { r: 255, g: 255, b: 255, a: 1 }; };
  const runs = [];
  for (const el of root.querySelectorAll('*')) {
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1)) continue;
    const cs = getComputedStyle(el);
    const g = ground(el);
    const fg = over(parse(cs.color), g);
    const size = parseFloat(cs.fontSize), w = parseInt(cs.fontWeight, 10) || 400;
    const need = size >= 24 || (size >= 18.66 && w >= 700) ? 3 : 4.5;
    runs.push({ t: el.textContent.trim().slice(0, 28), r: +ratio(fg, g).toFixed(2), need, ground: cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? `${Math.round(g.r)},${Math.round(g.g)},${Math.round(g.b)}` : cs.backgroundColor });
  }
  const controls = [...root.querySelectorAll('button, a')].map(el => { const r = el.getBoundingClientRect(); return { t: (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; });
  // Bidi: in the body sentence the list's count must paint to the RIGHT of the package size.
  const body = root.querySelector('p');
  const nums = [];
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    for (const m of n.textContent.matchAll(/\d+/g)) {
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      nums.push({ n: m[0], x: r.getBoundingClientRect().left });
    }
  }
  const title = root.querySelector('h2');
  const tr = title.getBoundingClientRect();
  const nb = root.getBoundingClientRect();
  return { runs, controls, nums, undef: document.querySelectorAll('[class*="undefined"]').length,
    groundBg: getComputedStyle(root).backgroundColor, title: title.textContent, body: body.textContent,
    inside: tr.left >= nb.left - 1 && tr.right <= nb.right + 1 };
}, sel);
const noHScroll = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x === 0; });

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
const { base, stop } = await startPreview(PORT, ROOT);
try {
  for (const [label, ctxOpts] of [['iPhone 13', devices['iPhone 13']], ['1440x900', { viewport: { width: 1440, height: 900 } }]]) {
    console.log(`\n── ${label}`);
    const ctx = await browser.newContext({ ...ctxOpts, locale: 'he-IL' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
    const popups = [];
    ctx.on('page', pg => popups.push(pg.url()));

    // 89 records → nothing.
    await seed(p, base, event(89), false);
    await go(p, base, '/events/e1/guests');
    ok(await p.evaluate(() => /אורחים/.test(document.querySelector('h1')?.textContent || '')), 'the guests screen is open');
    ok(await noticeLevel(p) === null, '89 records of 100 → no notice');

    // 87 + 3 declined = 90 → the 90% notice (27b: the declined count).
    await seed(p, base, event(87, 3));
    await go(p, base, '/events/e1/guests');
    ok(await noticeLevel(p) === '90', '90 records → the 90% notice', await noticeLevel(p));
    let m = await measure(p);
    ok(m.title === 'השתמשתם ב-90% מהרשומות בחבילה', 'title', m.title);
    ok(m.body.startsWith('ברשימה 90 רשומות, והחבילה של האירוע כוללת 100.'), 'the numbers in words', m.body);
    const [a, b] = m.nums;
    ok(a && b && a.n === '90' && b.n === '100' && a.x > b.x, 'bidi: 90 paints to the right of 100 (reading order)', JSON.stringify(m.nums.slice(0, 3)));
    ok(m.groundBg === 'rgb(255, 255, 255)', '90%: calm ground (surface)', m.groundBg);
    const low = m.runs.filter(r => r.r < r.need);
    ok(low.length === 0, `contrast on the real ground, ${m.runs.length} runs`, low.length ? JSON.stringify(low) : m.runs.map(r => `${r.t.slice(0, 12)} ${r.r}`).join(' · '));
    const small = m.controls.filter(c => c.w < 44 || c.h < 44);
    ok(small.length === 0, 'every control at least 44×44', JSON.stringify(m.controls));
    ok(m.undef === 0, 'no class="undefined"');
    ok(m.inside, 'the title sits inside the notice');
    ok(await noHScroll(p), 'no sideways scroll (RTL way)');

    // The button opens the chooser (25); a step → the honest "soon", a WhatsApp way, no checkout.
    await p.click('[data-records-notice] button[aria-expanded]');
    await p.waitForTimeout(200);
    const steps = await p.evaluate(() => [...document.querySelectorAll('[data-records-notice] [data-step]')].map(b => { const r = b.getBoundingClientRect(); return { s: b.getAttribute('data-step'), t: b.textContent, w: Math.round(r.width), h: Math.round(r.height) }; }));
    ok(steps.map(x => x.s).join(',') === '150,200,300,400', 'the chooser: 150 / 200 / 300 / 400', JSON.stringify(steps.map(x => x.t)));
    ok(steps.every(x => x.w >= 44 && x.h >= 44), 'every step at least 44×44', JSON.stringify(steps.map(x => `${x.w}×${x.h}`)));
    await p.click('[data-records-notice] [data-step="200"]');
    await p.waitForTimeout(200);
    const soon = await p.evaluate(() => {
      const r = document.querySelector('[data-records-notice] [role="status"]');
      const a = r?.querySelector('a');
      const ar = a?.getBoundingClientRect();
      return { text: r?.textContent || '', href: a?.getAttribute('href') || '', w: ar?.width, h: ar?.height, url: location.pathname,
        exp: document.querySelector('[data-records-notice] button[aria-expanded]').getAttribute('aria-expanded') };
    });
    ok(/ההגדלה באתר תיפתח כאן בקרוב/.test(soon.text) && soon.exp === 'true', 'upgrade → "opens here soon", aria-expanded', soon.text.slice(0, 60));
    ok(/^https:\/\/wa\.me\/972\d+\?text=/.test(soon.href) && decodeURIComponent(soon.href).includes('ל-200 רשומות'), 'the WhatsApp way, with the chosen step', decodeURIComponent(soon.href).slice(0, 110));
    ok(soon.w >= 44 && soon.h >= 44, 'the WhatsApp link is 44px', `${Math.round(soon.w)}×${Math.round(soon.h)}`);
    ok(soon.url === '/events/e1/guests' && popups.length === 0, 'no checkout, no navigation');
    m = await measure(p);
    ok(m.runs.every(r => r.r >= r.need), 'contrast with the "soon" open', m.runs.filter(r => r.r < r.need).map(r => `${r.t} ${r.r}`).join(' · '));
    ok(await noHScroll(p), 'no sideways scroll with the "soon" open');

    // ✕ → gone, and still gone after a reload.
    await p.click('[data-records-notice] button[aria-label="סגירת ההתראה"]');
    await p.waitForTimeout(200);
    ok(await noticeLevel(p) === null, '✕ closes it');
    await p.reload({ waitUntil: 'domcontentloaded' }); await waitForMount(p); await p.waitForTimeout(600);
    ok(await noticeLevel(p) === null, 'still closed after a reload');
    const stored = await p.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), NOTICE_KEY);
    ok(stored?.e1?.allowance === 100 && stored?.e1?.at === 90, 'read back from localStorage: { e1: { allowance: 100, at: 90 } }', JSON.stringify(stored));
    const kept = await p.evaluate((k) => JSON.parse(localStorage.getItem(k)).events[0].guests.length, KEY);
    ok(kept === 90, 'the event itself is untouched by the notice', kept);

    // 95 → the 95% notice, louder ground.
    await seed(p, base, event(92, 3));
    await go(p, base, '/events/e1/guests');
    ok(await noticeLevel(p) === '95', '95 records → the 95% notice (the 90 one was closed)', await noticeLevel(p));
    m = await measure(p);
    ok(m.title === 'השתמשתם ב-95% מהרשומות בחבילה', 'title at 95', m.title);
    ok(m.groundBg === 'rgb(251, 241, 218)', '95%: the warning tint as ground', m.groundBg);
    ok(m.runs.every(r => r.r >= r.need), `contrast on the warning tint, ${m.runs.length} runs`, m.runs.map(r => `${r.t.slice(0, 12)} ${r.r}`).join(' · '));
    ok(m.controls.every(c => c.w >= 44 && c.h >= 44), '44px at 95', JSON.stringify(m.controls));
    ok(await noHScroll(p), 'no sideways scroll at 95');

    // The hub shows it too; closing it there holds on the guests screen.
    await go(p, base, '/events/e1');
    ok(await noticeLevel(p) === '95', 'the event hub shows the 95% notice');
    ok(await noHScroll(p), 'hub: no sideways scroll');
    await p.click('[data-records-notice] button[aria-label="סגירת ההתראה"]');
    await go(p, base, '/events/e1/guests');
    ok(await noticeLevel(p) === null, 'closed on the hub → closed on the guests screen');

    // A different event's close does not leak: a fresh store shows it again.
    await seed(p, base, event(96), false);
    await go(p, base, '/events/e1/guests');
    ok(await noticeLevel(p) === '95', 'with the memory cleared it shows again');
    await p.screenshot({ path: `${ROOT}/qa/shots/records-notice-${label.replace(/\W+/g, '')}.png`, fullPage: false });

    // ── 30.12: the block at 100% (27) ─────────────────────────────────────────
    const stored0 = () => p.evaluate((k) => JSON.parse(localStorage.getItem(k)).events[0].guests, KEY);
    // One seat per row here: a row of two with no companion's name cannot be
    // saved from the edit form at all (its own rule, not the records').
    const single = (n) => { const e = event(n); return { ...e, guests: e.guests.map(g => ({ ...g, count: 1 })) }; };
    await seed(p, base, single(99), false);
    await go(p, base, '/events/e1/guests');
    await p.fill('input[placeholder="שם ושם משפחה"]', 'האורח המאה');
    await p.click('button:has-text("+ הוסיפו אורח")');
    await p.waitForTimeout(700);
    ok((await stored0()).length === 100, '99 → typing adds the 100th (read back from localStorage)', (await stored0()).length);
    ok(await noticeLevel(p) === '100', 'at 100 the block shows', await noticeLevel(p));
    m = await measure(p);
    ok(m.title === 'הגעתם למספר הרשומות בחבילה', 'title at 100', m.title);
    ok(m.body.includes('כדי להוסיף עוד — מגדילים את החבילה') && m.body.includes('כל רשומה ברשימה נספרת, גם מי שלא מגיע'), 'the block\'s words, and the rule', m.body);
    ok(await p.evaluate(() => !document.querySelector('[data-records-notice] button[aria-label="סגירת ההתראה"]')), 'on the guests screen the block has no ✕');
    const blockSteps = await p.evaluate(() => [...document.querySelectorAll('[data-records-notice] [data-step]')].map(b => b.getAttribute('data-step')));
    ok(blockSteps.join(',') === '150,200,300,400', 'the chooser is open at 100', blockSteps.join(','));
    ok(m.runs.every(r => r.r >= r.need), `contrast at 100, ${m.runs.length} runs`, m.runs.filter(r => r.r < r.need).map(r => `${r.t} ${r.r} (${r.ground})`).join(' · ') || m.runs.map(r => `${r.t.slice(0, 10)} ${r.r}`).join(' · '));
    ok(m.controls.every(c => c.w >= 44 && c.h >= 44), '44px at 100', JSON.stringify(m.controls.filter(c => c.w < 44 || c.h < 44)));
    ok(m.undef === 0, 'no class="undefined" at 100');
    ok(await noHScroll(p), 'no sideways scroll at 100');
    await p.click('[data-records-notice] [data-step="300"]');
    await p.waitForTimeout(200);
    const chosen = await p.evaluate(() => ({ pressed: document.querySelector('[data-records-notice] [data-step="300"]').getAttribute('aria-pressed'),
      href: decodeURIComponent(document.querySelector('[data-records-notice] [role="status"] a')?.getAttribute('href') || '') }));
    ok(chosen.pressed === 'true' && chosen.href.includes('ל-300 רשומות') && chosen.href.includes('100 רשומות'), 'choosing 300 → pressed, WhatsApp prefilled with 300', chosen.href.slice(0, 120));
    m = await measure(p);
    ok(m.runs.every(r => r.r >= r.need), 'contrast with a step chosen (the chosen tint)', m.runs.filter(r => r.r < r.need).map(r => `${r.t} ${r.r} (${r.ground})`).join(' · '));
    await p.fill('input[placeholder="שם ושם משפחה"]', 'אחד יותר מדי');
    const addState = await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '+ הוסיפו אורח'); return { dis: b?.disabled, title: b?.getAttribute('title') }; });
    ok(addState.dis === true && addState.title === 'הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה', 'at 100 the add button is shut, with the reason', JSON.stringify(addState));
    await p.press('input[placeholder="שם ושם משפחה"]', 'Enter');
    await p.waitForTimeout(500);
    ok((await stored0()).length === 100, 'Enter at 100 adds nothing (localStorage still 100)');
    // Editing at 100 still saves.
    await p.click('[data-gid="g5"] [data-act="edit"]');
    await p.waitForTimeout(300);
    const editor = p.locator('[role="group"][aria-label^="עריכת אורח"]');
    await editor.locator('input[placeholder="שם ושם משפחה"]').fill('אורח 6 — מתוקן');
    await editor.locator('button:has-text("שמרו שינויים")').click();
    await p.waitForTimeout(700);
    const g5 = (await stored0()).find(g => g.id === 'g5');
    const said = await p.evaluate(() => [...document.querySelectorAll('[role="status"], [role="alert"]')].map(n => n.textContent).join(' | ').slice(0, 200));
    ok(g5?.name === 'אורח 6 — מתוקן' && (await stored0()).length === 100, 'at 100 an edit still saves (localStorage)', `${g5?.name} · editors ${await editor.count()} · ${said}`);

    // A paste of 5 at 98: the first 2 go in, and 3 are said left out.
    await seed(p, base, event(98), false);
    await go(p, base, '/events/e1/guests');
    await p.click('button:has-text("להדביק רשימה שכבר יש לכם")');
    await p.fill('textarea[aria-label="הדביקו כאן את רשימת השמות"]', 'אבי אבן\nנוי בר\nשי גל\nדן רז\nליה טל');
    await p.click('button:has-text("לפני ההוספה")');
    await p.waitForTimeout(300);
    ok(await p.evaluate(() => document.body.textContent.includes('יש מקום לעוד 2 רשומות בחבילה, ולכן ייכנסו רק 2 הראשונות')), 'the review says only 2 will go in');
    await p.click('button:has-text("הוסיפו 5 אורחים")');
    await p.waitForTimeout(700);
    const afterPaste = await stored0();
    ok(afterPaste.length === 100 && afterPaste.slice(98).map(g => g.name).join(',') === 'אבי אבן,נוי בר', 'paste at 98 → the first 2 added (localStorage)', afterPaste.slice(98).map(g => g.name).join(','));
    const toastText = await p.evaluate(() => [...document.querySelectorAll('[role="status"], [role="alert"]')].map(n => n.textContent).join(' | '));
    ok(/3 לא נוספו — הגעתם למספר הרשומות בחבילה/.test(toastText), 'the toast says 3 were left out', toastText.slice(0, 160));
    ok(await noHScroll(p), 'no sideways scroll after the paste');
    await p.screenshot({ path: `${ROOT}/qa/shots/records-block-${label.replace(/\W+/g, '')}.png`, fullPage: false });

    // The hub: the 100% notice closes, on this device.
    await go(p, base, '/events/e1');
    ok(await noticeLevel(p) === '100', 'the hub shows the 100% notice');
    await p.click('[data-records-notice] button[aria-label="סגירת ההתראה"]');
    await p.reload({ waitUntil: 'domcontentloaded' }); await waitForMount(p); await p.waitForTimeout(600);
    ok(await noticeLevel(p) === null, 'closed on the hub, still closed after a reload');
    const st100 = await p.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), NOTICE_KEY);
    ok(st100?.e1?.allowance === 100 && st100?.e1?.at === 100, 'read back: { e1: { allowance: 100, at: 100 } }', JSON.stringify(st100));
    await go(p, base, '/events/e1/guests');
    ok(await noticeLevel(p) === '100', '…while the guests screen still shows the block (adding is shut there)');

    // Past the package: 120 of 100.
    await seed(p, base, event(120), false);
    await go(p, base, '/events/e1/guests');
    ok(await noticeLevel(p) === 'over', '120 of 100 → "over"', await noticeLevel(p));
    m = await measure(p);
    ok(m.title === 'עברתם את מספר הרשומות בחבילה', 'title past 100', m.title);
    ok(m.runs.every(r => r.r >= r.need), 'contrast past 100', m.runs.filter(r => r.r < r.need).map(r => `${r.t} ${r.r}`).join(' · '));

    // Review of 30.12 #5: rows this device let go when the cloud was full
    // (two managers at 100%) are named on the guests screen until closed.
    await seed(p, base, event(100), false);
    await p.evaluate(() => localStorage.setItem('unica_unsaved_rows_v1', JSON.stringify({ e1: [
      { id: 'u1', name: 'רונית לוי', phone: '050-1234567', count: 2 }, { id: 'u2', name: 'משה כהן', count: 1 }] })));
    await go(p, base, '/events/e1/guests');
    const un = await p.evaluate(() => document.querySelector('[data-unsaved-rows]')?.getAttribute('data-unsaved-rows') ?? null);
    ok(un === '2', 'the unsaved rows notice is shown, with 2 rows', un);
    m = await measure(p, '[data-unsaved-rows]');
    ok(m.title === 'לא נשמרו — אין מקום בחבילה', 'its title', m.title);
    ok(await p.evaluate(() => /רונית לוי/.test(document.querySelector('[data-unsaved-rows]').textContent) && /משה כהן/.test(document.querySelector('[data-unsaved-rows]').textContent)), 'it names both rows');
    ok(m.runs.every(r => r.r >= r.need), `contrast on the real ground, ${m.runs.length} runs`, m.runs.filter(r => r.r < r.need).map(r => `${r.t} ${r.r}`).join(' · ') || m.runs.map(r => `${r.t.slice(0, 10)} ${r.r}`).join(' · '));
    ok(m.controls.every(c => c.h >= 44 && c.w >= 44), 'its button is 44px', JSON.stringify(m.controls));
    ok(m.undef === 0, 'no class="undefined"');
    ok(await noHScroll(p), 'no sideways scroll with the notice');
    await p.click('[data-unsaved-rows] button:has-text("הבנתי, אפשר להסתיר")');
    await p.waitForTimeout(200);
    ok(await p.evaluate(() => !document.querySelector('[data-unsaved-rows]') && !JSON.parse(localStorage.getItem('unica_unsaved_rows_v1') || '{}').e1),
      'closed → gone, and cleared from localStorage');

    ok(errs.length === 0, 'no console errors', errs.join(' | '));
    await ctx.close();
  }
} finally {
  await browser.close();
  stop();
}
console.log(`\n${fails ? `${fails} FAILED` : 'ALL PASSED'} — ${passes} checks`);
process.exit(fails ? 1 : 0);
