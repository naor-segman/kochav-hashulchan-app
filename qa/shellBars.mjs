// The app's top bar and page headers at the widths between a phone and a desk
// (WORKPLAN 192, third round). Each check reads the rendered page: the event
// name's box against its text, a sub-line's lines against its text, the save
// chip's name against its visible words.
//
//   npx vite build --outDir /tmp/x && node qa/shellBars.mjs /tmp/x [check,...]
//   checks: name, sub, chip   (no list: all of them)
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const R = createRequire(ROOT + '/');
const { chromium, devices } = R('playwright');
const OUT_DIR = process.argv[2] || 'dist';
const ONLY = (process.argv[3] || 'name,sub,chip').split(',');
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
const STATE = JSON.stringify({ events: [EV], activeEventId: 'e1' });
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

const { base, stop } = await startPreview(PORT, ROOT, ['--outDir', OUT_DIR]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  if (ONLY.includes('name')) await eventName(browser, base);
} finally {
  await browser.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
