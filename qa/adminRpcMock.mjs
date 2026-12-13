/* The admin site in a real browser, against a mocked server (WORKPLAN 176,
 * spec §10.3). Track 1 built the machinery; track 2 added the flows for the
 * frame, the guard states, סקירה, לקוחות, לקוח and אירועים (section "Track 2
 * flows" below); track 3 adds one per remaining screen.
 *
 *   node qa/adminRpcMock.mjs                 # build, serve, run the checks
 *   node qa/adminRpcMock.mjs --no-build      # reuse the last mock build
 *
 * The not-migrated server (every RPC answers PGRST202) and the guard states
 * are flows of their own, so one run covers them all.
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
 *      `templates` and the guard's `profiles` role read. Every track-2 screen
 *      is held to that strictly; the legacy screens track 3 has not rewritten
 *      yet still read tables, and one check proves the detector sees them.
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
const NOT_MIGRATED = false;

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
async function openPage(browser, { session = true, viewport, device, notMigrated = NOT_MIGRATED, whoami = 'admin', stateOpts = {}, profileRole = 'admin' } = {}) {
  const context = await browser.newContext(device ? { ...devices[device] } : { viewport });
  if (session) await context.addInitScript((s) => { try { localStorage.setItem('unica-admin-auth', JSON.stringify(s)); } catch { /* private mode */ } }, SESSION);
  await context.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const log = { rpc: [], tables: [], auth: [], unmocked: [], outside: [], console: [] };
  const state = makeAdminState(stateOpts);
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
      // Guard states (spec §4.17): admin_whoami answers as a non-admin, an
      // MFA-protected account, or a failing server, on request.
      const WHOAMI = { notAdmin: [403, { code: '42501', message: 'admin only' }], mfa: [403, { code: '42501', message: 'mfa required' }], fail: [500, { code: 'XX000', message: 'boom' }] };
      if (rpcName === 'admin_whoami' && WHOAMI[whoami] && !notMigrated) {
        log.rpc.push({ name: rpcName, args, status: WHOAMI[whoami][0] });
        return json(WHOAMI[whoami][0], { ...WHOAMI[whoami][1], details: null, hint: null });
      }
      const a = answerRpc(rpcName, args, state, { notMigrated });
      log.rpc.push({ name: rpcName, args, status: a.status });
      if (a.unmocked) log.unmocked.push(rpcName);
      return json(a.status, a.body);
    }
    const table = u.pathname.match(/^\/rest\/v1\/([\w]+)$/)?.[1];
    if (table) {
      log.tables.push({ table, method: route.request().method(), select: u.searchParams.get('select') });
      // Enough for today's screens to render: the guard's role read, empty lists, zero counts.
      if (table === 'profiles' && /role/.test(u.searchParams.get('select') || '')) return json(200, profileRole ? { role: profileRole } : null);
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

  // ── Track 2 flows (176, spec §12 track 2 step 4) ──────────────────────────
  const WIDTHS = [
    ['390 (iPhone 13)', { device: 'iPhone 13' }, 390],
    ['768', { viewport: { width: 768, height: 1024 } }, 768],
    ['1024', { viewport: { width: 1024, height: 768 } }, 1024],
    ['1440', { viewport: { width: 1440, height: 900 } }, 1440],
  ];
  const DANA = 'c0000000-0000-4000-8000-000000000001';
  const ready = async (page, path) => {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('h1', { timeout: 8000 });
    await page.waitForTimeout(150);
  };
  const clean = async (label, page, log) => {
    const csp = await page.evaluate(() => window.__csp);
    const bad = log.tables.filter((t) => !ALLOWED_TABLE(t));
    pass(`${label}: no direct table request, no unmocked RPC, nothing outside the mock, no CSP violation, no console error`,
      bad.length === 0 && log.unmocked.length === 0 && log.outside.length === 0 && csp.length === 0 && log.console.length === 0,
      [...bad.map((t) => `${t.method} ${t.table}`), ...log.unmocked, ...log.outside, ...csp, ...log.console].join(' | '));
  };

  // c. סקירה at four widths: values from the DOM, the frame, no h-scroll.
  for (const [label, opts, w] of WIDTHS) {
    const { page, context, log } = await openPage(browser, { ...opts, notMigrated: false });
    await ready(page, '/admin/dashboard');
    const d = await page.evaluate(() => {
      const tile = (l) => [...document.querySelectorAll('main a')].find((a) => a.textContent.startsWith(l));
      const q = [...document.querySelectorAll('h2')].find((h) => h.textContent.startsWith('מחכה לכם'));
      const qBox = q?.closest('section')?.getBoundingClientRect();
      return {
        h1: document.querySelector('h1')?.textContent,
        queue: q?.textContent, queueBottom: qBox ? qBox.bottom + window.scrollY : null,
        queueLinks: [...(q?.closest('section')?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href')),
        customers: tile('לקוחות')?.textContent, purchases: tile('רכישות החודש')?.textContent,
        sidebar: !!document.querySelector('aside[aria-label="ניווט בפאנל"]'),
        menu: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('תפריט')),
        errorsBadge: [...document.querySelectorAll('aside a')].find((a) => a.textContent.includes('שגיאות'))?.textContent ?? null,
        ai: [...document.querySelectorAll('li')].find((l) => l.textContent.startsWith('זיהויי AI היום'))?.textContent,
      };
    });
    pass(`${label}: סקירה — h1, "מחכה לכם (3)" with the three real rows`, d.h1 === 'סקירה' && d.queue === 'מחכה לכם (3)'
      && JSON.stringify(d.queueLinks) === JSON.stringify(['/admin/errors', '/admin/feedback', '/admin/events?flag=ai_capped']), JSON.stringify(d));
    pass(`${label}: tiles read back from the DOM (5 customers, "התשלומים עוד לא מחוברים"), AI "41 מתוך 300"`,
      /^לקוחות5/.test(d.customers ?? '') && /התשלומים עוד לא מחוברים/.test(d.purchases ?? '') && d.ai === 'זיהויי AI היום: 41 מתוך 300', `${d.customers} | ${d.purchases} | ${d.ai}`);
    pass(`${label}: ${w >= 1024 ? 'sidebar with the red counter, no menu button' : '"תפריט" button, no sidebar'}`,
      w >= 1024 ? d.sidebar && !d.menu && /1$/.test(d.errorsBadge ?? '') : !d.sidebar && d.menu, JSON.stringify({ s: d.sidebar, m: d.menu, b: d.errorsBadge }));
    if (w === 1440 || w === 390) {
      // Visual order, measured with Range rects (bug class 7), not the DOM.
      const order = await page.evaluate(() => {
        const li = [...document.querySelectorAll('li')].find((l) => l.textContent.startsWith('קבצים שהועלו'));
        const ai = [...document.querySelectorAll('li')].find((l) => l.textContent.startsWith('זיהויי AI היום'));
        const x = (root, needle) => {
          const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            const i = n.data.indexOf(needle);
            if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + needle.length); return r.getBoundingClientRect().left; }
          }
          return null;
        };
        return { num: x(li, '187.7'), unit: x(li, 'MB'), a41: x(ai, '41'), a300: x(ai, '300') };
      });
      pass(`${label}: "187.7 MB" paints number-then-unit, and "41 מתוך 300" reads 41 first (right of 300)`,
        order.num < order.unit && order.a41 > order.a300, JSON.stringify(order));
    }
    if (w === 390) pass(`${label}: the queue sits above the fold (bottom ≤ 844)`, d.queueBottom !== null && d.queueBottom <= 844, d.queueBottom);
    pass(`${label}: no horizontal scroll on סקירה`, (await hScroll(page)) === 0);
    await page.screenshot({ path: join(SHOTS, `t2-dashboard-${w}.png`), fullPage: true });
    await clean(`${label} סקירה`, page, log);
    await context.close();
  }

  // d. a quiet day.
  {
    const { page, context } = await openPage(browser, { viewport: { width: 1440, height: 900 }, notMigrated: false, stateOpts: { quiet: true } });
    await ready(page, '/admin/dashboard');
    const t = await page.locator('body').innerText();
    pass('quiet day: "מחכה לכם (0)" and "הכל בסדר — אין משהו שמחכה לכם."', t.includes('מחכה לכם (0)') && t.includes('הכל בסדר — אין משהו שמחכה לכם.'));
    await context.close();
  }

  // e. לקוחות: server search (300 ms, ≥ 2 characters), load more, cards on a phone.
  {
    const { page, context, log } = await openPage(browser, { viewport: { width: 1440, height: 900 }, notMigrated: false, stateOpts: { bulkCustomers: 120 } });
    await ready(page, '/admin/customers');
    const count = () => page.locator('[data-testid="list-count"]').innerText();
    pass('לקוחות: "מציגים 50 מתוך 125" on the first page', (await count()) === 'מציגים 50 מתוך 125', await count());
    const before = log.rpc.filter((r) => r.name === 'admin_list_users').length;
    await page.locator('input[type="search"]').fill('b');
    await page.waitForTimeout(500);
    pass('one character: a hint, no request', (await page.locator('body').innerText()).includes('לפחות 2 תווים') && log.rpc.filter((r) => r.name === 'admin_list_users').length === before);
    await page.locator('input[type="search"]').fill('bulk11');
    await page.waitForTimeout(700);
    const q = log.rpc.filter((r) => r.name === 'admin_list_users').at(-1);
    pass('search "bulk11" goes to the server and into the URL; 11 matches', q?.args?.p_q === 'bulk11' && new URL(page.url()).searchParams.get('q') === 'bulk11' && (await count()) === 'מציגים 11 מתוך 11', `${JSON.stringify(q?.args)} ${page.url()} ${await count()}`);
    await page.locator('input[type="search"]').fill('');
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'הצגת עוד 50' }).click();
    await page.waitForTimeout(400);
    const more = log.rpc.filter((r) => r.name === 'admin_list_users').at(-1);
    pass('"הצגת עוד 50" sends the cursor and appends: "מציגים 100 מתוך 125"', !!more?.args?.p_cursor?.id && (await count()) === 'מציגים 100 מתוך 125'
      && (await page.locator('tbody tr').count()) === 100, `${JSON.stringify(more?.args)} ${await count()}`);
    await page.getByRole('button', { name: 'עם חבילה' }).click();
    await page.waitForTimeout(400);
    pass('a chip writes ?f= and filters on the server', new URL(page.url()).searchParams.get('f') === 'paid' && log.rpc.at(-1).args.p_filter === 'paid', page.url());
    await page.screenshot({ path: join(SHOTS, 't2-customers-1440.png'), fullPage: false });
    await clean('לקוחות 1440', page, log);
    await context.close();
  }
  for (const [label, opts, w] of WIDTHS) {
    const { page, context, log } = await openPage(browser, { ...opts, notMigrated: false });
    for (const path of ['/admin/customers', '/admin/events', `/admin/customers/${DANA}`]) {
      await ready(page, path);
      const shape = await page.evaluate(() => ({ table: !!document.querySelector('table'), cards: !!document.querySelector('ul li a[href^="/admin/"]') }));
      const isList = !path.includes(DANA);
      pass(`${label}: ${path} — ${isList ? (w >= 768 ? 'a table' : 'cards') : 'renders'} and no horizontal scroll`,
        (await hScroll(page)) === 0 && (!isList || (w >= 768 ? shape.table : !shape.table && shape.cards)), JSON.stringify(shape));
      if (w === 390 || w === 1440) await page.screenshot({ path: join(SHOTS, `t2-${path.split('/')[2]}${path.includes(DANA) ? '-detail' : ''}-${w}.png`), fullPage: true });
    }
    await clean(`${label} lists`, page, log);
    await context.close();
  }

  // f. לקוח: grant a package → before/after → אישור → undo; the reset email recorded first.
  for (const [label, opts] of [['1440', { viewport: { width: 1440, height: 900 } }], ['390 (iPhone 13)', { device: 'iPhone 13' }]]) {
    const { page, context, log, state } = await openPage(browser, { ...opts, notMigrated: false });
    const seq = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (u.origin === MOCK && r.method() === 'POST') seq.push(u.pathname + (u.search || '')); });
    await ready(page, `/admin/customers/${DANA}`);
    await page.getByRole('button', { name: 'מתן חבילה ללקוח' }).click();
    await page.getByRole('combobox', { name: 'למה' }).selectOption({ label: 'בר המצווה של איתי' });
    await page.getByLabel('הכל עלינו — כולל שיחות').check();
    await page.getByRole('button', { name: 'המשך' }).click();
    const ba = [await page.getByTestId('confirm-before').innerText(), await page.getByTestId('confirm-after').innerText()];
    pass(`${label}: grant — before → after read from the DOM`, ba[0] === 'חינם באהבה' && ba[1] === 'הכל עלינו — כולל שיחות', ba.join(' → '));
    await page.getByRole('button', { name: 'אישור' }).click();
    await page.getByText('החבילה ניתנה', { exact: true }).waitFor({ timeout: 5000 });
    const granted = state.purchases.find((p) => p.event_id === 'e0000000-0000-4000-8000-000000000002');
    pass(`${label}: the server got admin_grant_package and the purchase row exists`, granted?.plan === 'enterprise' && granted.display_status === 'active');
    await page.getByRole('button', { name: 'ביטול', exact: true }).click();
    await page.getByText('הפעולה בוטלה').waitFor({ timeout: 5000 });
    pass(`${label}: "ביטול" in the toast revoked it (admin_revoke_package)`, state.purchases.find((p) => p.id === granted?.id)?.display_status === 'cancelled'
      && log.rpc.some((r) => r.name === 'admin_revoke_package'));
    await page.getByRole('button', { name: 'שליחת קישור לאיפוס סיסמה' }).click();
    await page.getByRole('button', { name: 'שליחה' }).click();
    await page.getByText(/הקישור נשלח/).waitFor({ timeout: 5000 });
    const iRec = seq.findIndex((x) => x.includes('/rpc/admin_record_action'));
    const iSend = seq.findIndex((x) => x.startsWith('/auth/v1/recover'));
    pass(`${label}: reset — admin_record_action BEFORE /auth/v1/recover, redirect to the customer site`, iRec >= 0 && iSend > iRec
      && decodeURIComponent(seq[iSend]).includes('redirect_to=https://plan.unica-events.co.il/reset-password'), seq.filter((x) => /record|recover/.test(x)).join(' , '));
    pass(`${label}: no horizontal scroll on לקוח after the flows`, (await hScroll(page)) === 0);
    await page.screenshot({ path: join(SHOTS, `t2-customer-grant-${label.split(' ')[0]}.png`), fullPage: true });
    await clean(`${label} לקוח`, page, log);
    await context.close();
  }

  // g. every guard state, and not-migrated.
  for (const [mode, expect] of [['notAdmin', 'אינו חשבון מנהל'], ['mfa', 'החשבון מוגן בשני שלבים'], ['fail', 'לא הצלחנו לבדוק הרשאות. נסו שוב.']]) {
    const { page, context } = await openPage(browser, { viewport: { width: 1440, height: 900 }, notMigrated: false, whoami: mode });
    await ready(page, '/admin/dashboard');
    const t = await page.locator('body').innerText();
    pass(`guard ${mode}: "${expect}", still on /admin/dashboard (never /)`, t.includes(expect) && new URL(page.url()).pathname === '/admin/dashboard', t.slice(0, 120));
    await page.screenshot({ path: join(SHOTS, `t2-guard-${mode}.png`) });
    await context.close();
  }
  {
    const { page, context, log } = await openPage(browser, { device: 'iPhone 13', notMigrated: true });
    await ready(page, '/admin/dashboard');
    let t = await page.locator('body').innerText();
    pass('not migrated: profiles.role fallback lets the admin in, with the amber banner and the calm box', t.includes('השרת עוד לא עודכן לגרסה החדשה של הפאנל')
      && t.includes('החלק הזה יעבוד אחרי עדכון השרת') && log.tables.some((x) => x.table === 'profiles' && x.select === 'role'), t.slice(0, 200));
    await ready(page, '/admin/customers');
    t = await page.locator('body').innerText();
    pass('not migrated: לקוחות shows the calm box, not an error', t.includes('החלק הזה יעבוד אחרי עדכון השרת') && !(await page.locator('[role="alert"]').count()));
    pass('not migrated: no horizontal scroll at 390', (await hScroll(page)) === 0);
    await page.screenshot({ path: join(SHOTS, 't2-not-migrated-390.png'), fullPage: true });
    await context.close();
  }
  {
    const { page, context } = await openPage(browser, { viewport: { width: 1440, height: 900 }, notMigrated: true, profileRole: 'user' });
    await ready(page, '/admin/dashboard');
    pass('not migrated + profiles.role user → "אינו חשבון מנהל"', (await page.locator('body').innerText()).includes('אינו חשבון מנהל'));
    await context.close();
  }

  // h. the drawer at 390.
  {
    const { page, context } = await openPage(browser, { device: 'iPhone 13', notMigrated: false });
    await ready(page, '/admin/dashboard');
    await page.getByRole('button', { name: /תפריט/ }).click();
    const open = await page.evaluate(() => ({ dialog: !!document.querySelector('[role="dialog"][aria-label="תפריט"]'), overflow: getComputedStyle(document.documentElement).overflow, focusIn: !!document.activeElement?.closest('[role="dialog"]') }));
    await page.screenshot({ path: join(SHOTS, 't2-drawer-390.png') });
    await page.keyboard.press('Escape');
    const closed = await page.evaluate(() => ({ dialog: !!document.querySelector('[role="dialog"]'), overflow: getComputedStyle(document.documentElement).overflow, focus: document.activeElement?.textContent }));
    pass('drawer: opens with focus inside and the page locked; Esc closes, unlocks, focus back on "תפריט"', open.dialog && open.overflow === 'hidden' && open.focusIn
      && !closed.dialog && closed.overflow !== 'hidden' && /תפריט/.test(closed.focus ?? ''), JSON.stringify({ open, closed }));
    await page.getByRole('button', { name: /תפריט/ }).click();
    await page.mouse.click(20, 400);   // the drawer is on the inline-start (right) side; the scrim is to its left
    pass('drawer: a tap on the scrim closes it', !(await page.locator('[role="dialog"]').count()));
    await context.close();
  }

  // i. legacy addresses, and the detector still sees the not-yet-rewritten screens' table reads.
  {
    const { page, context, log } = await openPage(browser, { viewport: { width: 1440, height: 900 }, notMigrated: false });
    await page.goto(`${BASE}/admin/users?f=week`, { waitUntil: 'networkidle' });
    pass('/admin/users?f=week → /admin/customers?f=week', new URL(page.url()).pathname === '/admin/customers' && new URL(page.url()).search === '?f=week', page.url());
    await page.goto(`${BASE}/admin/activity`, { waitUntil: 'networkidle' });
    pass('/admin/activity → /admin/audit', new URL(page.url()).pathname === '/admin/audit', page.url());
    await page.goto(`${BASE}/admin/errors`, { waitUntil: 'networkidle' });
    pass('the table-request detector sees a legacy screen\'s reads (track 3 rewrites /admin/errors)', log.tables.some((t) => t.table === 'error_reports'), [...new Set(log.tables.map((t) => t.table))].join(','));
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
