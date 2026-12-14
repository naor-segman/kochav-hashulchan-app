/* After deploying admin-user-action: does the browser get to READ its answers
 * from the panel's addresses? (WORKPLAN 176, review 14.12.)
 *
 * WHY. The function echoes Access-Control-Allow-Origin only for an origin
 * listed in the ADMIN_ORIGINS secret. A missing entry, a typo or a trailing
 * slash ("https://unica-plan-admin.netlify.app/") is not an error anywhere:
 * the browser withholds the answer, supabase-js raises FunctionsFetchError,
 * and the panel says "אין חיבור לשרת" for block, delete and cleanup. (A secret
 * that is not set AT ALL answers 503 not_configured, readable — see
 * _shared/adminUserAction.js; this script names that case too.)
 *
 * WHAT. A CORS preflight (OPTIONS — the handler answers it before reading a
 * body or a token, so nothing runs and nothing is written) from each admin
 * origin, and one from a foreign origin:
 *   - each admin origin: 2xx, Allow-Origin === that origin, Allow-Headers
 *     carries authorization
 *   - the foreign origin: no Allow-Origin (if it IS echoed, the secret is not
 *     set)
 *   - 404 everywhere: the function is not deployed
 *
 *   node qa/adminCorsLive.mjs [--url <functions/v1/admin-user-action URL>]
 *                             [--origins a,b,c]
 *   node qa/adminCorsLive.mjs --self-test
 *
 * Requests go through curl, so the agent proxy and its CA apply as they do
 * for any curl here. --self-test serves the real handler locally under three
 * secrets — correct, unset, one origin with a trailing slash — and shows the
 * check passing on the first and failing on the other two.
 */
import http from 'http';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { checklist } from './lib/adminMock.mjs';
import { handleAdminUserAction } from '../supabase/functions/_shared/adminUserAction.js';

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const DEFAULT_URL = 'https://dtvumvfeeldhwrsnebsh.supabase.co/functions/v1/admin-user-action';
// The runbook's value for the secret (WORKPLAN 176, morning step 3).
export const DEFAULT_ORIGINS = ['https://unica-plan-admin.netlify.app', 'https://admin.plan.unica-events.co.il', 'https://plan.unica-events.co.il'];
const FOREIGN = 'https://cors-check.example.invalid';

/** One preflight through curl → { status, headers } (header names lower-cased).
 *  Async: under --self-test the handler is served from THIS process. */
async function preflight(url, origin, { local = false } = {}) {
  const r = await promisify(execFile)('curl', ['-sS', '-o', '/dev/null', '-D', '-', '--max-time', '20', ...(local ? ['--noproxy', '*'] : []),
    '-X', 'OPTIONS', '-H', `Origin: ${origin}`, '-H', 'Access-Control-Request-Method: POST',
    '-H', 'Access-Control-Request-Headers: authorization, apikey, content-type, x-client-info', url], { encoding: 'utf8' })
    .catch((e) => ({ failed: String(e.stderr || e.message).trim() }));
  if (r.failed !== undefined) return { status: 0, headers: {}, error: r.failed };
  const blocks = r.stdout.trim().split(/\r?\n\r?\n/);
  const last = blocks[blocks.length - 1].split(/\r?\n/);      // after any proxy CONNECT block
  const status = Number((last[0].match(/^HTTP\/\S+\s+(\d+)/) || [])[1] || 0);
  const headers = {};
  for (const line of last.slice(1)) { const m = line.match(/^([^:]+):\s*(.*)$/); if (m) headers[m[1].toLowerCase()] = m[2]; }
  return { status, headers };
}

/** The checks, as [name, ok, detail] rows — no printing, so --self-test can count them. */
export async function checkOrigins(url, origins, opts = {}) {
  const rows = [];
  const foreign = await preflight(url, FOREIGN, opts);
  const answers = [];
  for (const o of origins) answers.push([o, await preflight(url, o, opts)]);
  if ([foreign, ...answers.map(([, a]) => a)].every((a) => a.status === 404)) {
    rows.push(['the function answers (404 everywhere: not deployed)', false, url]);
    return rows;
  }
  for (const [o, a] of answers) {
    const acao = a.headers['access-control-allow-origin'] ?? null;
    const hdrs = (a.headers['access-control-allow-headers'] ?? '').toLowerCase();
    rows.push([`${o} — preflight allowed, the answer is readable`, a.status >= 200 && a.status < 300 && acao === o && hdrs.includes('authorization'),
      a.error ?? `status ${a.status}, allow-origin ${acao ?? '(none)'}${acao === null ? ' — not in ADMIN_ORIGINS, or listed with a typo / trailing slash' : ''}`]);
  }
  const fAcao = foreign.headers['access-control-allow-origin'] ?? null;
  rows.push([`a foreign origin gets no Allow-Origin`, fAcao === null,
    fAcao === null ? `status ${foreign.status}` : `echoed ${fAcao} — the ADMIN_ORIGINS secret is not set (every action answers 503 not_configured)`]);
  return rows;
}

async function serveHandler(env) {
  const server = http.createServer(async (req, res) => {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const out = await handleAdminUserAction(new Request(`http://local${req.url}`, { method: req.method, headers }), {
      env, log: { error: () => {} },
      userClient: () => { throw new Error('a preflight must never build a client'); },
      serviceClient: () => { throw new Error('a preflight must never build a client'); },
    });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(await out.text());
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/functions/v1/admin-user-action` };
}

const { pass, done } = checklist();
if (process.argv.includes('--self-test')) {
  const cases = [
    ['the runbook value', DEFAULT_ORIGINS.join(','), true],
    ['ADMIN_ORIGINS not set', '', false],
    ['one origin with a trailing slash', DEFAULT_ORIGINS.map((o, i) => (i === 0 ? `${o}/` : o)).join(','), false],
  ];
  for (const [label, secret, shouldPass] of cases) {
    const { server, url } = await serveHandler({ ADMIN_ORIGINS: secret });
    try {
      const rows = await checkOrigins(url, DEFAULT_ORIGINS, { local: true });
      const failed = rows.filter(([, ok]) => !ok);
      pass(`self-test, ${label}: the check ${shouldPass ? 'passes' : 'fails'}`, shouldPass ? failed.length === 0 : failed.length > 0,
        failed.map(([n, , d]) => `${n}: ${d}`).join(' | ') || `${rows.length} rows ok`);
    } finally {
      server.close();
    }
  }
} else {
  const url = arg('--url') ?? DEFAULT_URL;
  const origins = (arg('--origins') ?? DEFAULT_ORIGINS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
  console.log(`preflight → ${url}`);
  for (const [name, ok, detail] of await checkOrigins(url, origins)) pass(name, ok, detail);
}
done();
