/* The admin site's Content-Security-Policy, in a served build (WORKPLAN 176,
 * spec §9.8 / §10.4).
 *
 * Serves the mock build of the admin site with the headers parsed from
 * admin-site/netlify.toml — the production Supabase host swapped for the mock
 * host, nothing else changed — opens the login screen signed out and every
 * screen signed in, and fails on ANY `securitypolicyviolation` or "Refused to"
 * console line. It also reads the response headers back off the wire, so a
 * header the toml declares but the parser dropped cannot pass silently.
 *
 * The prove-fail runs in the same invocation, every time: a second server
 * whose connect-src has the Supabase host REMOVED must produce violations.
 * If it does not, this harness cannot see a CSP failure and says so.
 *
 *   node qa/adminCsp.mjs              # builds the mock site first
 *   node qa/adminCsp.mjs --no-build   # reuse the last mock build
 */
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { REPO, DEFAULT_OUT, MOCK, buildAdmin, siteHeaders, serveAdmin, makeOpenPage, launch, checklist } from './lib/adminMock.mjs';
import { IDS } from './fixtures/adminRpc.js';

const flag = (f) => process.argv.includes(f);
const { pass, done } = checklist();
buildAdmin({ out: DEFAULT_OUT, reuse: flag('--no-build') && existsSync(join(DEFAULT_OUT, 'index.html')) });

const ROUTES = [
  '/admin/dashboard', '/admin/customers', `/admin/customers/${IDS.U(1)}`, '/admin/events', `/admin/events/${IDS.E(1)}`,
  '/admin/purchases', '/admin/plans', '/admin/limits', '/admin/overrides', '/admin/errors', '/admin/feedback',
  '/admin/ai', '/admin/audit', '/admin/admins', '/admin/templates', '/admin/settings',
];
const MOCK_HOST = MOCK.replace('https://', '');

/** Visit login + every screen on a server with `headers`; return every violation seen. */
async function sweep(browser, headers) {
  const server = await serveAdmin(DEFAULT_OUT, headers);
  const openPage = makeOpenPage(server.base);
  const seen = [];
  try {
    const out = await openPage(browser, { session: false, viewport: { width: 1440, height: 900 } });
    out.page.on('console', (m) => { if (/Refused to/.test(m.text())) seen.push(`login console: ${m.text().slice(0, 140)}`); });
    await out.page.goto(`${server.base}/admin/login`, { waitUntil: 'networkidle' });
    await out.page.waitForSelector('input[type="password"]');
    for (const v of await out.page.evaluate(() => window.__csp)) seen.push(`login: ${v}`);
    await out.context.close();

    const { page, context } = await openPage(browser, { viewport: { width: 1440, height: 900 } });
    page.on('console', (m) => { if (/Refused to/.test(m.text())) seen.push(`console: ${m.text().slice(0, 140)}`); });
    for (const path of ROUTES) {
      await page.goto(`${server.base}${path}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('h1', { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(150);
      for (const v of await page.evaluate(() => window.__csp)) seen.push(`${path}: ${v}`);
    }
    // the response headers, as the browser received them
    const res = await page.goto(`${server.base}/admin/dashboard`, { waitUntil: 'networkidle' });
    const wire = res.headers();
    const asset = await page.evaluate(() => document.querySelector('script[src]')?.getAttribute('src'));
    const assetRes = asset ? await context.request.get(`${server.base}${asset}`) : null;
    await context.close();
    return { seen, wire, assetCache: assetRes?.headers()['cache-control'] };
  } finally {
    server.close();
  }
}

const browser = await launch();
try {
  const HEADERS = siteHeaders();
  const csp = HEADERS[0].values['Content-Security-Policy'] ?? '';
  pass('parsed the CSP from admin-site/netlify.toml (mock host swapped in, nothing else)',
    csp.includes("script-src 'self'") && csp.includes(`connect-src 'self' https://${MOCK_HOST} wss://${MOCK_HOST}`) && !csp.includes('dtvumvfeeldhwrsnebsh'), csp);

  const good = await sweep(browser, HEADERS);
  pass(`login + ${ROUTES.length} screens: no CSP violation at all`, good.seen.length === 0, good.seen.slice(0, 6).join(' | '));
  const tomlText = readFileSync(join(REPO, 'admin-site', 'netlify.toml'), 'utf8');
  const declared = [...tomlText.matchAll(/^\s*([\w-]+) = "/gm)].map((m) => m[1].toLowerCase())
    .filter((k) => !['command', 'publish', 'node_version', 'from', 'to', 'for', 'status'].includes(k));
  const missing = [...new Set(declared)].filter((k) => !(k in good.wire));
  pass('every header the toml declares arrives on the page response', missing.length === 0 && good.wire['x-frame-options'] === 'DENY'
    && /noindex/.test(good.wire['x-robots-tag'] ?? '') && good.wire['cache-control'] === 'no-store', missing.join(',') || JSON.stringify(good.wire));
  pass('hashed assets are served immutable (the /assets/* block wins over /*)', /immutable/.test(good.assetCache ?? ''), good.assetCache);

  // The prove-fail: the Supabase host removed from connect-src.
  const broken = siteHeaders({ mutate: (v) => {
    if (v['Content-Security-Policy']) v['Content-Security-Policy'] = v['Content-Security-Policy'].replace(`connect-src 'self' https://${MOCK_HOST} wss://${MOCK_HOST}`, "connect-src 'self'");
  } });
  const bad = await sweep(browser, broken);
  pass('prove-fail: with the Supabase host taken out of connect-src, the sweep SEES violations', bad.seen.some((s) => /connect-src/.test(s)),
    `${bad.seen.length} seen · ${bad.seen.slice(0, 2).join(' | ')}`);
} finally {
  await browser.close();
}
done();
