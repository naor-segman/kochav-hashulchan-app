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
  tiny: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  land: { ...devices['iPhone 13 landscape'] },
  pixel: { ...devices['Pixel 5'] },
  desk: { viewport: { width: 1440, height: 900 } },
};

const extra = process.env.QA_DIST ? ['--outDir', process.env.QA_DIST] : [];
const { base, stop } = await startPreview(PORT, undefined, extra);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

async function page(view, { seed = SEED, nudgeDismissed = true, reducedMotion } = {}) {
  const ctx = await b.newContext({ ...VIEWS[view], locale: 'he-IL', serviceWorkers: 'block', ...(reducedMotion ? { reducedMotion } : {}) });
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
// Sideways overflow, the RTL way (CLAUDE.md): scroll far to the negative side
// and see whether the page moved. Never scrollWidth.
const sideways = (p) => p.evaluate(() => {
  window.scrollTo({ left: -1e5, behavior: 'instant' });
  const x = window.scrollX;
  window.scrollTo({ left: 0, behavior: 'instant' });
  return x;
});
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
    // A finger 20px above or below the link's middle still lands on it: a
    // 44px target, not the 18px text line (192 SS-11 follow-up).
    const reach = await p.evaluate(() => {
      const a = document.querySelector('main [role="status"] a[href="/login"]');
      if (!a) return null;
      const r = a.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const on = (dy) => { const h = document.elementFromPoint(x, y + dy); return !!h && (h === a || a.contains(h)); };
      return { h: Math.round(r.height), up: on(-20), down: on(20) };
    });
    ok(!!reach && reach.up && reach.down, 'its sign-in link is a 44px target', JSON.stringify(reach));
    // History state survives a reload: the note must not.
    await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForTimeout(900);
    const again = await p.evaluate(() => /האירוע שבקישור לא נמצא/.test(document.querySelector('main')?.textContent || ''));
    ok(!again, 'a reload of the list does not say it again');
    await p.context().close();
  }
  // ── The phone header (SS-08, M-12, AV-15, M-19, SY-08, SY-05/M-01) ────────
  if (want('header')) {
    console.log('── header: which event, signed out, save state');
    let arrowPath = null;
    for (const view of ['iphone', 'small', 'tiny']) {
      const p = await page(view);
      await go(p, '/events/e1/guests');
      ok(await sideways(p) === 0, `${view}: no sideways scroll on an event screen`);
      const name = await p.evaluate(() => {
        const el = document.querySelector('header [class*="_bcCurrentText_"], header [class*="_bcCurrent_"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        // Fully shown: nothing clipped by the ellipsis or the two-line clamp.
        return { text: el.textContent, w: Math.round(r.width), clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
      });
      ok(!!name && !name.clipped, `${view}: the event's whole name is in the header`, name ? `${name.text} in ${name.w}px${name.clipped ? ', CLIPPED' : ''}` : 'no name');
      const login = await landsOn(p, 'header a[href="/login"]');
      ok(login.found && login.mine, `${view}: signed out, the header has "כניסה"`, login.found ? `lands on "${login.hit}"` : 'no login link');
      const chip = await p.evaluate(() => {
        const el = document.querySelector('header [data-save]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { key: el.dataset.save, label: el.getAttribute('aria-label'), w: Math.round(r.width), shown: getComputedStyle(el).display !== 'none' && r.width > 0 };
      });
      ok(!!chip?.shown, `${view}: the save state is on the phone`, chip ? `${chip.key}, ${chip.w}px: ${chip.label?.slice(0, 40)}` : 'none');
      ok(chip?.key === 'device', `${view}: signed out it says "only in this browser"`);
      const chipHit = await landsOn(p, 'header [data-save]');
      ok(chipHit.mine, `${view}: and a finger lands on it`);
      for (const path of ['/events/e1', '/events/e1/setup']) {
        await go(p, path);
        ok(await p.locator('header [data-save]').count() === 1, `${view}: ${path.split('/').pop() === 'e1' ? 'hub' : 'setup'} shows it too`);
      }
      arrowPath ??= await p.evaluate(() => document.querySelector('header [class*="_bcBack_"] svg path')?.getAttribute('d'));
      await go(p, '/app');
      const home = await p.evaluate(() => {
        const a = document.querySelector('header a[href="/home"]');
        return a && { name: a.getAttribute('aria-label') || a.textContent.trim(), d: a.querySelector('svg path')?.getAttribute('d') };
      });
      ok(!!home && /עמוד הבית/.test(home.name), `${view}: /app's way out says "עמוד הבית"`);
      ok(!!home && home.d !== arrowPath, `${view}: and is not the back arrow the event screens use`);
      ok(await sideways(p) === 0, `${view}: no sideways scroll on /app`);
      await p.context().close();
    }
  }
  // ── The work starts higher on a phone (M-03, M-20) ───────────────────────
  if (want('fold')) {
    console.log('── fold: chrome above the first control');
    const FIRST = { setup: 'main input', constraints: 'main input', tables: 'main button[aria-label^="שולחן 1,"]' };
    for (const view of ['iphone', 'small']) {
      const p = await page(view);
      for (const [screen, sel] of Object.entries(FIRST)) {
        await go(p, '/events/e1/' + screen);
        const m = await p.evaluate((sel) => {
          const main = document.querySelector('main');
          const t = [...main.querySelectorAll(sel)].find(e => e.getBoundingClientRect().height > 0);
          const r = t?.getBoundingClientRect();
          return { main: Math.round(main.getBoundingClientRect().top), top: r ? Math.round(r.top) : null, bottom: r ? Math.round(r.bottom) : null,
                   bar: Math.round(document.querySelector('header').getBoundingClientRect().height),
                   guide: [...main.querySelectorAll('[class*="_stepGuide_"]')].filter(e => e.getBoundingClientRect().height > 0).length };
        }, sel);
        const h = await vh(p);
        if (screen === 'setup') {
          ok(m.bar <= 52, `${view}: the top bar is 52px or less`, `${m.bar}px`);
          ok(m.main <= 150, `${view}: the page starts under 150px of chrome`, `main at ${m.main}`);
        }
        ok(m.guide === 0, `${view}/${screen}: no "שלב N מתוך 5" box repeating the rail`);
        ok(m.bottom !== null && m.bottom <= h, `${view}/${screen}: the first control is on the first screen`, `${m.top}–${m.bottom} of ${h}`);
      }
      await p.context().close();
    }
    // The save nudge, signed out after real work: one line, not a card.
    const n = await page('iphone', { nudgeDismissed: false });
    await go(n, '/events/e1/setup');
    const nudge = await n.evaluate(() => {
      const r = document.querySelector('[role="region"][aria-label="שמירת העבודה"]')?.getBoundingClientRect();
      return r && Math.round(r.height);
    });
    ok(!!nudge && nudge <= 90, 'iphone: the save nudge is at most 90px tall', `${nudge}px (was 133)`);
    await n.context().close();
    // A phone on its side.
    const l = await page('land');
    await go(l, '/events/e1/setup');
    const land = await l.evaluate(() => {
      const hb = document.querySelector('header').getBoundingClientRect();
      const main = document.querySelector('main').getBoundingClientRect();
      window.scrollTo({ top: 200, behavior: 'instant' });
      const after = document.querySelector('header').getBoundingClientRect().top;
      window.scrollTo({ top: 0, behavior: 'instant' });
      return { bar: Math.round(hb.height), main: Math.round(main.top), barTopAfterScroll: Math.round(after),
               logo: [...document.querySelectorAll('header button svg')].length };
    });
    ok(land.bar <= 52, 'landscape: the top bar is the phone one', `${land.bar}px`);
    ok(land.barTopAfterScroll < 0, 'landscape: it scrolls away with the page', `top ${land.barTopAfterScroll} after 200px`);
    ok(land.main <= 150, 'landscape: the page starts under 150px of chrome', `main at ${land.main} of 342 (was 233 / 154)`);
    // The form's first field whole on the first screen, and a finger on it
    // lands on it (M-20: it started at 339 of 342).
    const first = await landsOn(l, 'main input:not([type="hidden"])');
    const lvh = await vh(l);
    ok(first.found && first.bottom <= lvh && first.mine, 'landscape: the first field is whole on the first screen', `${first.top}–${first.bottom} of ${lvh}`);
    const sub = await l.evaluate(() => {
      const t = document.querySelector('main h1').getBoundingClientRect(), s = document.querySelector('main h1 + p, main h1 + * > p')?.getBoundingClientRect();  // since 192 r3 the sub sits in a wrapper with its "עוד"
      return s ? { same: Math.abs(s.top - t.top) < t.height, w: Math.round(s.width) } : null;
    });
    ok(!!sub && sub.same && sub.w > 100, 'landscape: the explanation shares the title\'s line', JSON.stringify(sub));
    await l.context().close();
    // Desktop is left as it was.
    const d = await page('desk');
    await go(d, '/events/e1/setup');
    const desk = await d.evaluate(() => ({ bar: Math.round(document.querySelector('header').getBoundingClientRect().height),
      guide: [...document.querySelectorAll('main [class*="_stepGuide_"]')].filter(e => e.getBoundingClientRect().height > 0).length }));
    ok(desk.bar === 62 && desk.guide === 1, 'desktop: the 62px bar and the step box are unchanged', JSON.stringify(desk));
    await d.context().close();
  }

  // ── Saving the details form with no name, on a phone (SS-05) ─────────────
  if (want('setup')) {
    console.log('── setup: the name field and its error clear of the save bar');
    for (const view of ['iphone', 'small', 'pixel']) {
      const p = await page(view);
      await go(p, '/events/e1/setup');
      const onLoad = await landsOn(p, 'main input');
      ok(onLoad.mine, `${view}: on load a tap on the name field reaches it`, `${onLoad.top}–${onLoad.bottom}, lands on "${onLoad.hit}"`);
      await p.locator('main input').first().fill('');
      await p.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
      await p.locator('[data-sticky-actions] button').nth(1).click();
      await p.waitForTimeout(700);
      const r = await p.evaluate(() => {
        const inp = document.activeElement;
        const bar = document.querySelector('[data-sticky-actions]').getBoundingClientRect();
        const err = [...document.querySelectorAll('main *')].find(e => e.children.length === 0 && /יש להזין שם לאירוע/.test(e.textContent));
        const ir = inp.getBoundingClientRect(), er = err?.getBoundingClientRect();
        return { focused: inp.tagName, input: [Math.round(ir.top), Math.round(ir.bottom)], bar: Math.round(bar.top), err: er ? [Math.round(er.top), Math.round(er.bottom)] : null };
      });
      ok(r.focused === 'INPUT' && r.input[0] >= 52 && r.input[1] <= r.bar, `${view}: the empty name field is focused, clear of both bars`, `input ${r.input.join('–')}, save bar at ${r.bar}`);
      ok(!!r.err && r.err[1] <= r.bar, `${view}: and its error is on screen above the save bar`, r.err ? `error ${r.err.join('–')}` : 'no error');
      await p.context().close();
    }
  }

  // ── Keyboard focus clear of the sticky bars (AV-06) ──────────────────────
  if (want('focus')) {
    console.log('── focus: Shift+Tab up a long list never lands under the bars');
    // Reduced motion: reset.css scrolls smoothly otherwise, and a measurement
    // taken mid-glide would describe the animation, not where focus lands.
    const p = await page('desk', { reducedMotion: 'reduce' });
    await go(p, '/events/e1/guests');
    await p.evaluate(() => {
      const all = [...document.querySelectorAll('main button, main input, main a[href], main select')].filter(e => e.getBoundingClientRect().height > 0);
      all[all.length - 1].focus();
    });
    let covered = 0, n = 0, example = '';
    for (let i = 0; i < 40; i++) {
      await p.keyboard.press('Shift+Tab'); await p.waitForTimeout(40);
      const r = await p.evaluate(() => {
        const el = document.activeElement;
        if (!el?.closest('main')) return null;
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return { mine: !!hit && (hit === el || el.contains(hit) || hit.contains(el)), top: Math.round(b.top), what: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24) };
      });
      if (!r) continue;
      n++;
      if (!r.mine) { covered++; example ||= `${r.what} at ${r.top}`; }
    }
    ok(n >= 30 && covered === 0, 'desktop guests: no focused control is covered by the header', `${covered} of ${n} covered${example ? ' — ' + example : ''}`);
    await p.context().close();
  }
  // ── Forced colours: choices and meters still show (AV-18) ────────────────
  if (want('forced')) {
    console.log('── forced colours (Windows high contrast)');
    const p = await page('desk');
    await p.emulateMedia({ forcedColors: 'active' });
    await go(p, '/events/e1/tables');
    const meter = await p.evaluate(() => {
      const fill = document.querySelector('[data-tour="tables.meter"] [aria-hidden="true"] > [style*="width"]');
      if (!fill) return null;
      const cs = getComputedStyle(fill);
      return { bg: cs.backgroundColor, w: Math.round(fill.getBoundingClientRect().width), frame: getComputedStyle(fill.parentElement).borderTopStyle };
    });
    ok(!!meter && meter.w > 0 && !/rgba\(0, 0, 0, 0\)|transparent/.test(meter.bg) && meter.frame === 'solid',
      'tables: the capacity bar is drawn', meter ? `fill ${meter.bg}, ${meter.w}px, frame ${meter.frame}` : 'no bar');
    await go(p, '/events/e1/guests');
    const cards = await p.evaluate(() => {
      const on = document.querySelector('main [aria-pressed="true"]');
      const off = document.querySelector('main [aria-pressed="false"]');
      const o = (el) => el && getComputedStyle(el).outlineStyle;
      return { on: o(on), off: o(off) };
    });
    ok(cards.on === 'solid' && cards.off !== 'solid', 'guests: the chosen way of adding stands out from the others', JSON.stringify(cards));
    const step = await p.evaluate(() => {
      const el = document.querySelector('nav [aria-current="step"][data-nav]');
      return el ? getComputedStyle(el).outlineStyle : 'no aria-current on the rail';
    });
    ok(step === 'solid', 'the current rail item is outlined', step);
    await p.context().close();
  }
  // ── dir="ltr" fields are left-to-right (M-08) ────────────────────────────
  // (The sign-in pages need a configured Supabase; this build may have none,
  // so the check reads the host screens' own dir="ltr" fields.)
  if (want('fields')) {
    console.log('── fields: a dir="ltr" field is left-to-right');
    const p = await page('iphone');
    for (const path of ['/events/e1/guests', '/events/e1/site']) {
      await go(p, path);
      const d = await p.evaluate(() => [...document.querySelectorAll('main input[dir="ltr"], main textarea[dir="ltr"]')]
        .filter(e => e.getBoundingClientRect().height > 0).map(e => getComputedStyle(e).direction));
      ok(d.length > 0 && d.every(x => x === 'ltr'), `${path.split('/').pop()}: every visible dir="ltr" field computes ltr`, `${d.filter(x => x !== 'ltr').length} of ${d.length} RTL`);
    }
    await p.context().close();
  }

} finally {
  await b.close();
  stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
