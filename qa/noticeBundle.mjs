/* The owner's site notice in the customer build (WORKPLAN 176, spec night2 §6.6).
 *
 *   1. No GuestApp chunk — nor anything it imports — carries `site_notice`
 *      (guest pages keep the host's theme; the notice is never there). The
 *      positive control: SOME customer chunk does carry it, or the check would
 *      pass on a build that dropped the feature.
 *   2. The customer entry chunk names no admin_* function it did not already.
 *   3. The entry chunk and the App chunk (where the notice lives) each grow by
 *      at most 3 kB gzip against BASE — printed before → after.
 *
 *   node qa/noticeBundle.mjs              # builds HEAD and (once, cached) BASE
 *   node qa/noticeBundle.mjs --no-build   # reuse the HEAD build
 *   node qa/noticeBundle.mjs --dist <dir> # judge a build made elsewhere (prove-fail)
 */
import { spawnSync } from 'child_process';
import { existsSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'fs';
import { gzipSync } from 'zlib';
import { join } from 'path';
import { REPO, MOCK, checklist } from './lib/adminMock.mjs';

const BASE = '895e74c54f49154f1c529b0328600b90ed317173';   // track 1's last commit, before the notice
const flag = (f) => process.argv.includes(f);
const di = process.argv.indexOf('--dist');
const CUST = di > 0 ? process.argv[di + 1] : '/tmp/unica-notice-cust-dist';
const CUST_BASE = `/tmp/unica-notice-base-${BASE.slice(0, 8)}`;
const BASE_WT = `/tmp/unica-notice-wt-${BASE.slice(0, 8)}`;
const ENV = { ...process.env, VITE_SUPABASE_URL: MOCK, VITE_SUPABASE_ANON_KEY: 'dummy-anon-key' };
const { pass, done } = checklist();

function viteBuild(cwd, out) {
  const r = spawnSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd, encoding: 'utf8', env: ENV });
  if (r.status !== 0) { console.log(r.stdout, r.stderr); process.exit(1); }
}
if (di < 0 && (!flag('--no-build') || !existsSync(join(CUST, 'index.html')))) viteBuild(REPO, CUST);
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

const assets = (dir) => readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.js'));
const read = (dir, f) => readFileSync(join(dir, 'assets', f), 'utf8');
const entryOf = (dir) => readFileSync(join(dir, 'index.html'), 'utf8').match(/<script type="module"[^>]*src="\/assets\/(index-[^"]+\.js)"/)?.[1];
const chunk = (dir, name) => assets(dir).find((f) => new RegExp(`^${name}-[\\w-]+\\.js$`).test(f));
/** A chunk and everything it imports statically (relative imports in the minified code). */
function closure(dir, start) {
  const seen = new Set();
  const walk = (f) => {
    if (!f || seen.has(f)) return;
    seen.add(f);
    const t = read(dir, f);
    for (const m of t.matchAll(/(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g)) walk(m[1]);
  };
  walk(start);
  return [...seen];
}
const gz = (dir, f) => gzipSync(readFileSync(join(dir, 'assets', f))).length;

// 1. guest side
const guest = chunk(CUST, 'GuestApp');
const guestSide = closure(CUST, guest);
const carriers = assets(CUST).filter((f) => read(CUST, f).includes('site_notice'));
pass('the control: some customer chunk carries site_notice', carriers.length > 0, carriers.join(', '));
pass('found the GuestApp chunk and its imports', !!guest && guestSide.length > 1, `${guestSide.length} chunks from ${guest}`);
const leak = guestSide.filter((f) => read(CUST, f).includes('site_notice'));
pass('no GuestApp-side chunk carries site_notice', leak.length === 0, leak.join(', ') || 'none');

// 2. admin_* names in the entry
const names = (dir) => new Set(read(dir, entryOf(dir)).match(/admin_[a-z_]+/g) ?? []);
const was = names(CUST_BASE), now = names(CUST);
const added = [...now].filter((n) => !was.has(n));
pass('the entry chunk names no admin_* function it did not already', added.length === 0, added.join(', ') || `${now.size} before and after`);

// 3. sizes
for (const [label, pick] of [['entry', entryOf], ['App', (d) => chunk(d, 'App')]]) {
  const a = pick(CUST_BASE), b = pick(CUST);
  const before = a ? gz(CUST_BASE, a) : NaN, after = b ? gz(CUST, b) : NaN;
  pass(`the ${label} chunk grows ≤ 3 kB gzip`, Number.isFinite(before) && Number.isFinite(after) && after - before <= 3072,
    `${before} → ${after} bytes gzip (${after - before >= 0 ? '+' : ''}${after - before})`);
}
done();
