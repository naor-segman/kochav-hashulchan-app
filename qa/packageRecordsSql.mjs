/* Package records — 20261222100400_package_records (WORKPLAN 195.8) — on a
 * real PostgreSQL 16: every earlier migration replayed in order, then this one
 * and everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/n3rec-pg QA_PG_PORT=7243 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/n3rec-pg QA_PG_PORT=7243 node qa/packageRecordsSql.mjs
 *   QA_PG_DIR=/tmp/n3rec-pg QA_PG_PORT=7243 node qa/packageRecordsSql.mjs --prove-fail
 *
 * Acts the way PostgREST does: `set local role authenticated` (or anon) with
 * `request.jwt.claims`. --prove-fail edits the migration ON DISK from bytes
 * held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';
import { FIXTURES, makeAdminState, IDS } from './fixtures/adminRpc.js';

const NEW = '20261222100400_package_records.sql';
const DB = 'pkgrecords';
const SELF = fileURLToPath(import.meta.url);

// ── prove-fail ───────────────────────────────────────────────────────────────
if (process.argv.includes('--prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: 'admin_set_event_records without its admin_assert',
      from: /(create or replace function public\.admin_set_event_records[\s\S]*?)perform public\.admin_assert\('write'\);/, to: '$1' },
    { name: 'admin_event_records without its admin_assert',
      from: /(create or replace function public\.admin_event_records[\s\S]*?)perform public\.admin_assert\('read'\);/, to: '$1' },
    { name: 'event_records granted to anon',
      from: 'revoke all on function public.event_records(uuid) from public, anon;', to: 'grant execute on function public.event_records(uuid) to anon;' },
    { name: 'event_records without the ownership check',
      from: "e.id = p_event and (e.user_id = (select auth.uid()) or public.is_admin())", to: 'e.id = p_event' },
    { name: 'the write is not logged',
      from: /v_audit := public\.admin_log\('records\.set'[\s\S]*?v_after, p_note\);/, to: 'v_audit := null;' },
    // 'the declined are counted' was a mutant here until 30.12: they ARE
    // counted now (195 decision 27b), by 20261230100400_records_block, which
    // replaces event_records_used and is proved by qa/recordsBlockSql.mjs.
    { name: 'an expired purchase still names the records',
      file: '20261230100500_followup_fixes.sql',   // account_delete_begin / event_purchased_records live there since the review of 30.12
      from: /(create or replace function public\.event_purchased_records[\s\S]*?)and \(s\.expires_at is null or s\.expires_at > now\(\)\)/, to: '$1' },
  ];
  let allRed = true;
  const others = new Map();
  try {
    for (const m of mutants) {
      // `file`: a mutant of a function whose live definition is in a later
      // migration is aimed there (review of 30.12 redefined some).
      const target = m.file ? `${MIGDIR}/${m.file}` : file;
      if (m.file && !others.has(target)) others.set(target, readFileSync(target));
      const src = m.file ? others.get(target).toString() : text;
      const mutated = typeof m.from === 'string' ? src.split(m.from).join(m.to) : src.replace(m.from, m.to);
      if (mutated === src) { console.log(`✗ mutation "${m.name}" did not apply`); allRed = false; continue; }
      writeFileSync(target, mutated);
      const r = spawnSync('node', [SELF], { encoding: 'utf8', maxBuffer: 1 << 26, env: process.env });
      writeFileSync(target, m.file ? others.get(target) : orig);
      const red = r.status !== 0;
      allRed &&= red;
      const why = (r.stdout.split('\n').filter(l => l.startsWith('✗')).slice(0, 2).join(' | ')) || r.stderr.slice(0, 200);
      console.log(`${red ? '✓' : '✗'} mutant "${m.name}" → ${red ? 'RED' : 'still green'}  — ${why.slice(0, 300)}`);
    }
  } finally {
    writeFileSync(file, orig);
    for (const [f, bytes] of others) writeFileSync(f, bytes);
  }
  const back = readFileSync(file).equals(orig) && [...others].every(([f, bytes]) => readFileSync(f).equals(bytes));
  console.log(`migration restored byte for byte: ${back}`);
  process.exit(allRed && back ? 0 : 1);
}

// ── plumbing ─────────────────────────────────────────────────────────────────
const checks = [];
const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const q = (sql) => psql(DB, sql);
const roleOf = (who) => who === 'anon' ? `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`
  : `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated' })}';`;
function sh(sql, who) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${roleOf(who)} ${sql}; commit;`, encoding: 'utf8' });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1], err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr };
}
const J = (r) => { if (!r.ok) throw new Error(`${r.state} ${r.err}`); return JSON.parse(r.out || 'null'); };

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';   // admin
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';   // customer: free event + paid event
const C = 'cccccccc-0000-4000-8000-00000000000c';   // another customer
const EF = '11111111-1111-4111-8111-111111111111';  // B, free, 4 rows (1 declined, 1 null)
const EP = '22222222-2222-4222-8222-222222222222';  // B, bought for 300
const EX = '33333333-3333-4333-8333-333333333333';  // B, an expired purchase only
const EC = '44444444-4444-4444-8444-444444444444';  // C's
const NOPE = '99999999-9999-4999-8999-999999999999';

// ── build ────────────────────────────────────────────────────────────────────
newDb(DB);
const base = applyAll(DB, allMigs().filter(f => f < NEW), { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok).map(r => r.f + ' ' + r.err.slice(0, 300))); process.exit(1); }
const LATER = allMigs().filter(f => f >= NEW);
for (let i = 0; i < 2; i++) {
  for (const f of LATER) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n').filter(l => /ERROR/.test(l)).join(' '));
  }
}
console.log(q('select version()').split(' ').slice(0, 2).join(' '), '(local)  ·  production: PostgreSQL 17.6');

q(`insert into auth.users (id, email) values ('${A}', 'admin@x.test'), ('${B}', 'b@x.test'), ('${C}', 'c@x.test')`);
q(`update public.profiles set role = 'admin' where id = '${A}'`);
const guests = JSON.stringify({ guests: [
  { id: 'g1', name: 'א', count: 4 }, { id: 'g2', name: 'ב', rsvp: 'declined' },
  null, { id: 'g3', name: 'ג', rsvp: 'yes', count: 2 }] }).replace(/'/g, "''");
q(`insert into public.events (id, user_id, name, type, payload) values
   ('${EF}', '${B}', 'חינם', 'חתונה', '${guests}'::jsonb),
   ('${EP}', '${B}', 'שולם', 'חתונה', '{}'::jsonb),
   ('${EX}', '${B}', 'פג', 'חתונה', '{}'::jsonb),
   ('${EC}', '${C}', 'של סי', 'חתונה', '{}'::jsonb)`);
q(`insert into public.subscriptions (user_id, event_id, plan, status, records, expires_at, created_at) values
   ('${B}', '${EP}', 'pro', 'active', 300, null, now() - interval '2 days'),
   ('${B}', '${EX}', 'pro', 'active', 500, now() - interval '1 day', now() - interval '3 days')`);

// ── 1. the shape ─────────────────────────────────────────────────────────────
{
  const col = q(`select data_type || ':' || is_nullable from information_schema.columns where table_name = 'subscriptions' and column_name = 'records'`);
  pass('subscriptions.records exists, integer, nullable', col === 'integer:YES', col);
  const bad = sh(`update public.subscriptions set records = 0 where event_id = '${EP}'`, B);
  const raw = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-c', `update public.subscriptions set records = 0 where event_id = '${EP}'`], { encoding: 'utf8' });
  pass('records = 0 is refused by the CHECK (even as the owner of the table)', raw.status !== 0 && /subscriptions_records_range/.test(raw.stderr), raw.stderr.trim().slice(0, 120));
  // A customer cannot write their own purchase (RLS: select-only policy).
  pass('a customer updating their own purchase changes nothing', bad.ok && q(`select records from public.subscriptions where event_id = '${EP}'`) === '300');
  const rls = q(`select relrowsecurity from pg_class where oid = 'public.event_record_overrides'::regclass`);
  pass('event_record_overrides has RLS on', rls === 't');
  const pols = q(`select count(*) from pg_policies where tablename = 'event_record_overrides'`);
  pass('… and no policies (admin goes through the RPCs only)', pols === '0', pols);
  const tblPriv = JSON.parse(q(`select json_build_object(
     'anon', has_table_privilege('anon', 'public.event_record_overrides', 'select') or has_table_privilege('anon', 'public.event_record_overrides', 'insert'),
     'auth', has_table_privilege('authenticated', 'public.event_record_overrides', 'select') or has_table_privilege('authenticated', 'public.event_record_overrides', 'insert'))`));
  pass('no table grant to anon or authenticated', !tblPriv.anon && !tblPriv.auth, JSON.stringify(tblPriv));
}

// ── 2. grants ────────────────────────────────────────────────────────────────
{
  const fns = ['event_records(uuid)', 'admin_event_records(uuid)', 'admin_set_event_records(uuid, integer, text)',
               'event_purchased_records(uuid)', 'event_records_used(jsonb)'];
  const g = Object.fromEntries(fns.map(f => [f, JSON.parse(q(`select json_build_object(
     'anon', has_function_privilege('anon', 'public.${f}', 'execute'),
     'auth', has_function_privilege('authenticated', 'public.${f}', 'execute'),
     'pub', exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                     where p.oid = 'public.${f}'::regprocedure and x.grantee = 0))`))]));
  for (const f of fns.slice(0, 3)) pass(`${f}: authenticated yes, anon no, PUBLIC no`, g[f].auth && !g[f].anon && !g[f].pub, JSON.stringify(g[f]));
  for (const f of fns.slice(3)) pass(`${f}: internal — nobody`, !g[f].auth && !g[f].anon && !g[f].pub, JSON.stringify(g[f]));
  const defs = q(`select string_agg(p.proname || '=' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), ''), '|' order by p.proname)
                    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('event_records', 'admin_event_records', 'admin_set_event_records', 'event_purchased_records')`);
  pass('definer functions pin search_path = public, pg_temp', defs.split('|').length === 4 && defs.split('|').every(x => /=true:search_path=public, pg_temp$/.test(x)), defs);
}

// ── 3. who may call what ─────────────────────────────────────────────────────
{
  const anon1 = sh(`select public.event_records('${EF}')`, 'anon');
  pass('anon → event_records: permission denied', !anon1.ok && anon1.state === '42501', `${anon1.state} ${anon1.err}`);
  const anon2 = sh(`select public.admin_set_event_records('${EF}', 400, null)`, 'anon');
  pass('anon → admin_set_event_records: permission denied', !anon2.ok && anon2.state === '42501', `${anon2.state} ${anon2.err}`);
  const cust = sh(`select public.admin_set_event_records('${EF}', 400, null)`, B);
  pass('a customer → admin_set_event_records: 42501 admin only', !cust.ok && cust.state === '42501' && /admin only/.test(cust.err), `${cust.state} ${cust.err}`);
  const cust2 = sh(`select public.admin_event_records('${EF}')`, B);
  pass('a customer → admin_event_records: 42501 admin only', !cust2.ok && cust2.state === '42501', `${cust2.state} ${cust2.err}`);
  pass('… and nothing was written', q(`select count(*) from public.event_record_overrides`) === '0');
  const other = J(sh(`select public.event_records('${EF}')`, C));
  pass("another customer's event → null (no plan, no numbers)", other === null, JSON.stringify(other));
  const none = J(sh(`select public.event_records('${NOPE}')`, B));
  pass('an event that does not exist → the same null', none === null);
  const direct = sh(`select * from public.event_record_overrides`, B);
  pass('a customer reading the override table directly is refused', !direct.ok && direct.state === '42501', `${direct.state} ${direct.err}`);
}

// ── 4. what the owner reads ──────────────────────────────────────────────────
{
  const free = J(sh(`select public.event_records('${EF}')`, B));
  pass('free event, no purchase row → plan free, nothing bought, no override', free?.plan === 'free' && free.purchased === null && free.override === null, JSON.stringify(free));
  const paid = J(sh(`select public.event_records('${EP}')`, B));
  pass('paid event → plan pro, 300 bought', paid?.plan === 'pro' && paid.purchased === 300, JSON.stringify(paid));
  const exp = J(sh(`select public.event_records('${EX}')`, B));
  pass('an expired purchase names nothing (free, purchased null)', exp?.plan === 'free' && exp.purchased === null, JSON.stringify(exp));
  // An admin comp for the whole account (no number) next to the event's own row.
  q(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed, records, created_at) values ('${B}', null, 'pro', 'active', true, null, now())`);
  const both = J(sh(`select public.event_records('${EP}')`, B));
  pass("the event's own purchase wins over a newer account-wide comp of the same plan", both?.purchased === 300, JSON.stringify(both));
  const compOnly = J(sh(`select public.event_records('${EF}')`, B));
  pass('an event under the comp alone → pro, no number bought', compOnly?.plan === 'pro' && compOnly.purchased === null, JSON.stringify(compOnly));
  q(`delete from public.subscriptions where event_id is null`);
  q(`insert into public.subscriptions (user_id, event_id, plan, status, records) values ('${B}', '${EP}', 'enterprise', 'active', 450)`);
  const ent = J(sh(`select public.event_records('${EP}')`, B));
  pass('the better package names the records (enterprise 450 over pro 300)', ent?.plan === 'enterprise' && ent.purchased === 450, JSON.stringify(ent));
  q(`delete from public.subscriptions where plan = 'enterprise'`);
  const asAdmin = J(sh(`select public.event_records('${EP}')`, A));
  pass("an admin may read any event's numbers", asAdmin?.purchased === 300);
}

// ── 5. the admin changes one event ───────────────────────────────────────────
{
  const read0 = J(sh(`select public.admin_event_records('${EF}')`, A));
  // 27b (30.12): the declined count — 3 rows, not people; a null row is not one.
  pass('admin read: used counts rows, not people, the declined included, not a null row (3)', read0?.used === 3, JSON.stringify(read0));
  pass('admin read: plan free, nothing bought, no override', read0.plan === 'free' && read0.purchased === null && read0.override === null);
  const set = J(sh(`select public.admin_set_event_records('${EP}', 400, '  דני ביקש 400  ')`, A));
  pass('admin sets 400 → returns override 400, purchased 300, an audit id', set?.override === 400 && set.purchased === 300 && Number.isInteger(set.audit_id), JSON.stringify(set));
  const owner = J(sh(`select public.event_records('${EP}')`, B));
  pass('the owner now reads override 400 (and still 300 bought)', owner?.override === 400 && owner.purchased === 300, JSON.stringify(owner));
  const log = JSON.parse(q(`select row_to_json(a) from public.admin_audit_log a where a.action = 'records.set' order by id desc limit 1`) || 'null');
  pass('one records.set row: actor, event target, before null → after 400, the note trimmed',
    log && log.actor === A && log.target_type === 'event' && log.target_id === EP && log.before.records === null && log.before.purchased === 300
      && log.after.records === 400 && log.after.note === 'דני ביקש 400' && log.note === 'דני ביקש 400', JSON.stringify(log));
  const again = J(sh(`select public.admin_set_event_records('${EP}', 400, null)`, A));
  pass('the same number again writes no second audit row', again.audit_id === null && q(`select count(*) from public.admin_audit_log where action = 'records.set'`) === '1');
  const range = sh(`select public.admin_set_event_records('${EP}', 0, null)`, A);
  pass('0 records → 22023 with a Hebrew reason', !range.ok && range.state === '22023' && /רשומות/.test(range.err), `${range.state} ${range.err}`);
  const big = sh(`select public.admin_set_event_records('${EP}', 100001, null)`, A);
  pass('100,001 records → 22023', !big.ok && big.state === '22023');
  const nf = sh(`select public.admin_set_event_records('${NOPE}', 300, null)`, A);
  pass('an event that does not exist → P0002', !nf.ok && nf.state === 'P0002', `${nf.state} ${nf.err}`);
  const nf2 = sh(`select public.admin_event_records('${NOPE}')`, A);
  pass('admin read of a missing event → P0002', !nf2.ok && nf2.state === 'P0002');
  const clear = J(sh(`select public.admin_set_event_records('${EP}', null, 'בחזרה')`, A));
  pass('null clears the override (back to the 300 bought), logged', clear.override === null && Number.isInteger(clear.audit_id)
    && q(`select count(*) from public.event_record_overrides`) === '0', JSON.stringify(clear));
  // The browser fixtures (qa/fixtures/adminRpc.js) answer with the real keys.
  const fx = makeAdminState();
  const keys = (o) => Object.keys(o ?? {}).sort().join(',');
  const realRead = J(sh(`select public.admin_event_records('${EP}')`, A));
  const realWrite = J(sh(`select public.admin_set_event_records('${EP}', 333, null)`, A));
  const fakeRead = FIXTURES.admin_event_records({ p_event: IDS.E(1) }, fx);
  const fakeWrite = FIXTURES.admin_set_event_records({ p_event: IDS.E(1), p_records: 333 }, fx);
  pass('fixture admin_event_records has the real keys', keys(realRead) === keys(fakeRead), `${keys(realRead)} vs ${keys(fakeRead)}`);
  pass('fixture admin_set_event_records has the real keys', keys(realWrite) === keys(fakeWrite), `${keys(realWrite)} vs ${keys(fakeWrite)}`);
  J(sh(`select public.admin_set_event_records('${EP}', null, null)`, A));
  J(sh(`select public.admin_set_event_records('${EF}', 150, null)`, A));
  q(`delete from public.events where id = '${EF}'`);
  pass("deleting the event deletes its override", q(`select count(*) from public.event_record_overrides`) === '0');
}

// ═════════════════════════════════════════════════════════════════════════════
const failed = checks.filter(c => !c).length;
console.log(`\n${failed ? `${failed} FAILED` : 'ALL PASSED'} of ${checks.length}`);
process.exit(failed ? 1 : 0);
