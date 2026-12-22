// The app's top bar and page headers at the widths between a phone and a desk
// (WORKPLAN 192, third round). Each check reads the rendered page: the event
// name's box against its text, a sub-line's lines against its text, the save
// chip's name against its visible words.
//
//   npx vite build --outDir /tmp/x && node qa/shellBars.mjs /tmp/x [check,...]
//   checks: name, sub, chip, outline   (no list: all of them)
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const R = createRequire(ROOT + '/');
const { chromium, devices } = R('playwright');
const OUT_DIR = process.argv[2] || 'dist';
const ONLY = (process.argv[3] || 'name,sub,chip,outline').split(',');
const PORT = Number(process.env.PORT || 5518);

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const guests = Array.from({ length: 40 }, (_, i) => ({
  id: 'g' + i, name: 'אורח ' + (i + 1), side: i % 2 ? 'groom' : 'bride', group: 'חברים', count: 1 + (i % 3), rsvp: 'pending',
}));
const EV = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests, tables: [], seating: {}, constraints: [], tokens: {}, createdAt: 1, updatedAt: 1,
};
const STATE = JSON.stringify({ events: [EV, {
  ...EV, id: 'e2', name: 'האירוע עם השולחנות',
  tables: Array.from({ length: 6 }, (_, i) => ({ id: 't' + i, name: 'שולחן ' + (i + 1), capacity: 10 })),
  seating: Object.fromEntries(guests.slice(0, 20).map((g, i) => [g.id, 't' + (i % 6)])),
}], activeEventId: 'e1' });
const SCREENS = 'start dashboard hub guests seating setup tables constraints rsvps collab costs tasks quotes vendors announce site share messages entrance nametags album floorplan'.split(' ');

async function context(browser, opts) {
  const c = await browser.newContext({ ...opts, locale: 'he-IL', serviceWorkers: 'block' });
  await c.addInitScript(({ s, all }) => {
    if (sessionStorage.getItem('__v')) return;
    sessionStorage.setItem('__v', '1');
    localStorage.setItem('kochav_hashulchan_v1', s);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem('kochav_tour_v1', JSON.stringify(Object.fromEntries(all.map(k => [k, 1]))));
  }, { s: STATE, all: SCREENS });
  return c;
}
const at = (w, h, touch = true) => ({ viewport: { width: w, height: h }, isMobile: touch, hasTouch: touch, deviceScaleFactor: 2 });
const hscroll = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x; });

// ── name: the event's name is whole on the bar, signed out, 320 to 1440 ────
async function eventName(browser, base) {
  const views = [['320', at(320, 568)], ['390', at(390, 664)], ['500', at(500, 800)], ['540', at(540, 800)],
    ['600', at(600, 800)], ['640', at(640, 800)], ['700', at(700, 800)], ['760', at(760, 800)],
    ['iPhone SE on its side', devices['iPhone SE landscape']], ['1024', at(1024, 768, false)], ['1440', at(1440, 900, false)]];
  for (const [label, opts] of views) {
    const c = await context(browser, opts);
    const p = await c.newPage();
    for (const path of ['/events/e1', '/events/e1/guests']) {
      await p.goto(base + path); await sleep(900);
      const r = await p.evaluate(() => {
        const el = document.querySelector('header [class*="bcCurrentText"]') || document.querySelector('header [class*="bcCurrent"]');
        return el && { cw: el.clientWidth, sw: el.scrollWidth, ch: el.clientHeight, sh: el.scrollHeight };
      });
      ok(r && r.cw > 0 && r.sw <= r.cw + 1 && r.sh <= r.ch + 1, `[${label}] ${path}: the event's name is whole on the bar`, JSON.stringify(r));
      const hs = await hscroll(p);
      ok(hs === 0, `[${label}] ${path}: no sideways scroll`, String(hs));
    }
    await c.close();
  }
}

// ── sub: a page explanation cut short can be opened whole ("עוד") ──────────
async function subLine(browser, base) {
  const views = [['iPhone 13 on its side', devices['iPhone 13 landscape']], ['360x640', at(360, 640)], ['iPhone 13', devices['iPhone 13']], ['1440', at(1440, 900, false)]];
  for (const [label, opts] of views) {
    const c = await context(browser, opts);
    const p = await c.newPage();
    for (const scr of ['guests', 'collab', 'quotes', 'site', 'setup']) {
      await p.goto(base + '/events/e1/' + scr); await sleep(900);
      const m = () => p.evaluate(() => {
        const el = document.querySelector('[data-tour="page.head"] p');
        if (!el) return null;
        const more = el.parentElement.querySelector('button[aria-controls]');
        let hit = null;
        if (more) { const r = more.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); hit = !!h && more.contains(h); }
        return { cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1, more: more?.textContent, hit, expanded: more?.getAttribute('aria-expanded') };
      });
      const r0 = await m();
      if (!r0) continue;
      if (!r0.cut) { ok(!r0.more, `[${label}] /${scr}: the explanation is whole, no "עוד"`, JSON.stringify(r0)); continue; }
      ok(r0.more === 'עוד' && r0.hit, `[${label}] /${scr}: the explanation is cut, and "עוד" is there under a finger`, JSON.stringify(r0));
      if (r0.more !== 'עוד') continue;
      await p.locator('[data-tour="page.head"] button[aria-controls]').click(); await sleep(300);
      const r1 = await m();
      ok(!r1.cut && r1.expanded === 'true' && r1.more === 'פחות', `[${label}] /${scr}: after "עוד" the whole explanation shows`, JSON.stringify(r1));
      await p.locator('[data-tour="page.head"] button[aria-controls]').click(); await sleep(300);
    }
    const hs = await hscroll(p);
    ok(hs === 0, `[${label}] no sideways scroll`, String(hs));
    await c.close();
  }
}

// ── chip: the save chip's name opens with the words it shows (WCAG 2.5.3) ──
async function chip(browser, base) {
  for (const [label, opts] of [['1440', at(1440, 900, false)], ['1024', at(1024, 768, false)], ['390', at(390, 664)]]) {
    const c = await context(browser, opts);
    const p = await c.newPage();
    await p.goto(base + '/events/e1/guests'); await sleep(900);
    const r = await p.evaluate(() => {
      const b = document.querySelector('header [data-save]');
      return b && { shown: b.innerText.trim(), name: b.getAttribute('aria-label') };
    });
    ok(r && r.name && (r.shown === '' || r.name.replace(/[.…]/g, '').startsWith(r.shown.replace(/[.…]/g, '').trim())), `[${label}] the save chip's name opens with what it shows`, JSON.stringify(r));
    await c.close();
  }
}

// ── outline: seating and tables have section headings; the tables view says which is on (AV-07, AV-09)
async function outline(browser, base) {
  for (const [label, opts] of [['1440', at(1440, 900, false)], ['iPhone 13', devices['iPhone 13']]]) {
    const c = await context(browser, opts);
    const p = await c.newPage();
    const heads = () => p.evaluate(() => [...document.querySelectorAll('main h2, main [role="heading"][aria-level="2"]')]
      .filter(h => !h.closest('button,label,a,p')).map(h => h.textContent.trim()));
    await p.goto(base + '/events/e2/seating'); await sleep(1200);
    const sh = await heads();
    ok(sh.some(t => /ממתינים לשיבוץ/.test(t)) && sh.some(t => /השולחנות שלי/.test(t)), `[${label}] /seating: its sections are headings`, sh.join(' | '));
    await p.goto(base + '/events/e2/tables'); await sleep(1200);
    // 195.3: two views — the sketch is part of the hall.
    for (const tab of ['האולם', 'רשימת שולחנות']) {
      await p.locator('[data-tour="tables.tabs"] button', { hasText: tab }).click(); await sleep(600);
      const th = await heads();
      const pressed = await p.evaluate(() => [...document.querySelectorAll('[data-tour="tables.tabs"] button')].map(b => `${b.textContent.trim()}=${b.getAttribute('aria-pressed')}`));
      ok(th.length > 0, `[${label}] /tables "${tab}": at least one section heading`, th.join(' | '));
      ok(pressed.filter(x => x.endsWith('=true')).length === 1 && pressed.find(x => x.startsWith(tab))?.endsWith('=true'),
        `[${label}] /tables "${tab}": the view on is the one pressed`, pressed.join(' '));
    }
    await c.close();
  }
}

const { base, stop } = await startPreview(PORT, ROOT, ['--outDir', OUT_DIR]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  if (ONLY.includes('name')) await eventName(browser, base);
  if (ONLY.includes('sub')) await subLine(browser, base);
  if (ONLY.includes('chip')) await chip(browser, base);
  if (ONLY.includes('outline')) await outline(browser, base);
} finally {
  await browser.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
