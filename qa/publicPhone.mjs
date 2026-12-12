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
