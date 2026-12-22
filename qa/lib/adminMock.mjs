/* The admin site against a mocked server — the machinery shared by
 * qa/adminRpcMock.mjs (the flows), qa/adminCsp.mjs (the served CSP) and
 * qa/adminVisual.mjs (the visual pass). WORKPLAN 176, spec §10.3 / §10.4.
 *
 * Moved here out of adminRpcMock.mjs in track 4 so three harnesses build,
 * serve and mock the panel the same way instead of drifting apart (bug
 * class 6: a duplicate maintained by hand drifts).
 *
 *   buildAdmin({ out, reuse })      the admin build with a DUMMY server address
 *   siteHeaders({ mutate })         the [[headers]] of admin-site/netlify.toml,
 *                                   production Supabase host → the mock host
 *   siteRedirects()                 the toml's [[redirects]], in order
 *   serveAdmin(out, headers)        a static server that applies those headers
 *                                   and redirects the way Netlify does: a
 *                                   non-forced rule is shadowed by a file at
 *                                   the path; two blocks giving one path the
 *                                   same header are MERGED, as Netlify may
 *                                   do — never "the last one wins"
 *   makeOpenPage(base)              a Playwright page wired to the mock
 *   hScroll(page)                   horizontal overflow, the RTL way
 *   ALLOWED_TABLE(t)                the only direct table reads the spec allows
 */
import { createRequire } from 'module';
import http from 'http';
import { spawnSync } from 'child_process';
import { existsSync, readFileSync, statSync } from 'fs';
import { dirname, extname, join } from 'path';
import { fileURLToPath } from 'url';
import { answerRpc, answerAdminFunction, makeAdminState, ADMIN_ID, ADMIN_EMAIL } from '../fixtures/adminRpc.js';

const require = createRequire('/home/user/kochav-hashulchan-app/');
export const { chromium, devices } = require('playwright');

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MOCK = 'https://mock.supabase.test';
export const PROD_HOST = 'dtvumvfeeldhwrsnebsh.supabase.co';
// QA_ADMIN_OUT: a build of one's own — parallel worktrees building into the
// one shared folder measured each other's panels (195.7b, 22.12).
export const DEFAULT_OUT = process.env.QA_ADMIN_OUT || '/tmp/unica-admin-mock-dist';

/** Build the admin site into `out` with the mock server address (never a real credential). */
export function buildAdmin({ out = DEFAULT_OUT, reuse = false } = {}) {
  if (reuse && existsSync(join(out, 'index.html'))) return;
  const r = spawnSync('npx', ['vite', 'build', '--config', 'vite.admin.config.js', '--outDir', out, '--emptyOutDir'], {
    cwd: REPO, encoding: 'utf8', env: { ...process.env, VITE_SUPABASE_URL: MOCK, VITE_SUPABASE_ANON_KEY: 'dummy-anon-key' } });
  if (r.status !== 0) { console.log(r.stdout, r.stderr); process.exit(1); }
}

/**
 * The toml's [[headers]] blocks as [{ path, values }]. The production Supabase
 * host is swapped for the mock host, so a request the CSP would block in
 * production is blocked here too. `mutate(values, path)` may edit a block
 * (the prove-fail of qa/adminCsp.mjs uses it).
 */
export function siteHeaders({ mutate } = {}) {
  const toml = readFileSync(join(REPO, 'admin-site', 'netlify.toml'), 'utf8');
  const blocks = [...toml.matchAll(/\[\[headers\]\]\s*for = "([^"]+)"\s*\[headers\.values\]([\s\S]*?)(?=\n\[\[|$)/g)];
  return blocks.map(([, path, body]) => {
    const values = Object.fromEntries([...body.matchAll(/^\s*([\w-]+) = "(.*)"\s*$/gm)]
      .map(([, k, v]) => [k, v.split(PROD_HOST).join(MOCK.replace('https://', ''))]));
    if (mutate) mutate(values, path);
    return { path, values };
  });
}

/** The toml's [[redirects]] as [{ from, to, status, force }], in file order. */
export function siteRedirects() {
  const toml = readFileSync(join(REPO, 'admin-site', 'netlify.toml'), 'utf8');
  return [...toml.matchAll(/\[\[redirects\]\]([\s\S]*?)(?=\n\[|\n#|$)/g)].map(([, body]) => {
    const v = Object.fromEntries([...body.matchAll(/^\s*(\w+) = "?([^"\n]*)"?\s*$/gm)].map(([, k, x]) => [k, x]));
    return { from: v.from, to: v.to, status: Number(v.status), force: v.force === 'true' };
  });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };

/** Serve `out` with `headers`; resolves to { base, close }. */
export async function serveAdmin(out, headers, redirects = siteRedirects()) {
  const glob = (p) => new RegExp('^' + p.replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$');
  // The file a path names on Netlify: `/` and a folder answer with index.html.
  const fileAt = (url) => {
    const f = join(out, url.endsWith('/') ? url + 'index.html' : url);
    return f.startsWith(out) && existsSync(f) && !statSync(f).isDirectory() ? f : null;
  };
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    let file = null;
    for (const r of redirects) {
      if (!glob(r.from).test(url)) continue;
      if (!r.force && fileAt(url)) break;          // shadowed: the file answers
      if (r.status >= 300 && r.status < 400) { res.writeHead(r.status, { Location: r.to }); return res.end(); }
      file = fileAt(r.to);
      break;
    }
    file ??= fileAt(url);
    if (!file) { res.writeHead(404); return res.end('not found'); }
    const merged = {};
    for (const h of headers) {
      if (!glob(h.path).test(url)) continue;
      for (const [k, v] of Object.entries(h.values)) {
        const key = k.toLowerCase();
        merged[key] = merged[key] && merged[key].v !== v ? { k, v: `${merged[key].v}, ${v}` } : { k, v };
      }
    }
    for (const { k, v } of Object.values(merged)) res.setHeader(k, v);
    res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const EXP = Math.floor(Date.now() / 1000) + 3600;
export const USER = { id: ADMIN_ID, aud: 'authenticated', role: 'authenticated', email: ADMIN_EMAIL, email_confirmed_at: '2026-08-01T00:00:00Z',
  app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-08-01T00:00:00Z' };
const tokenFor = (aal) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: ADMIN_ID, role: 'authenticated', aal, exp: EXP, email: ADMIN_EMAIL })}.c2ln`;
const TOKEN = tokenFor('aal1');
export { TOKEN };
export const SESSION = { access_token: TOKEN, token_type: 'bearer', expires_in: 3600, expires_at: EXP, refresh_token: 'fake-refresh', user: USER };

/** Returns openPage(browser, opts) → { page, context, log, state } for a site served at `base`. */
export function makeOpenPage(base) {
  return async function openPage(browser, { session = true, viewport, device, contextOptions, notMigrated = false, whoami = 'admin', stateOpts = {}, profileRole = 'admin', longEmails = false, fnMode = 'ok', mfa: mfaOpts = null } = {}) {
    const context = await browser.newContext(device ? { ...devices[device] } : contextOptions ?? { viewport });
    if (session) await context.addInitScript((s) => { try { localStorage.setItem('unica-admin-auth', JSON.stringify(s)); } catch { /* private mode */ } }, SESSION);
    await context.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const log = { rpc: [], tables: [], auth: [], unmocked: [], outside: [], console: [], functions: [] };
    const state = makeAdminState(stateOpts);
    // GoTrue's MFA endpoints (spec night2 §8.5), stateful, only when asked for:
    //   mfa: { factors: [{ id, friendly_name, status: 'verified' }], aal: 'aal1' }
    // enrol adds an unverified factor; a verify with code 123456 marks it
    // verified and answers a session whose (unsigned) token says aal2. With
    // mfa set, admin_whoami follows it: a verified factor and an aal1 token →
    // 42501 "mfa required", like admin_assert.
    const mfa = mfaOpts ? { factors: (mfaOpts.factors ?? []).map((f) => ({ factor_type: 'totp', created_at: '2026-12-01T07:00:00Z', updated_at: '2026-12-01T07:00:00Z', ...f })), aal: mfaOpts.aal ?? 'aal1', seq: 0 } : null;
    state.mfa = mfa;
    const verifiedNow = () => !!mfa && mfa.factors.some((f) => f.status === 'verified');
    const sessionNow = () => (mfa ? { ...SESSION, access_token: tokenFor(mfa.aal), user: { ...USER, factors: mfa.factors } } : SESSION);
    await context.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.origin === base) return route.continue();
      if (u.origin !== MOCK) { log.outside.push(u.href); return route.abort(); }
      const json = (status, body, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', ...headers }, body: body === undefined ? '' : JSON.stringify(body) });
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
      if (u.pathname.startsWith('/auth/v1/')) {
        log.auth.push({ method: route.request().method(), path: u.pathname, body: route.request().postData() });
        if (u.pathname === '/auth/v1/user') return json(200, mfa ? { ...USER, factors: mfa.factors } : USER);
        if (u.pathname === '/auth/v1/token') return json(200, sessionNow());
        if (u.pathname === '/auth/v1/logout') return json(204);
        if (mfa && u.pathname.startsWith('/auth/v1/factors')) {
          const method = route.request().method();
          let body = {};
          try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* none */ }
          const [, id, verb] = u.pathname.match(/^\/auth\/v1\/factors(?:\/([\w-]+))?(?:\/(\w+))?$/) ?? [];
          if (!id && method === 'POST') {
            const fid = `f-${++mfa.seq}`;
            mfa.factors = mfa.factors.filter((f) => f.status === 'verified');
            mfa.factors.push({ id: fid, friendly_name: body.friendly_name, factor_type: 'totp', status: 'unverified', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
            return json(200, { id: fid, type: 'totp', friendly_name: body.friendly_name,
              totp: { qr_code: "<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><rect width='120' height='120' fill='white'/><rect x='10' y='10' width='30' height='30'/></svg>", secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x' } });
          }
          if (id && verb === 'challenge') return json(200, { id: `ch-${id}`, type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
          if (id && verb === 'verify') {
            if (body.code !== '123456') return json(422, { code: 'mfa_verification_failed', error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered', message: 'Invalid TOTP code entered' });
            mfa.factors = mfa.factors.map((f) => (f.id === id ? { ...f, status: 'verified' } : f));
            mfa.aal = 'aal2';
            return json(200, sessionNow());
          }
          if (id && method === 'DELETE') { mfa.factors = mfa.factors.filter((f) => f.id !== id); return json(200, { id }); }
        }
        return json(200, {});
      }
      // The admin-user-action edge function (spec night2 §4.1), in `fnMode`:
      // ok | notDeployed | mfa | forbidden | invalid | notMigrated | failed.
      if (u.pathname === '/functions/v1/admin-user-action') {
        let body = null;
        try { body = JSON.parse(route.request().postData() || 'null'); } catch { /* not JSON */ }
        const a = answerAdminFunction(body, state, { mode: fnMode });
        log.functions.push({ body, mode: fnMode, status: a.status, auth: route.request().headers().authorization ?? null });
        return json(a.status, a.body);
      }
      const rpcName = u.pathname.match(/^\/rest\/v1\/rpc\/([\w]+)$/)?.[1];
      if (rpcName) {
        let args = {};
        try { args = JSON.parse(route.request().postData() || '{}'); } catch { /* GET rpc */ }
        // Guard states (spec §4.17): admin_whoami answers as a non-admin, an
        // MFA-protected account, or a failing server, on request.
        const WHOAMI = { notAdmin: [403, { code: '42501', message: 'admin only' }], mfa: [403, { code: '42501', message: 'mfa required' }], fail: [500, { code: 'XX000', message: 'boom' }] };
        if (rpcName === 'admin_whoami' && mfa && !notMigrated) {
          log.rpc.push({ name: rpcName, args, status: verifiedNow() && mfa.aal !== 'aal2' ? 403 : 200 });
          if (verifiedNow() && mfa.aal !== 'aal2') return json(403, { code: '42501', message: 'mfa required', details: null, hint: null });
          return json(200, { user_id: ADMIN_ID, role: 'admin', email: ADMIN_EMAIL, aal: mfa.aal, mfa_enrolled: verifiedNow() });
        }
        if (rpcName === 'admin_whoami' && WHOAMI[whoami] && !notMigrated) {
          log.rpc.push({ name: rpcName, args, status: WHOAMI[whoami][0] });
          return json(WHOAMI[whoami][0], { ...WHOAMI[whoami][1], details: null, hint: null });
        }
        const a = answerRpc(rpcName, args, state, { notMigrated });
        log.rpc.push({ name: rpcName, args, status: a.status });
        if (a.unmocked) log.unmocked.push(rpcName);
        return json(a.status, longEmails ? lengthenEmails(a.body) : a.body);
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
  };
}

/* `longEmails`: every fixture address becomes a real-world long one, 62–67
   characters ("dana.cohen.eventsandcelebrationsteam@mailexamplecompanyisrael.co.il"),
   with no hyphen — a hyphen is a line-break opportunity and hides the bug. The
   fixtures' 16–22-character addresses hid a sideways scroll on four phone
   screens: an unbreakable LTR address wider than the card (review 13.12; about
   60 characters was enough). */
export const LONG_EMAIL_TAIL = '.eventsandcelebrationsteam@mailexamplecompanyisrael.co.il';
export function lengthenEmails(v) {
  if (typeof v === 'string') return /^[\w.+-]+@example\.com$/.test(v) ? v.replace(/@example\.com$/, LONG_EMAIL_TAIL) : v;
  if (Array.isArray(v)) return v.map(lengthenEmails);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, lengthenEmails(x)]));
  return v;
}

/* Horizontal overflow, the RTL way (CLAUDE.md): try to scroll far left and see
   whether the page moved. scrollWidth lies; scrollTo(9999) is blind in RTL. */
export const hScroll = (page) => page.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x; });

/** The spec's rule: no direct table request except the guard's profiles.role
 *  fallback (night2 §2.7: the templates screen is on RPCs now). */
export const ALLOWED_TABLE = (t) => t.table === 'profiles' && t.method === 'GET' && t.select === 'role';

export const launch = () => chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

/** A check list that prints as it goes; `done()` prints the total and exits. */
export function checklist() {
  const checks = [];
  const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + String(detail).slice(0, 400) : ''}`); };
  const done = (extra = '') => {
    const failed = checks.filter((c) => !c).length;
    if (extra) console.log(extra);
    console.log(failed ? `\n${failed} FAILED of ${checks.length}` : `\nall ${checks.length} passed`);
    process.exit(failed ? 1 : 0);
  };
  return { pass, done, checks };
}
