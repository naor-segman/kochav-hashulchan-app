// The public pages on a phone and a desktop — audit 192 (owner, 11.12, on his
// iPhone: "כל הממשק בטלפון לא כזה נוח"). Each block measures one finding the
// way it was found: the real layout in Chromium, iPhone 13 and 1440x900.
//
//   node qa/publicPhone.mjs                  build this checkout, then measure
//   DIST=<dir> node qa/publicPhone.mjs       measure an existing build
//   ONLY=sticky,consent node qa/publicPhone.mjs   some blocks only
//   QA_PORT=<n>                              the preview port (default 4392)
//
// Rules this keeps (CLAUDE.md): Chromium from /opt/pw-browsers/chromium with
// --no-proxy-server; sideways overflow by scrollTo(-1e5) and scrollX, never
// scrollWidth; a tap target by elementFromPoint, not by its box.
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.QA_PORT) || 4392;
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

let dist = process.env.DIST, tmp = null;
if (!dist) {
  tmp = mkdtempSync(join(tmpdir(), 'publicPhone-'));
  dist = tmp;
  // A configured Analytics id, so the cookie question is asked (it is live on
  // Netlify — WORKPLAN 3.10); the id is a dummy and nothing is sent.
  execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_GA_ID: process.env.VITE_GA_ID ?? 'G-QA0000000' },
  });
}

const VIEWS = {
  iphone: { ...devices['iPhone 13'] },
  desk: { viewport: { width: 1440, height: 900 } },
};
const { base, stop } = await startPreview(PORT, ROOT, ['--outDir', dist]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
// Answered cookies and seen tours, unless a block asks for a first visit.
async function page(view, { firstVisit = false, extra = {} } = {}) {
  const ctx = await browser.newContext({ ...VIEWS[view], ...extra, locale: 'he-IL', serviceWorkers: 'block', timezoneId: 'Asia/Jerusalem' });
  await ctx.route(/googletagmanager|google-analytics/, r => r.abort());
  if (!firstVisit) {
    await ctx.addInitScript(() => {
      try { localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() })); } catch { /* */ }
    });
  }
  const p = await ctx.newPage();
  return { ctx, p };
}
const blocks = [];
const block = (name, fn) => blocks.push([name, fn]);

/* ── MP-03: the six service pages keep the header pinned ─────────────────── */
block('sticky', async () => {
  for (const view of ['iphone', 'desk']) {
    const { ctx, p } = await page(view);
    for (const [path, hash] of [['/services/planning', 'tasks'], ['/services/event-site', 'onsite'], ['/services/rsvp', 'flow'],
      ['/services/seating', 'how'], ['/services/event-day', 'door'], ['/services/gifts', 'wall']]) {
      await p.goto(base + path); await sleep(800);
      await p.evaluate(() => window.scrollTo({ top: 2500, behavior: 'instant' })); await sleep(250);
      const top = await p.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().top));
      await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(150);
      await p.click(`a[href="#${hash}"]`); await sleep(1200);
      const a = await p.evaluate((h) => ({ header: Math.round(document.querySelector('header').getBoundingClientRect().bottom),
        target: Math.round(document.getElementById(h).getBoundingClientRect().top) }), hash);
      await p.evaluate(() => window.scrollTo({ left: -1e5, behavior: 'instant' }));
      const sx = await p.evaluate(() => window.scrollX);
      ok(top === 0, `${view} ${path}: header pinned 2500px down`, `header top ${top}`);
      ok(a.header > 0 && a.target >= a.header - 2, `${view} ${path}: #${hash} lands below the header`, JSON.stringify(a));
      ok(sx === 0, `${view} ${path}: no sideways scroll`, `scrollX ${sx}`);
    }
    await ctx.close();
  }
});

/* ── AV-14 / MP-13: the seating film's laptop fits its column ───────────── */
block('laptop', async () => {
  for (const [label, extra] of [['1024', { viewport: { width: 1024, height: 768 } }], ['1440', {}]]) {
    const { ctx, p } = await page('desk', { extra });
    await p.goto(base + '/home'); await sleep(800);
    const lap = p.locator('main [class*="laptop"]').first();
    await lap.scrollIntoViewIfNeeded(); await sleep(500);
    const m = await p.evaluate(() => {
      const l = document.querySelector('main [class*="laptop"]');
      const col = l.closest('[class*="visual"]');
      const btn = l.querySelector('button[aria-label^="עצירת"], button[aria-label^="הפעלת"]');
      const r = l.getBoundingClientRect(), c = col.getBoundingClientRect(), b = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { lap: [Math.round(r.left), Math.round(r.right)], col: [Math.round(c.left), Math.round(c.right)],
        btn: [Math.round(b.left), Math.round(b.right)], vw: innerWidth, hit: !!hit && (hit === btn || btn.contains(hit)) };
    });
    ok(m.lap[0] >= m.col[0] - 1 && m.lap[1] <= m.col[1] + 1, `@${label} the laptop sits inside its column`, JSON.stringify(m));
    ok(m.btn[0] >= 0 && m.btn[1] <= m.vw && m.hit, `@${label} its pause button is on screen and takes the tap`);
    await ctx.close();
  }
  const { ctx, p } = await page('iphone');
  await p.goto(base + '/home'); await sleep(800);
  const phone = await p.evaluate(() => {
    const img = document.querySelector('img[src$="shots-phone/seating.jpg"]');
    if (!img) return null;
    img.scrollIntoView({ block: 'center' });
    const r = img.getBoundingClientRect();
    return { w: Math.round(r.width), laptops: document.querySelectorAll('main [class*="laptop"]').length };
  });
  ok(!!phone && phone.laptops === 0, 'iPhone: the phone capture stands in for the laptop', JSON.stringify(phone));
  await ctx.close();
});

/* ── MP-06: the phone menu opens on its two doors ────────────────────────── */
block('menu', async () => {
  for (const [label, extra] of [['iPhone 13', {}], ['360x640', { viewport: { width: 360, height: 640 } }]]) {
    const { ctx, p } = await page('iphone', { extra });
    await p.goto(base + '/'); await sleep(800);
    await p.click('button[aria-label="פתיחת תפריט"]'); await sleep(400);
    for (const name of ['כניסה', 'הרשמה חינם ←']) {
      const m = await p.evaluate((name) => {
        const a = [...document.querySelectorAll('[data-site-menu-open] a')].find(x => x.textContent.trim() === name);
        if (!a) return null;
        const r = a.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), vh: innerHeight, hit: !!hit && (hit === a || a.contains(hit)) };
      }, name);
      ok(!!m && m.bottom <= m.vh && m.h >= 44 && m.hit, `${label}: "${name}" is in view in the open menu, 44+ tall, and takes the tap`, JSON.stringify(m));
    }
    await ctx.close();
  }
});

/* ── MP-08: the sample invitation's phone does not swallow the page ─────── */
async function swipe(p, x, y0, y1) {
  const c = await p.context().newCDPSession(p);
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= 12; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / 12 }] }); await sleep(16); }
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(900);
}
block('sample', async () => {
  const { ctx, p } = await page('iphone');
  await p.goto(base + '/sample-invitation'); await sleep(2500);
  const box = await p.evaluate(() => {
    const d = document.querySelector('[aria-label="ההזמנה לדוגמה, בתוך טלפון"]');
    d.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = d.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), h: Math.round(r.height), w: Math.round(r.width), vh: innerHeight };
  });
  await sleep(300);
  ok(box.h <= box.vh * 0.76, 'iPhone: the phone is at most ~74% of the screen tall (SI-06)', JSON.stringify(box));
  const before = await p.evaluate(() => Math.round(scrollY));
  await swipe(p, box.x, box.y + 100, box.y - 150);
  const after = await p.evaluate(() => Math.round(scrollY));
  ok(after - before > 100, 'iPhone: a swipe that starts on the phone scrolls the page', `${before} -> ${after}`);
  // The tap hands it over: then the phone takes the swipe.
  const b2 = await p.evaluate(() => { const r = document.querySelector('[aria-label="ההזמנה לדוגמה, בתוך טלפון"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
  await p.touchscreen.tap(b2.x, b2.y); await sleep(1200);
  const frameBefore = await p.evaluate(() => document.querySelector('iframe').contentWindow.document.scrollingElement.scrollTop);
  const pageBefore = await p.evaluate(() => Math.round(scrollY));
  await swipe(p, b2.x, b2.y + 100, b2.y - 150);
  const frameAfter = await p.evaluate(() => document.querySelector('iframe').contentWindow.document.scrollingElement.scrollTop);
  ok(frameAfter > frameBefore, 'iPhone: after a tap, the phone scrolls inside', `frame ${frameBefore} -> ${frameAfter}, page ${pageBefore}`);
  await p.evaluate(() => window.scrollTo({ left: -1e5, behavior: 'instant' }));
  ok(await p.evaluate(() => window.scrollX) === 0, 'iPhone: no sideways scroll');
  await ctx.close();
});

/* ── MP-09 / G4-02: the cookie question takes little room on a phone ──────
   Needs a build with VITE_GA_ID set (the default build here sets a dummy). */
block('consent', async () => {
  const EV = { events: [{ id: 'e1', name: 'החתונה של נועה וטל', type: 'חתונה', date: '', venue: '', brideName: 'נועה', groomName: 'טל',
    tables: [], guests: [], seating: {}, constraints: [], createdAt: 1, updatedAt: 1, version: 1 }] };
  for (const path of ['/', '/pricing', '/start', '/events/e1/setup']) {
    const { ctx, p } = await page('iphone', { firstVisit: true });
    await ctx.addInitScript((ev) => { try { if (!localStorage.getItem('kochav_hashulchan_v1')) localStorage.setItem('kochav_hashulchan_v1', JSON.stringify(ev)); localStorage.setItem('kochav_tour_v1', '{}'); } catch { /* */ } }, EV);
    await p.goto(base + path); await sleep(1800);
    const m = await p.evaluate(() => {
      const bn = document.querySelector('[data-consent-pending]'); if (!bn) return null;
      const r = bn.getBoundingClientRect();
      const hitBy = (sel) => [...document.querySelectorAll(sel)].filter(e => !bn.contains(e)).filter(e => {
        const q = e.getBoundingClientRect(); if (!q.width || q.bottom < 0 || q.top > innerHeight) return false;
        const h = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return h && bn.contains(h);
      }).map(e => e.textContent.trim().slice(0, 24));
      return { h: Math.round(r.height), vh: innerHeight, heroCovered: hitBy('main section:first-of-type a, main section:first-of-type button'),
        saveCovered: hitBy('button[type="submit"], [class*="actionsBar"] button') };
    });
    if (!m) { ok(false, `iPhone ${path}: the cookie question is asked (needs VITE_GA_ID in the build)`); await ctx.close(); continue; }
    ok(m.h <= m.vh * 0.2, `iPhone ${path}: the question is a strip — at most 20% of the screen`, `${m.h} of ${m.vh}`);
    if (path === '/') ok(m.heroCovered.length === 0, 'iPhone /: the hero\'s buttons are not under it', JSON.stringify(m.heroCovered));
    if (path === '/events/e1/setup') ok(m.saveCovered.length === 0, 'iPhone setup: the save bar is not under it', JSON.stringify(m.saveCovered));
    await ctx.close();
  }
  /* The strip's "מדיניות הפרטיות" link was 87x18 on touch (verifier). Its
     hit area is measured as the run of points down its middle that land on
     it, and the answers' top edge must still be theirs. */
  for (const width of [320, 360, 390, 430]) {
    const { ctx, p } = await page('iphone', { firstVisit: true, extra: { viewport: { width, height: 700 } } });
    await p.goto(base + '/pricing'); await sleep(1500);
    const m = await p.evaluate(() => {
      const bn = document.querySelector('[data-consent-pending]'); if (!bn) return null;
      const a = bn.querySelector('a[href^="/privacy"]'); const q = a.getBoundingClientRect();
      let run = 0, best = 0;
      for (let y = q.top - 40; y <= q.bottom + 40; y++) {
        const e = document.elementFromPoint(q.left + q.width / 2, y);
        if (e === a) { run++; best = Math.max(best, run); } else run = 0;
      }
      const stolen = [...bn.querySelectorAll('button')].filter(b => {
        const r = b.getBoundingClientRect();
        return [0.1, 0.5, 0.9].some(f => { const e = document.elementFromPoint(r.left + r.width * f, r.top + 1); return !b.contains(e); });
      }).map(b => b.textContent.trim());
      const top = bn.getBoundingClientRect().top;
      const above = document.elementFromPoint(q.left + q.width / 2, top - 2);
      return { tall: best, wide: Math.round(q.width), stolen, aboveIsBanner: !!above && bn.contains(above) };
    });
    if (!m) { ok(false, `${width}: the cookie question is asked`); await ctx.close(); continue; }
    ok(m.tall >= 44 && m.wide >= 44, `${width}: the privacy link takes a 44px tap`, `${m.wide}x${m.tall}`);
    ok(m.stolen.length === 0 && !m.aboveIsBanner, `${width}: and takes no tap from the answers or the page above`, JSON.stringify(m));
    await ctx.close();
  }
});

try {
  for (const [name, fn] of blocks) {
    if (ONLY && !ONLY.has(name)) continue;
    console.log(`── ${name}`);
    await fn();
  }
} finally {
  await browser.close();
  await stop();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
