/* The admin site in a real browser, against a mocked server (WORKPLAN 176,
 * spec §10.3). SKELETON — track 1 builds the machinery; tracks 2 and 3 add a
 * flow per screen on top of it.
 *
 *   node qa/adminRpcMock.mjs                 # build, serve, run the checks
 *   node qa/adminRpcMock.mjs --not-migrated  # every RPC answers PGRST202
 *   node qa/adminRpcMock.mjs --strict        # fail on ANY direct table request
 *   node qa/adminRpcMock.mjs --no-build      # reuse the last mock build
 *
 * What it does:
 *   1. Builds the admin site with a DUMMY server address
 *      (VITE_SUPABASE_URL=https://mock.supabase.test) into a scratch folder.
 *      Never a real credential; nothing leaves the machine.
 *   2. Serves it with the headers of admin-site/netlify.toml — CSP included,
 *      with the production Supabase host swapped for the mock one, so a
 *      request the CSP would block in production is blocked here too.
 *   3. Plants a fake, unexpired session under 'unica-admin-auth' and answers
 *      /auth/v1/* for it.
 *   4. Answers every /rest/v1/rpc/<name> from qa/fixtures/adminRpc.js (one
 *      state per page, so writes are read back), or PGRST202 in
 *      --not-migrated mode.
 *   5. Records every DIRECT table request (/rest/v1/<table>). Spec §6.2: the
 *      new screens reach data only through rpc(); the allowed exceptions are
 *      `templates` and the guard's `profiles` role read. Today's screens
 *      (until tracks 2 and 3 replace them) still read tables directly, so by
 *      default those are listed as LEGACY and the check only proves the
 *      detector sees them; --strict turns any of them into a failure, and is
 *      what the later tracks run.
 *
 * Chromium at /opt/pw-browsers/chromium with --no-proxy-server; Playwright
 * resolved from the main checkout (CLAUDE.md, environment traps).
 */
import { createRequire } from 'module';
import http from 'http';
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'fs';
import { dirname, extname, join } from 'path';
import { fileURLToPath } from 'url';
import { answerRpc, makeAdminState, ADMIN_ID, ADMIN_EMAIL } from './fixtures/adminRpc.js';

const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium, devices } = require('playwright');

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = '/tmp/unica-admin-mock-dist';
const SHOTS = join(REPO, 'qa', 'shots', 'admin-mock');
const MOCK = 'https://mock.supabase.test';
const PROD_HOST = 'dtvumvfeeldhwrsnebsh.supabase.co';
const flag = (f) => process.argv.includes(f);
const NOT_MIGRATED = flag('--not-migrated');
const STRICT = flag('--strict');

const checks = [];
const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + String(detail).slice(0, 400) : ''}`); };

// ── 1. build ─────────────────────────────────────────────────────────────────
if (!flag('--no-build') || !existsSync(join(OUT, 'index.html'))) {
  const r = spawnSync('npx', ['vite', 'build', '--config', 'vite.admin.config.js', '--outDir', OUT, '--emptyOutDir'], {
    cwd: REPO, encoding: 'utf8', env: { ...process.env, VITE_SUPABASE_URL: MOCK, VITE_SUPABASE_ANON_KEY: 'dummy-anon-key' } });
  if (r.status !== 0) { console.log(r.stdout, r.stderr); process.exit(1); }
}
pass('the admin site builds with the mock server address', readFileSync(join(OUT, 'index.html'), 'utf8').includes('ניהול · Unica Plan'));

// ── 2. serve with the site's own headers ─────────────────────────────────────
function siteHeaders() {
  const toml = readFileSync(join(REPO, 'admin-site', 'netlify.toml'), 'utf8');
  const blocks = [...toml.matchAll(/\[\[headers\]\]\s*for = "([^"]+)"\s*\[headers\.values\]([\s\S]*?)(?=\n\[\[|$)/g)];
  return blocks.map(([, path, body]) => ({
    path,
    values: Object.fromEntries([...body.matchAll(/^\s*([\w-]+) = "(.*)"\s*$/gm)].map(([, k, v]) => [k, v.split(PROD_HOST).join(MOCK.replace('https://', ''))])),
  }));
}
const HEADERS = siteHeaders();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') { res.writeHead(302, { Location: '/admin/dashboard' }); return res.end(); }
  let file = join(OUT, url);
  if (!file.startsWith(OUT) || !existsSync(file) || statSync(file).isDirectory()) file = join(OUT, 'index.html');
  for (const h of HEADERS) {
    const re = new RegExp('^' + h.path.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$');
    if (re.test(url)) for (const [k, v] of Object.entries(h.values)) res.setHeader(k, v);
  }
  res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
pass('served with the CSP of admin-site/netlify.toml (mock host swapped in)', HEADERS[0].values['Content-Security-Policy']?.includes("script-src 'self'")
  && HEADERS[0].values['Content-Security-Policy'].includes('mock.supabase.test'));

// ── 3–5. the mocked server ───────────────────────────────────────────────────
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const EXP = Math.floor(Date.now() / 1000) + 3600;
const USER = { id: ADMIN_ID, aud: 'authenticated', role: 'authenticated', email: ADMIN_EMAIL, email_confirmed_at: '2026-08-01T00:00:00Z',
  app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-08-01T00:00:00Z' };
const TOKEN = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: ADMIN_ID, role: 'authenticated', aal: 'aal1', exp: EXP, email: ADMIN_EMAIL })}.c2ln`;
const SESSION = { access_token: TOKEN, token_type: 'bearer', expires_in: 3600, expires_at: EXP, refresh_token: 'fake-refresh', user: USER };

/** A page wired to the mock. Returns the page and the request log. */
async function openPage(browser, { session = true, viewport, device, notMigrated = NOT_MIGRATED } = {}) {
  const context = await browser.newContext(device ? { ...devices[device] } : { viewport });
  if (session) await context.addInitScript((s) => { try { localStorage.setItem('unica-admin-auth', JSON.stringify(s)); } catch { /* private mode */ } }, SESSION);
  await context.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const log = { rpc: [], tables: [], auth: [], unmocked: [], outside: [], console: [] };
  const state = makeAdminState();
  await context.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin === BASE) return route.continue();
    if (u.origin !== MOCK) { log.outside.push(u.href); return route.abort(); }
    const json = (status, body, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', ...headers }, body: body === undefined ? '' : JSON.stringify(body) });
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    if (u.pathname.startsWith('/auth/v1/')) {
      log.auth.push(u.pathname);
      if (u.pathname === '/auth/v1/user') return json(200, USER);
      if (u.pathname === '/auth/v1/token') return json(200, SESSION);
      if (u.pathname === '/auth/v1/logout') return json(204);
      return json(200, {});
    }
    const rpcName = u.pathname.match(/^\/rest\/v1\/rpc\/([\w]+)$/)?.[1];
    if (rpcName) {
      let args = {};
      try { args = JSON.parse(route.request().postData() || '{}'); } catch { /* GET rpc */ }
      const a = answerRpc(rpcName, args, state, { notMigrated });
      log.rpc.push({ name: rpcName, args, status: a.status });
      if (a.unmocked) log.unmocked.push(rpcName);
      return json(a.status, a.body);
    }
    const table = u.pathname.match(/^\/rest\/v1\/([\w]+)$/)?.[1];
    if (table) {
      log.tables.push({ table, method: route.request().method(), select: u.searchParams.get('select') });
      // Enough for today's screens to render: the guard's role read, empty lists, zero counts.
      if (table === 'profiles' && /role/.test(u.searchParams.get('select') || '')) return json(200, { role: 'admin' });
      return json(200, [], { 'Content-Range': '*/0' });
    }
    log.outside.push(u.href);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') log.console.push(m.text()); });
  page.on('pageerror', (e) => log.console.push(String(e)));
  return { page, context, log, state };
}

/* Horizontal overflow, the RTL way (CLAUDE.md): try to scroll far left and see
   whether the page moved. scrollWidth lies; scrollTo(9999) is blind in RTL. */
const hScroll = (page) => page.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x; });

/** The spec's rule: no direct table request except these. */
const ALLOWED_TABLE = (t) => t.table === 'templates' || (t.table === 'profiles' && t.method === 'GET' && t.select === 'role');

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
mkdirSync(SHOTS, { recursive: true });
try {
  // a. signed out: the login screen, at both sizes.
  for (const [label, opts] of [['1440×900', { viewport: { width: 1440, height: 900 } }], ['iPhone 13', { device: 'iPhone 13' }]]) {
    const { page, context, log } = await openPage(browser, { session: false, ...opts });
    await page.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' });
    const text = await page.locator('body').innerText();
    pass(`${label}: signed out, /admin/login renders the login form`, /כניס/.test(text) && await page.locator('input[type="password"]').count() === 1, text.slice(0, 80));
    pass(`${label}: no horizontal scroll on the login screen`, (await hScroll(page)) === 0);
    await page.screenshot({ path: join(SHOTS, `login-${label.replace(/\W+/g, '')}.png`), fullPage: true });
    pass(`${label}: no console error, no CSP violation, nothing sent outside the mock`, log.console.length === 0 && (await page.evaluate(() => window.__csp)).length === 0 && log.outside.length === 0,
      [...log.console, ...(await page.evaluate(() => window.__csp)), ...log.outside].join(' | '));
    await context.close();
  }

  // b. the site's `/` and an unknown path land on the panel.
  {
    const { page, context } = await openPage(browser, { viewport: { width: 1440, height: 900 } });
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    pass('`/` → /admin/dashboard (the 302 in netlify.toml)', new URL(page.url()).pathname === '/admin/dashboard', page.url());
    await page.goto(`${BASE}/somewhere/else`, { waitUntil: 'networkidle' });
    pass('an unknown path → /admin/…', new URL(page.url()).pathname.startsWith('/admin/'), page.url());
    await context.close();
  }

  // c. signed in with the fake session: the guard lets the admin through.
  for (const [label, opts] of [['1440×900', { viewport: { width: 1440, height: 900 } }], ['iPhone 13', { device: 'iPhone 13' }]]) {
    const { page, context, log } = await openPage(browser, opts);
    await page.goto(`${BASE}/admin/dashboard`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const body = await page.locator('body').innerText();
    pass(`${label}: the fake session passes the guard (stays on /admin/dashboard, shows the signed-in email)`,
      new URL(page.url()).pathname === '/admin/dashboard' && body.includes(ADMIN_EMAIL) && !/בודק הרשאות/.test(body), page.url());
    pass(`${label}: no horizontal scroll on the dashboard`, (await hScroll(page)) === 0);
    await page.screenshot({ path: join(SHOTS, `dashboard-${label.replace(/\W+/g, '')}.png`), fullPage: true });

    // Taken BEFORE the probe below: in --not-migrated mode its own 404 is logged
    // by the browser as a failed resource, and that is the probe, not the app.
    const appErrors = [...log.console];

    // d. the RPC dispatcher, through the page's own origin rules (CSP connect-src).
    const viaPage = await page.evaluate(async ([mock, token]) => {
      const r = await fetch(`${mock}/rest/v1/rpc/admin_overview`, { method: 'POST', headers: { apikey: 'dummy-anon-key', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
      return { status: r.status, body: await r.json() };
    }, [MOCK, TOKEN]);
    if (NOT_MIGRATED) pass(`${label}: --not-migrated → PGRST202 from the dispatcher`, viaPage.status === 404 && viaPage.body.code === 'PGRST202', JSON.stringify(viaPage).slice(0, 120));
    else pass(`${label}: an RPC from the page reaches the fixture (CSP allows the server)`, viaPage.status === 200 && typeof viaPage.body.queue?.errors_unseen_groups === 'number', JSON.stringify(viaPage).slice(0, 120));

    // e. direct table requests.
    const bad = log.tables.filter((t) => !ALLOWED_TABLE(t));
    if (STRICT) pass(`${label}: no direct table request outside templates and the guard's role read`, bad.length === 0, bad.map((t) => `${t.method} ${t.table}?select=${t.select}`).join(' | '));
    else {
      pass(`${label}: the table-request detector sees today's legacy reads (strict mode fails on them; tracks 2–3 remove them)`, log.tables.length > 0,
        `legacy: ${[...new Set(bad.map((t) => t.table))].join(', ') || 'none'}`);
    }
    pass(`${label}: no unmocked RPC, no request outside the mock, no CSP violation`, log.unmocked.length === 0 && log.outside.length === 0 && (await page.evaluate(() => window.__csp)).length === 0,
      [...log.unmocked, ...log.outside, ...(await page.evaluate(() => window.__csp))].join(' | '));
    pass(`${label}: no console error on the dashboard`, appErrors.length === 0, appErrors.join(' | '));
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

const failed = checks.filter((c) => !c).length;
console.log(`\nscreenshots: ${SHOTS}`);
console.log(failed ? `\n${failed} FAILED of ${checks.length}` : `\nall ${checks.length} passed`);
process.exit(failed ? 1 : 0);
