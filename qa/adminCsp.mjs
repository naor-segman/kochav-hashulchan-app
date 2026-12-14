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
 * Since night 2 (spec §8.6) it also drives the two flows that load something
 * new: the MFA enrolment, whose QR code supabase-js turns into a
 * `data:image/svg+xml` URL (img-src must allow data:), and a block through the
 * admin-user-action function (a fetch to /functions/v1 — connect-src).
 *
 * The prove-fails run in the same invocation, every time: a second server
 * whose connect-src has the Supabase host REMOVED, and a third whose img-src
 * has `data:` removed, must each produce violations. If either does not, this
 * harness cannot see that kind of CSP failure and says so.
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
  '/admin/notice', '/admin/health', '/admin/guide',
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
    // The MFA enrolment: the QR is a data: URL (supabase-js wraps GoTrue's SVG).
    const mfaCtx = await openPage(browser, { viewport: { width: 1440, height: 900 }, mfa: { factors: [], aal: 'aal1' } });
    mfaCtx.page.on('console', (m) => { if (/Refused to/.test(m.text())) seen.push(`mfa console: ${m.text().slice(0, 140)}`); });
    await mfaCtx.page.goto(`${server.base}/admin/settings`, { waitUntil: 'networkidle' });
    // On a server whose connect-src is broken the button never appears: that
    // sweep is there to SEE violations, so a missing step is recorded, not thrown.
    let qrInfo = { src: '', loaded: false, reached: false };
    try {
      await mfaCtx.page.getByRole('button', { name: 'הפעלה' }).click({ timeout: 8000 });
      const qr = mfaCtx.page.getByAltText('קוד QR לסריקה באפליקציה');
      await qr.waitFor({ timeout: 8000 });
      await mfaCtx.page.waitForTimeout(300);
      qrInfo = { ...(await qr.evaluate((img) => ({ src: img.getAttribute('src').slice(0, 26), loaded: img.complete && img.naturalWidth > 0 }))), reached: true };
    } catch { /* recorded as reached: false */ }
    for (const v of await mfaCtx.page.evaluate(() => window.__csp)) seen.push(`mfa enrol: ${v}`);
    await mfaCtx.context.close();

    // A block through the edge function: connect-src must reach /functions/v1.
    const fnCtx = await openPage(browser, { viewport: { width: 1440, height: 900 } });
    fnCtx.page.on('console', (m) => { if (/Refused to/.test(m.text())) seen.push(`function console: ${m.text().slice(0, 140)}`); });
    await fnCtx.page.goto(`${server.base}/admin/customers/${IDS.U(1)}`, { waitUntil: 'networkidle' });
    let banned = 0;
    try {
      await fnCtx.page.getByRole('button', { name: 'חסימת החשבון' }).click({ timeout: 8000 });
      await fnCtx.page.getByRole('button', { name: 'חסימה', exact: true }).click({ timeout: 8000 });
      await fnCtx.page.getByText('החשבון נחסם.').waitFor({ timeout: 5000 });
      banned = await fnCtx.page.getByText('החשבון נחסם.').count();
    } catch { /* recorded as banned: 0 */ }
    const fnCalls = fnCtx.log.functions.length;
    for (const v of await fnCtx.page.evaluate(() => window.__csp)) seen.push(`function call: ${v}`);
    await fnCtx.context.close();

    // the response headers, as the browser received them
    const res = await page.goto(`${server.base}/admin/dashboard`, { waitUntil: 'networkidle' });
    const wire = res.headers();
    const asset = await page.evaluate(() => document.querySelector('script[src]')?.getAttribute('src'));
    const assetRes = asset ? await context.request.get(`${server.base}${asset}`) : null;
    const root = await context.request.get(`${server.base}/`, { maxRedirects: 0 });
    await context.close();
    return { seen, wire, assetCache: assetRes?.headers()['cache-control'], root: { status: root.status(), location: root.headers().location }, qrInfo, fnCalls, banned };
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
  pass(`login + ${ROUTES.length} screens + MFA enrol + a function call: no CSP violation at all`, good.seen.length === 0, good.seen.slice(0, 6).join(' | '));
  pass('MFA enrol: the QR is a data: URL and it actually painted', good.qrInfo.src.startsWith('data:image/svg+xml') && good.qrInfo.loaded, JSON.stringify(good.qrInfo));
  pass('the block went through /functions/v1/admin-user-action and the screen says so', good.fnCalls === 1 && good.banned === 1, `calls ${good.fnCalls}, banned line ${good.banned}`);
  const tomlText = readFileSync(join(REPO, 'admin-site', 'netlify.toml'), 'utf8');
  const declared = [...tomlText.matchAll(/^\s*([\w-]+) = "/gm)].map((m) => m[1].toLowerCase())
    .filter((k) => !['command', 'publish', 'ignore', 'node_version', 'from', 'to', 'for', 'status'].includes(k));  // [build] keys, not headers ('ignore' since 14.12)
  const missing = [...new Set(declared)].filter((k) => !(k in good.wire));
  pass('every header the toml declares arrives on the page response', missing.length === 0 && good.wire['x-frame-options'] === 'DENY'
    && /noindex/.test(good.wire['x-robots-tag'] ?? '') && good.wire['cache-control'] === 'no-store', missing.join(',') || JSON.stringify(good.wire));
  // Two blocks setting one header on one path are MERGED by the mock server,
  // as Netlify may merge them (review 13.12): "no-store" on /* used to reach
  // the assets too, and this check passed only because the mock let the last
  // block win.
  pass('hashed assets are served immutable, and nothing else in Cache-Control', good.assetCache === 'public, max-age=31536000, immutable', good.assetCache);

  // The site's `/` is the toml's 302, not index.html: the mock server shadows a
  // non-forced rule with the file at the path, as Netlify does (review 13.12).
  pass('`/` answers 302 → /admin/dashboard on the wire (forced; dist/index.html would shadow it)',
    good.root.status === 302 && good.root.location === '/admin/dashboard', JSON.stringify(good.root));

  // The prove-fail: the Supabase host removed from connect-src.
  const broken = siteHeaders({ mutate: (v) => {
    if (v['Content-Security-Policy']) v['Content-Security-Policy'] = v['Content-Security-Policy'].replace(`connect-src 'self' https://${MOCK_HOST} wss://${MOCK_HOST}`, "connect-src 'self'");
  } });
  const bad = await sweep(browser, broken);
  pass('prove-fail: with the Supabase host taken out of connect-src, the sweep SEES violations', bad.seen.some((s) => /connect-src/.test(s)),
    `${bad.seen.length} seen · ${bad.seen.slice(0, 2).join(' | ')}`);

  // The prove-fail for the QR: `data:` removed from img-src.
  const noData = siteHeaders({ mutate: (v) => {
    if (v['Content-Security-Policy']) v['Content-Security-Policy'] = v['Content-Security-Policy'].replace("img-src 'self' data: blob:", "img-src 'self' blob:");
  } });
  pass('prove-fail: the img-src mutation applied', !noData[0].values['Content-Security-Policy'].includes('img-src \'self\' data:'), noData[0].values['Content-Security-Policy']);
  const noImg = await sweep(browser, noData);
  pass('prove-fail: with data: taken out of img-src, the MFA QR is SEEN refused (and did not paint)',
    noImg.qrInfo.reached && !noImg.qrInfo.loaded && noImg.seen.some((s) => /^mfa (enrol|console)/.test(s) && /img-src/.test(s)),
    `${noImg.seen.length} seen · ${noImg.seen.filter((s) => /img-src/.test(s)).slice(0, 2).join(' | ')} · ${JSON.stringify(noImg.qrInfo)}`);
} finally {
  await browser.close();
}
done();
