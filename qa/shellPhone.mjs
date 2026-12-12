// The app shell, the dashboard and the event map on a real phone and a desktop
// (audit 192, the "shell" group: owner on his iPhone, "כל הממשק בטלפון לא כזה
// נוח"). Every check measures the page — positions from getBoundingClientRect,
// what a finger lands on from elementFromPoint, the URL after a tap, the value
// read back out of localStorage — never the code that wrote it.
//
//   npm run build && node qa/shellPhone.mjs
//   QA_DIST=<outDir> node qa/shellPhone.mjs        (a build in another folder)
//   node qa/shellPhone.mjs dashboard nav            (only some sections)
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

const PORT = Number(process.env.QA_PORT || 5371);
const ONLY = process.argv.slice(2);
const want = (s) => ONLY.length === 0 || ONLY.includes(s);

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

// ── Seed: a wedding with 220 rows / 30 tables, and two empty events ──────────
const NAMES = ['מאיה', 'דן', 'רון', 'טל', 'נוי', 'אורי', 'שירה', 'יואב', 'ליה', 'עומר'];
const FAM = ['כהן', 'לוי', 'ביטון', 'עמר', 'שגב', 'בר', 'פרץ', 'אזולאי'];
function wedding() {
  const tables = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, name: `שולחן ${i + 1}`, capacity: i % 3 ? 10 : 12, shape: i % 3 ? 'round' : 'rect' }));
  const guests = Array.from({ length: 220 }, (_, i) => ({
    id: `g${i}`, name: `${NAMES[i % 10]} ${FAM[i % 8]} ${i}`, count: 1 + (i % 3), side: i % 2 ? 'bride' : 'groom',
    group: 'חברים', phone: '', rsvp: i % 4 === 0 ? 'declined' : i % 2 ? 'confirmed' : 'pending', companions: [], notes: '',
  }));
  const seating = {};
  guests.slice(0, 120).forEach((g, i) => { if (g.rsvp !== 'declined') seating[g.id] = `t${i % 30}`; });
  return { id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-10', venue: 'אולם הגן',
    brideName: 'דנה', groomName: 'יוסי', guests, tables, seating, constraints: [], createdAt: 1, updatedAt: 1 };
}
const SEED = JSON.stringify({ events: [wedding(),
  { id: 'e2', name: 'בר המצווה של איתי', type: 'בר מצווה', date: '2027-03-01', guests: [], tables: [], seating: {}, constraints: [], createdAt: 2, updatedAt: 2 },
  { id: 'e3', name: 'כנס החברה', type: 'אירוע עסקי', date: '2027-01-15', guests: [], tables: [], seating: {}, constraints: [], createdAt: 3, updatedAt: 3 },
], activeEventId: 'e1' });
const TOURS_SEEN = JSON.stringify(Object.fromEntries(['start', 'dashboard', 'hub', 'guests', 'seating', 'setup', 'tables', 'constraints',
  'rsvps', 'collab', 'tasks', 'costs', 'quotes', 'vendors', 'announce', 'site', 'share', 'messages', 'entrance', 'nametags', 'album', 'floorplan', 'account'].map(k => [k, 1])));

const VIEWS = {
  iphone: { ...devices['iPhone 13'] },
  small: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  land: { ...devices['iPhone 13 landscape'] },
  desk: { viewport: { width: 1440, height: 900 } },
};

const extra = process.env.QA_DIST ? ['--outDir', process.env.QA_DIST] : [];
const { base, stop } = await startPreview(PORT, undefined, extra);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

async function page(view, { seed = SEED, nudgeDismissed = true } = {}) {
  const ctx = await b.newContext({ ...VIEWS[view], locale: 'he-IL', serviceWorkers: 'block' });
  await ctx.addInitScript(({ seed, tours, nudgeDismissed }) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1');
    if (seed) localStorage.setItem('kochav_hashulchan_v1', seed);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem('kochav_tour_v1', tours);
    if (nudgeDismissed) sessionStorage.setItem('save_nudge_dismissed', '1');
  }, { seed, tours: TOURS_SEEN, nudgeDismissed });
  const p = await ctx.newPage();
  p.on('pageerror', e => { fails++; console.log('  FAIL page error: ' + e.message); });
  return p;
}
const go = async (p, path) => { await p.goto(base + path, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(900); };
const vh = (p) => p.evaluate(() => innerHeight);
/** What a finger at the centre of `sel` lands on, as its text. */
const landsOn = (p, sel) => p.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return { found: false };
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { found: true, top: Math.round(r.top), bottom: Math.round(r.bottom), mine: !!hit && (hit === el || el.contains(hit)), hit: (hit?.textContent || '').trim().slice(0, 30) };
}, sel);

try {
  // ── Dashboard ──────────────────────────────────────────────────────────────
  if (want('dashboard')) {
    console.log('── dashboard (SS-04, AV-21, G4-04)');
    for (const view of ['iphone', 'small']) {
      const p = await page(view);
      await go(p, '/app');
      const h = await vh(p);
      // The first card on the page (the nearest event leads: e3, 15.1.2027).
      const name = await p.evaluate(() => {
        const btn = document.querySelector('[data-tour="dashboard.event"] [class*="_eventName_"]');
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), mine: hit === btn || btn.contains(hit) };
      });
      ok(!!name && name.bottom <= h, `${view}: the first event's name is on the first screen`, name ? `name ${name.top}–${name.bottom} of ${h}` : 'no name button');
      ok(!!name?.mine, `${view}: a tap on the name lands on it`);
      const openBtn = await landsOn(p, '[data-tour="dashboard.actions"] button');
      ok(openBtn.found && openBtn.bottom <= h && openBtn.mine, `${view}: its "פתחו לניהול" is on the first screen and tappable`, `${openBtn.top}–${openBtn.bottom}, lands on "${openBtn.hit}"`);
      // The card-wide layer must not swallow the card's own buttons.
      for (const sel of ['[data-tour="dashboard.delete"]', '[data-tour="dashboard.actions"] button:nth-child(2)']) {
        await p.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: 'center', behavior: 'instant' }), sel);
        const r = await landsOn(p, sel);
        ok(r.mine, `${view}: ${sel} is still its own button`, `lands on "${r.hit}"`);
      }
      await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      // Somewhere in the card body that is not a button: the meta line.
      const meta = await p.evaluate(() => {
        const card = document.querySelector('[data-tour="dashboard.event"]');
        const r = card.getBoundingClientRect();
        // Below the name, above the buttons: the date line.
        const m = card.querySelector('[class*="_eventName_"]').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: m.bottom + 14 };
      });
      await p.mouse.click(meta.x, meta.y);
      await p.waitForTimeout(500);
      ok(/\/events\/e3$/.test(new URL(p.url()).pathname), `${view}: a tap on the card body opens that event`, new URL(p.url()).pathname);
      await p.context().close();
    }
    const d = await page('desk');
    await go(d, '/app');
    const geo = await d.evaluate(() => {
      const head = document.querySelector('section h2').getBoundingClientRect();
      const cards = [...document.querySelectorAll('[data-tour="dashboard.event"]')].map(c => c.getBoundingClientRect());
      return { head: [Math.round(head.left), Math.round(head.right)],
               right: Math.round(Math.max(...cards.map(c => c.right))), left: Math.round(Math.min(...cards.map(c => c.left))) };
    });
    ok(Math.abs(geo.right - geo.head[1]) <= 2, 'desktop: the cards line up with the list heading on the start edge', `heading ${geo.head.join('–')}, cards ${geo.left}–${geo.right}`);
    ok(geo.left >= geo.head[0] - 2, 'desktop: and stay inside it');
    const firstOpen = await landsOn(d, '[data-tour="dashboard.actions"] button');
    ok(firstOpen.found && firstOpen.bottom <= 900, 'desktop: the first "פתחו לניהול" is on the first screen', `${firstOpen.top}–${firstOpen.bottom}`);
    await d.context().close();
  }
  // ── Back after tapping the tab you are on (SS-07) ─────────────────────────
  if (want('nav')) {
    console.log('── nav: the current tab is not a step in history (SS-07)');
    for (const view of ['iphone', 'desk']) {
      const p = await page(view);
      await go(p, '/events/e1');
      const len0 = await p.evaluate(() => history.length);
      const area = p.locator('nav[data-tour="shell.areas"] button', { hasText: 'ההכנות' });
      await area.click(); await p.waitForTimeout(500);
      const at = new URL(p.url()).pathname;
      // Tap the open screen's own rail item, then its area tab again.
      await p.locator('nav[data-tour="shell.steps"] button[data-nav="tasks"]').click(); await p.waitForTimeout(300);
      await area.click(); await p.waitForTimeout(300);
      const len1 = await p.evaluate(() => history.length);
      ok(len1 - len0 === 1, `${view}: one entry for one screen`, `history grew by ${len1 - len0}, at ${at}`);
      await p.goBack(); await p.waitForTimeout(500);
      ok(new URL(p.url()).pathname === '/events/e1', `${view}: one Back leaves the screen`, new URL(p.url()).pathname);
      await p.context().close();
    }
    console.log('── nav: a link to an event this device does not hold (SS-11)');
    const p = await page('iphone');
    await go(p, '/events/zzz/guests');
    await p.waitForTimeout(600);
    const note = await p.evaluate(() => {
      const s = document.querySelector('main [role="status"]');
      if (!s) return null;
      const r = s.getBoundingClientRect();
      return { text: s.textContent.trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), login: !!s.querySelector('a[href="/login"]') };
    });
    ok(new URL(p.url()).pathname === '/app', 'lands on the event list', new URL(p.url()).pathname);
    ok(!!note && /לא נמצא/.test(note.text), 'and says the event was not found here', note ? note.text.slice(0, 60) : 'no status');
    ok(!!note && note.bottom <= await vh(p), 'on the first screen', note ? `${note.top}–${note.bottom}` : '');
    ok(!!note?.login, 'signed out: with a way to sign in');
    await p.context().close();
  }
} finally {
  await b.close();
  stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
