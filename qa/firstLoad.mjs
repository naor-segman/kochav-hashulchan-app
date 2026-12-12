// The first load of an address: its chunks leave together, and the page — not
// a spinner — is the first thing committed (192 r3, the P-11 regression).
//
// P-11 split the host app out of the entry (Root.jsx → App/GuestApp → the
// screen). Measured by the verifier, that made every first load slower than
// before the split: entry → GuestApp → RSVPScreen were two serial round trips
// where there had been one, and the RSVP page came up later than at d3d46d7.
// The fix has two halves and this checks both, in a real browser on a build:
//
//   1. PARALLEL. index.html preloads the route's chunks (vite.config.js
//      routePreload): the screen's chunk is requested before the entry has
//      finished downloading — not after App/GuestApp ran.
//   2. NO FALLBACK. main.jsx renders once the screen is loaded
//      (utils/lazyReady.js), so the generic "טוען…" fallback is never
//      committed before the page's h1 — React 19 holds content back for 300 ms
//      after a fallback was shown.
//   3. NOT BLANK. While it waits, the wait is on screen: index.html paints it
//      inside #root (data-boot) with the HTML, so the first contentful paint
//      comes before the entry has even arrived. The first version of 2. held
//      a blank page instead, up to a second longer than before the split.
//
//   DIST=<dir> node qa/firstLoad.mjs     measure an existing build
//   node qa/firstLoad.mjs                build this checkout into a temp dir first
// Port: PORT (default 5545).
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');
let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };

let dist = process.env.DIST, tmp = null;
if (!dist) {
  tmp = mkdtempSync(join(tmpdir(), 'firstload-'));
  dist = tmp;
  execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, stdio: 'inherit' });
}

const SEED = JSON.stringify({ events: [{ id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-10', guests: [], tables: [] }] });
// [route, the screen chunk's file prefix, check the fallback?]
const ROUTES = [
  ['/rsvp/sample', 'RSVPScreen-', false],   // the RSVP page has its own data wait
  ['/login', 'LoginScreen-', true],
  ['/', 'LandingScreen-', true],
  ['/events/e1', 'EventHubScreen-', true],
];

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
const { base, stop } = await startPreview(+(process.env.PORT || 5545), ROOT, ['--outDir', dist]);
try {
  for (const [route, screen, checkFallback] of ROUTES) {
    console.log(route);
    const c = await b.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
    await c.addInitScript((seed) => {
      localStorage.setItem('kochav_hashulchan_v1', seed);
      localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
      localStorage.setItem('kochav_tour_v1', JSON.stringify({ start: 1, dashboard: 1, hub: 1 }));
      window.__fallbackBeforeH1 = false;
      new MutationObserver(() => {
        if (window.__h1) return;
        if (document.querySelector('h1')) { window.__h1 = true; return; }
        const r = document.getElementById('root');
        if (r && [...r.querySelectorAll('[role="status"]:not([data-boot])')].some(e => e.textContent.includes('טוען…'))) window.__fallbackBeforeH1 = true;
      }).observe(document, { childList: true, subtree: true });
    }, SEED);
    const p = await c.newPage();
    const cdp = await c.newCDPSession(p);
    await cdp.send('Network.enable');
    // A phone on a mediocre line: the round trips are what the split added.
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
    const req = {}, done = {};
    cdp.on('Network.requestWillBeSent', e => { req[e.requestId] = { url: e.request.url, t: e.timestamp }; });
    cdp.on('Network.loadingFinished', e => { done[e.requestId] = e.timestamp; });
    await p.goto(base + route, { waitUntil: 'commit' });
    await p.waitForFunction(() => window.__h1, null, { timeout: 60000, polling: 20 });
    await p.waitForTimeout(200);
    const rows = Object.entries(req).map(([id, r]) => ({ ...r, end: done[id], file: r.url.split('/').pop() }));
    const entry = rows.find(r => /^index-[^.]+\.js$/.test(r.file));
    const scr = rows.find(r => r.file.startsWith(screen) && r.file.endsWith('.js'));
    ok(!!entry && !!scr, 'entry and screen chunks requested', `${entry?.file} / ${scr?.file}`);
    if (entry && scr) {
      ok(scr.t < entry.end, `${screen}*.js is requested before the entry has finished (in parallel)`,
        `requested +${Math.round((scr.t - entry.t) * 1000)} ms, entry done +${Math.round((entry.end - entry.t) * 1000)} ms`);
    }
    const paint = await p.evaluate(() => {
      const entry = performance.getEntriesByType('resource').find(e => /\/index-[^/]+\.js$/.test(e.name));
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      return { fcp: fcp ? Math.round(fcp.startTime) : null, entryEnd: entry ? Math.round(entry.responseEnd) : null };
    });
    ok(paint.fcp != null && paint.entryEnd != null && paint.fcp < paint.entryEnd,
      'the wait is painted before the entry has arrived (not a blank page)', `first paint ${paint.fcp} ms, entry in at ${paint.entryEnd} ms`);
    if (checkFallback) {
      ok(!(await p.evaluate(() => window.__fallbackBeforeH1)), 'no "טוען…" fallback committed before the page');
    }
    await c.close();
  }
} finally {
  await stop();
  await b.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
