/* The owner's site notice in the CUSTOMER app, in a real browser (WORKPLAN
 * 176, spec night2 §8.5 "customer banner flow").
 *
 *   - the customer site built with a mock server address, served with an SPA
 *     fallback; every request to the mock host answered here
 *   - POST /rest/v1/rpc/site_notice stubbed: a notice | a 500 | a hang
 *   - the bar on the landing page and on a signed-in screen (/app, inside the
 *     Shell); absent on /admin, on a guest route (/rsvp/<token>), on the
 *     event-day door (/entrance, /checkin) and on the host's guest previews
 *   - "סגירה" persists across a reload; maintenance has no close
 *   - a 500 or a 5 s hang: no bar, no console error (the browser's own
 *     "Failed to load resource" line for the 500 is the network, not the page)
 *   - contrast of the text on the tint, computed from the element's real
 *     colours (bug classes 4 and 5)
 *
 *   node qa/noticeBannerMock.mjs [--no-build]
 *
 * Chromium at /opt/pw-browsers/chromium with --no-proxy-server; Playwright via
 * createRequire on the main checkout (CLAUDE.md).
 */
import http from 'http';
import { spawnSync } from 'child_process';
import { existsSync, readFileSync, statSync } from 'fs';
import { extname, join } from 'path';
import { REPO, MOCK, launch, checklist, hScroll } from './lib/adminMock.mjs';

const OUT = '/tmp/unica-notice-banner-dist';
const flag = (f) => process.argv.includes(f);
const { pass, done } = checklist();

if (!flag('--no-build') || !existsSync(join(OUT, 'index.html'))) {
  const r = spawnSync('npx', ['vite', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: REPO, encoding: 'utf8', env: { ...process.env, VITE_SUPABASE_URL: MOCK, VITE_SUPABASE_ANON_KEY: 'dummy-anon-key' } });
  if (r.status !== 0) { console.log(r.stdout, r.stderr); process.exit(1); }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain', '.xml': 'application/xml' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let f = join(OUT, url);
  if (!f.startsWith(OUT) || !existsSync(f) || statSync(f).isDirectory()) {
    const idx = join(OUT, url, 'index.html');
    f = existsSync(idx) ? idx : join(OUT, 'index.html');
  }
  res.setHeader('Content-Type', TYPES[extname(f)] || 'application/octet-stream');
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const NOTICE = { version: 3, kind: 'info', message: 'גרסה חדשה עלתה — סידור הושבה מהיר יותר', link_url: 'https://plan.unica-events.co.il/pricing', link_label: 'לפרטים', ends_at: null };
// A local event for the door and preview paths (no cloudId: nothing to fetch).
const DOOR_EVENT = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01',
  guests: [{ id: 'g1', name: 'יעל כהן', count: 2, rsvp: 'confirmed', side: 'bride' }],
  tables: [{ id: 't1', name: 'שולחן 1', capacity: 10, type: 'regular', shape: 'round' }],
  seating: { g1: 't1' }, constraints: [], tasks: [], vendors: [],
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' },
  createdAt: 1, updatedAt: 1,
};
const year = Math.floor(Date.now() / 1000) + 31_536_000;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const JWT = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-host', role: 'authenticated', aal: 'aal1', exp: year, email: 'host@example.com' })}.c2ln`;
const USER = { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'host@example.com', email_confirmed_at: '2026-08-01T00:00:00Z', app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-08-01T00:00:00Z' };

async function open(browser, { mode = 'notice', notice = NOTICE, signedIn = false, viewport = { width: 1440, height: 900 }, device } = {}) {
  const { devices } = await import('./lib/adminMock.mjs');
  const context = await browser.newContext({ ...(device ? devices[device] : { viewport }), serviceWorkers: 'block' });
  if (signedIn) {
    await context.addInitScript((s) => { try { localStorage.setItem('sb-mock-auth-token', JSON.stringify(s)); } catch { /* private */ } },
      { access_token: JWT, refresh_token: 'r', token_type: 'bearer', expires_in: 31_536_000, expires_at: year, user: USER });
  }
  const log = { notice: [], console: [], outside: [] };
  await context.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin === BASE) return route.continue();
    // The site's web fonts: answered empty, so an aborted request does not
    // print a console line that hides a real one.
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return route.fulfill({ status: 200, contentType: u.hostname.startsWith('fonts.g') && u.pathname.startsWith('/css') ? 'text/css' : 'font/woff2', body: '' });
    if (u.origin !== MOCK) { log.outside.push(u.href); return route.abort(); }
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: body === undefined ? '' : JSON.stringify(body) });
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    if (u.pathname === '/rest/v1/rpc/site_notice') {
      log.notice.push({ method: route.request().method(), at: Date.now() });
      if (mode === 'notice') return json(200, notice);
      if (mode === '500') return json(500, { code: 'XX000', message: 'boom' });
      if (mode === 'hang') return; // never answered
    }
    if (u.pathname === '/auth/v1/user') return json(200, USER);
    if (u.pathname.startsWith('/auth/v1/')) return json(200, {});
    if (u.pathname.startsWith('/rest/v1/rpc/')) return json(200, null);
    if (u.pathname.startsWith('/rest/v1/')) return json(200, []);
    return json(200, {});
  });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') log.console.push(m.text()); });
  page.on('pageerror', (e) => log.console.push(String(e)));
  return { page, context, log };
}
const bar = (page) => page.locator('[data-testid="site-notice"]');
const settle = (page, ms = 3500) => page.waitForTimeout(ms);
const consoleOk = (log, allow500 = false) => log.console.filter((m) => !(allow500 && /Failed to load resource: the server responded with a status of 500/.test(m)));

/** WCAG contrast of the element's text colour on its own background. */
const contrastOf = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const fg = rgb(getComputedStyle(el.querySelector('p, button') ?? el).color);
  const bg = rgb(getComputedStyle(el).backgroundColor);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
}, sel);

const browser = await launch();
try {
  for (const [label, sz] of [['1440×900', { viewport: { width: 1440, height: 900 } }], ['iPhone 13', { device: 'iPhone 13' }]]) {
    // landing
    {
      const { page, context, log } = await open(browser, sz);
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await bar(page).waitFor({ timeout: 10000 }).catch(() => {});
      const shown = await bar(page).count();
      const text = shown ? await bar(page).innerText() : '';
      const link = shown ? await bar(page).locator('a').getAttribute('href') : null;
      pass(`${label}: landing — the bar shows the notice and its validated link`, shown === 1 && text.includes(NOTICE.message) && link === NOTICE.link_url, text.slice(0, 80));
      pass(`${label}: it was asked by POST, once`, log.notice.length === 1 && log.notice[0].method === 'POST', JSON.stringify(log.notice));
      const c = shown ? await contrastOf(page, '[data-testid="site-notice"]') : 0;
      pass(`${label}: text on the info tint ≥ 4.5:1 (measured on the tint)`, c >= 4.5, c);
      pass(`${label}: no horizontal scroll with the bar`, (await hScroll(page)) === 0);
      // dismiss persists
      if (shown) await bar(page).getByRole('button', { name: 'סגירת ההודעה' }).click();
      const goneNow = (await bar(page).count()) === 0;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await settle(page);
      pass(`${label}: "סגירה" hides it, and it stays closed after a reload (by version)`, goneNow && (await bar(page).count()) === 0);
      pass(`${label}: landing — no console error, nothing outside the mock`, consoleOk(log).length === 0 && log.outside.length === 0, [...log.console, ...log.outside].join(' | '));
      await context.close();
    }
    // signed in, inside the Shell; maintenance cannot be closed
    {
      const { page, context, log } = await open(browser, { ...sz, signedIn: true, notice: { ...NOTICE, kind: 'maintenance', version: 9, link_url: null } });
      await page.goto(`${BASE}/app`, { waitUntil: 'domcontentloaded' });
      await bar(page).waitFor({ timeout: 10000 }).catch(() => {});
      const shown = await bar(page).count();
      const inShell = await page.evaluate(() => !!document.querySelector('header, nav'));
      const close = shown ? await bar(page).getByRole('button', { name: 'סגירת ההודעה' }).count() : -1;
      const c = shown ? await contrastOf(page, '[data-testid="site-notice"]') : 0;
      pass(`${label}: signed in (/app) — the maintenance line shows above the app, with no close`, shown === 1 && inShell && close === 0, `shown=${shown} close=${close} path=${new URL(page.url()).pathname}`);
      pass(`${label}: text on the warning tint ≥ 4.5:1`, c >= 4.5, c);
      pass(`${label}: /app — no console error`, consoleOk(log).length === 0, log.console.join(' | '));
      await page.screenshot({ path: join(REPO, 'qa', 'shots', `notice-app-${label.replace(/\W+/g, '')}.png`) });
      await context.close();
    }
    // /admin and a guest route: nothing, and the guest page never asks
    for (const path of ['/admin/login', '/rsvp/abcdefabcdef']) {
      const { page, context, log } = await open(browser, sz);
      await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
      await settle(page, 4000);
      pass(`${label}: ${path} — no bar${path.startsWith('/rsvp') ? ', and site_notice is never asked' : ''}`,
        (await bar(page).count()) === 0 && (path.startsWith('/admin') || log.notice.length === 0), `asked ${log.notice.length}×`);
      await context.close();
    }
    // the event-day door, its printed alias and the host's guest previews:
    // signed in, the same uncloseable maintenance notice that shows on /app
    // above — and here no bar and no request (review, 14.12)
    // /events/e1/site is the control: the same seed, an event screen that
    // KEEPS the bar — so "no bar" above is the path rule, not a broken seed.
    for (const path of ['/events/e1/entrance', '/events/e1/checkin', '/events/e1/preview-site', '/events/e1/preview-announce/rsvp', '/events/e1/site']) {
      const want = path.endsWith('/site');
      const { page, context, log } = await open(browser, { ...sz, signedIn: true, notice: { ...NOTICE, kind: 'maintenance', version: 9, link_url: null } });
      // The event must exist, or the app sends an unknown id to /app — where
      // the bar rightly shows. Seeded before the app's first read, only when
      // the store does not hold it yet; the page's URL is checked below so a
      // redirect cannot pass as "no bar".
      await context.addInitScript((e) => {
        try {
          for (const k of ['kochav_hashulchan_v1::u_u-host', 'kochav_hashulchan_v1']) {
            const cur = JSON.parse(localStorage.getItem(k) || '{}');
            if (!cur.events?.some((x) => x.id === e.id)) localStorage.setItem(k, JSON.stringify({ events: [e], activeEventId: e.id }));
          }
        } catch { /* private */ }
      }, DOOR_EVENT);
      await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
      await settle(page, 4000);
      const at = new URL(page.url()).pathname;
      const n = await bar(page).count();
      if (want) pass(`${label}: ${path} (control) — the bar shows, on the page`, at === path && n === 1 && log.notice.length >= 1, `bars ${n}, asked ${log.notice.length}× at ${at}`);
      else pass(`${label}: ${path} — no bar, site_notice never asked (stayed on the page)`, at === path && n === 0 && log.notice.length === 0, `asked ${log.notice.length}× at ${at}`);
      await context.close();
    }
    // a 500 and a hang
    for (const mode of ['500', 'hang']) {
      const { page, context, log } = await open(browser, { ...sz, mode });
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await settle(page, mode === 'hang' ? 7000 : 3500);
      pass(`${label}: site_notice ${mode} — no bar, no console error, the page works`,
        (await bar(page).count()) === 0 && consoleOk(log, mode === '500').length === 0 && (await page.locator('h1').count()) > 0 && log.notice.length === 1,
        [...log.console, `asked ${log.notice.length}×`].join(' | '));
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
done();
