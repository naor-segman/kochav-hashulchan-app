/* Bundle separation (WORKPLAN 176, spec §9.7 / §10.4).
 *
 *   1. The admin site's build carries no customer screen, no consent banner,
 *      no analytics, no service worker and no Stripe code.
 *   2. The customer site's ENTRY chunk did not move: within ±1 kB of the same
 *      chunk built from the commit this branch started from.
 *
 * Every "absent from the admin build" check has a positive control — the
 * same marker must be FOUND in the customer build — because a minifier that
 * renamed the marker would otherwise make the check pass on anything.
 *
 *   node qa/adminBundle.mjs                 # builds all three
 *   node qa/adminBundle.mjs --no-build      # reuse the last builds
 *   node qa/adminBundle.mjs --admin <dir>   # judge an admin build made elsewhere (prove-fail)
 *
 * The base build is made in a throwaway git worktree at BASE (node_modules
 * symlinked from the main checkout) and cached under /tmp.
 */
import { spawnSync } from 'child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'fs';
import { join } from 'path';
import { REPO, DEFAULT_OUT, MOCK, buildAdmin, checklist } from './lib/adminMock.mjs';

const BASE = 'e4219255d5294b2960bdcfed437a6750842274ff';   // main before track 1 (#140)
const CUST = '/tmp/unica-cust-dist';
const CUST_BASE = `/tmp/unica-cust-base-${BASE.slice(0, 8)}`;
const BASE_WT = `/tmp/unica-base-wt-${BASE.slice(0, 8)}`;
const flag = (f) => process.argv.includes(f);
const at = process.argv.indexOf('--admin');
const ADMIN = at > 0 ? process.argv[at + 1] : DEFAULT_OUT;
const { pass, done } = checklist();
const ENV = { ...process.env, VITE_SUPABASE_URL: MOCK, VITE_SUPABASE_ANON_KEY: 'dummy-anon-key' };

function viteBuild(cwd, out) {
  const r = spawnSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd, encoding: 'utf8', env: ENV });
  if (r.status !== 0) { console.log(r.stdout, r.stderr); process.exit(1); }
}

if (at < 0) buildAdmin({ out: ADMIN, reuse: flag('--no-build') && existsSync(join(ADMIN, 'index.html')) });
if (!flag('--no-build') || !existsSync(join(CUST, 'index.html'))) viteBuild(REPO, CUST);
if (!existsSync(join(CUST_BASE, 'index.html'))) {
  if (!existsSync(BASE_WT)) {
    const r = spawnSync('git', ['worktree', 'add', '--detach', BASE_WT, BASE], { cwd: REPO, encoding: 'utf8' });
    if (r.status !== 0) { console.log(r.stderr); process.exit(1); }
    symlinkSync('/home/user/kochav-hashulchan-app/node_modules', join(BASE_WT, 'node_modules'));
  }
  viteBuild(BASE_WT, CUST_BASE);
  spawnSync('git', ['worktree', 'remove', '--force', BASE_WT], { cwd: REPO });
  rmSync(BASE_WT, { recursive: true, force: true });
}

/** Every file under a dist, as [relative path, text-or-null]. */
function files(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const full = join(d, e);
      if (statSync(full).isDirectory()) walk(full);
      else out.push([full.slice(dir.length + 1), /\.(js|css|html|webmanifest|json|txt)$/.test(e) ? readFileSync(full, 'utf8') : null]);
    }
  };
  walk(dir);
  return out;
}
const admin = files(ADMIN);
const cust = files(CUST);
const js = (fs) => fs.filter(([p]) => p.endsWith('.js')).map(([, t]) => t).join('\n');
const adminJs = js(admin);
const custJs = js(cust);

pass('read both builds (an empty read passes everything)', adminJs.length > 100_000 && custJs.length > adminJs.length, `${adminJs.length} / ${custJs.length} bytes of JS`);

// 1. absent from the admin build, present in the customer build
const MARKERS = [
  ['SeatingScreen (a string only its chunk carries)', 'העבירו אורחים ידנית'],
  ['SeatingScreen (a second string)', 'חשבו מחדש'],
  ['ConsentBanner', 'הסכמה לשימוש בעוגיות'],
  ['initAnalytics / the GA loader', 'googletagmanager.com/gtag/js'],
  ['registerSW / workbox-window', 'serviceWorker'],
  // Not a bare /stripe/i (195.7b): the admin's guest-list export loads xlsx on
  // demand, and xlsx names Excel's fill patterns "HorzStripe", "DiagStripe"…
  // Stripe the payment code is a word of its own, or isStripeConfigured.
  ['Stripe', /isStripeConfigured|(?<![A-Za-z])stripe/i],
];
for (const [what, m] of MARKERS) {
  const has = (t) => (m instanceof RegExp ? m.test(t) : t.includes(m));
  pass(`${what}: in the customer build (the control) and NOT in the admin build`, has(custJs) && !has(adminJs),
    `customer ${has(custJs) ? 'has' : 'LACKS'} it · admin ${has(adminJs) ? 'HAS' : 'lacks'} it`);
}
const names = (fs) => fs.map(([p]) => p);
pass('no customer screen chunk, no sw.js, registerSW.js or manifest in the admin build',
  names(cust).some((p) => /^assets\/SeatingScreen-/.test(p)) && names(cust).includes('sw.js')
  && !names(admin).some((p) => /SeatingScreen|ConsentBanner|^sw\.js$|registerSW|workbox|manifest\.webmanifest/.test(p)),
  names(admin).join(', '));
const adminHtml = admin.find(([p]) => p === 'index.html')?.[1] ?? '';
pass('the admin index.html: noindex, no manifest, no inline script', /<meta name="robots" content="noindex,\s*nofollow"/.test(adminHtml)
  && !/rel="manifest"/.test(adminHtml) && !/<script(?![^>]*\bsrc=)[^>]*>/.test(adminHtml), adminHtml.match(/<script[^>]*>/g)?.join(' '));
pass('the dev-only config hint did not ship (VITE_ names stay in dev)', !/VITE_SUPABASE/.test(adminJs));

// 2. the customer entry chunk did not move
const entry = (dir) => {
  const src = readFileSync(join(dir, 'index.html'), 'utf8').match(/<script type="module"[^>]*src="\/(assets\/index-[^"]+\.js)"/)?.[1];
  return src ? { src, bytes: statSync(join(dir, src)).size } : null;
};
const now = entry(CUST), was = entry(CUST_BASE);
pass(`the customer entry chunk is within ±1 kB of ${BASE.slice(0, 7)}`, now && was && Math.abs(now.bytes - was.bytes) <= 1024,
  `${was?.bytes} → ${now?.bytes} bytes (${now && was ? (now.bytes - was.bytes >= 0 ? '+' : '') + (now.bytes - was.bytes) : '?'})`);

done();
