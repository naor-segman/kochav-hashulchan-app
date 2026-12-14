// 166 — the evening summary by email, server side (owner 14.12: "כן, עם
// אופציה לבחירה אם הם רוצים גם למייל"). Against EVERY migration
// (supabase/setup_full.sql) on the Supabase stand-in (qa/lib/supabaseShim.sql),
// with a small Vault stand-in. Migration 20261214300200_summary_email.sql.
//
//   1. summary_prefs: RLS on; anon nothing; a host reads only their own row;
//      no direct insert/update/delete for a customer — only the function
//   2. set_summary_email: signed-in only, on and off, null refused
//   3. summary_email_available: false with no key (or a stub), true with one;
//      returns a boolean only; anon cannot call it
//   4. summary_email_key: the service role only
//   5. summary_email_hosts: the service role only; only accounts that chose
//      email, with a CONFIRMED address, not banned
//   6. idempotent: run three times, the stored choices survive
//   7. every function: SECURITY DEFINER, search_path = public, pg_temp
//   8. deleting the account removes its row
//   9. MUTATIONS: each of five weakened copies of the migration is applied and
//      the check that guards it is observed FAILING; the real migration is
//      then re-applied and the check passes again
//
//   node qa/summaryEmailSql.mjs      (starts and stops its own cluster)
import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const ROOT  = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PGBIN = '/usr/lib/postgresql/16/bin';
const PORT  = process.env.PGPORT || '5837';
const DIR   = mkdtempSync(join(tmpdir(), 'pgsummarymail-'));
const MIG   = readFileSync(join(ROOT, 'supabase/migrations/20261214300200_summary_email.sql'), 'utf8');
let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const run = (sql) => spawnSync('psql', ['-h', '/tmp', '-p', PORT, '-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1'],
  { input: sql, encoding: 'utf8' });
const psql = (sql) => { const r = run(sql); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
const err = (sql) => { const r = run(sql); return r.status === 0 ? null : (r.stderr.match(/ERROR:\s*([^\n]*)/) || [, r.stderr])[1]; };
const asPg = (cmd) => execFileSync('su', ['postgres', '-c', cmd], { stdio: 'pipe' });

const U1 = '11111111-1111-1111-1111-111111111111';
const U2 = '22222222-2222-2222-2222-222222222222';
const U3 = '33333333-3333-3333-3333-333333333333';   // never confirmed their address
const U4 = '44444444-4444-4444-4444-444444444444';   // banned
const as = (uid, sql) => `begin; set local role authenticated; set local "request.jwt.claim.sub" = '${uid}'; ${sql}; commit;`;
const anon = (sql) => `begin; set local role anon; ${sql}; commit;`;
const svc = (sql) => `begin; set local role service_role; ${sql}; commit;`;
const setMail = (uid, on) => as(uid, `select public.set_summary_email(${on})`);
const stored = (uid) => psql(`select coalesce((select summary_email::text from public.summary_prefs where user_id = '${uid}'), 'none')`);

const VAULT = `
create schema vault;
create table vault.secrets (name text primary key, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text) returns uuid language sql as $$
  insert into vault.secrets values (new_name, new_secret); select gen_random_uuid() $$;
`;
const KEY = 're_test_0123456789abcdef';

// The checks a mutation must break — each returns true when the database is right.
const CHECKS = {
  ownRowOnly: () => psql(as(U1, `select count(*) from public.summary_prefs`)) === '1'
    && psql(as(U1, `select count(*) from public.summary_prefs where user_id <> '${U1}'`)) === '0'
    && psql(`select count(*) from public.summary_prefs where user_id <> '${U1}'`) !== '0',
  noDirectWrite: () => /permission denied/.test(err(as(U1, `insert into public.summary_prefs (user_id, summary_email) values ('${U2}', true)`)) || '')
    && /permission denied/.test(err(as(U1, `update public.summary_prefs set summary_email = true`)) || ''),
  keyServiceOnly: () => /permission denied/.test(err(as(U1, `select public.summary_email_key()`)) || '')
    && /permission denied/.test(err(anon(`select public.summary_email_key()`)) || ''),
  confirmedOnly: () => {
    const rows = psql(svc(`select string_agg(user_id::text, ',' order by user_id) from public.summary_email_hosts()`));
    return rows === U1;
  },
  anonNoAvailable: () => /permission denied/.test(err(anon(`select public.summary_email_available()`)) || ''),
};

try {
  execFileSync('chown', ['-R', 'postgres:postgres', DIR]);
  asPg(`${PGBIN}/initdb -D ${DIR} -U postgres -A trust`);
  asPg(`${PGBIN}/pg_ctl -D ${DIR} -o "-p ${PORT} -k /tmp -c listen_addresses=" -l ${join(DIR, 'log')} -w start`);
  psql(readFileSync(join(ROOT, 'qa/lib/supabaseShim.sql'), 'utf8'));
  // pg_cron and pg_net are not needed here: the summary migration notes their
  // absence and carries on.
  psql(VAULT);
  psql(readFileSync(join(ROOT, 'supabase/setup_full.sql'), 'utf8'));
  ok(/create table if not exists public\.summary_prefs/.test(readFileSync(join(ROOT, 'supabase/setup_full.sql'), 'utf8')),
    'setup_full.sql carries the migration (node qa/genSetupSql.mjs)');
  psql(`insert into auth.users (id, email, email_confirmed_at, banned_until) values
    ('${U1}', 'host1@example.com', now(), null),
    ('${U2}', 'host2@example.com', now(), null),
    ('${U3}', 'host3@example.com', null, null),
    ('${U4}', 'host4@example.com', now(), now() + interval '10 years');`);

  console.log('── 1. the table');
  ok(psql(`select relrowsecurity from pg_class where oid = 'public.summary_prefs'::regclass`) === 't', 'RLS is on');
  const priv = psql(`select string_agg(r || ':' || p || ':' || has_table_privilege(r, 'public.summary_prefs', p), ' ' order by r, p)
    from (values ('anon'), ('authenticated')) rr(r), (values ('select'), ('insert'), ('update'), ('delete')) pp(p)`);
  ok(priv === 'anon:delete:false anon:insert:false anon:select:false anon:update:false authenticated:delete:false authenticated:insert:false authenticated:select:true authenticated:update:false',
    'anon: nothing; a signed-in host: SELECT only', priv);
  ok(/permission denied/.test(err(anon(`select * from public.summary_prefs`)) || ''), 'anon cannot read it');

  console.log('── 2. set_summary_email');
  ok(/permission denied/.test(err(anon(`select public.set_summary_email(true)`)) || ''), 'anon cannot call it');
  ok(psql(setMail(U1, true)) === 't' && stored(U1) === 'true', 'a host turns it on — stored');
  ok(psql(setMail(U1, false)) === 'f' && stored(U1) === 'false', '…and off');
  ok(psql(setMail(U1, true)) === 't' && psql(`select count(*) from public.summary_prefs where user_id = '${U1}'`) === '1', '…and on again: still one row');
  ok(/bad_value/.test(err(setMail(U1, 'null')) || ''), 'null is refused');
  ok(/not_signed_in/.test(err(`begin; set local role authenticated; select public.set_summary_email(true); commit;`) || ''), 'a token with no user is refused');
  ok(/not_signed_in/.test(err(svc(`select public.set_summary_email(true)`)) || ''), '…the service role too (no user to set it for)');
  psql(setMail(U2, false));
  psql(setMail(U3, true));
  psql(setMail(U4, true));

  console.log('── RLS');
  ok(psql(as(U1, `select summary_email from public.summary_prefs`)) === 't', 'a host reads their own choice');
  ok(CHECKS.ownRowOnly(), '…and only their own');
  ok(CHECKS.noDirectWrite(), 'no direct insert or update, not even of one\'s own row');
  ok(/permission denied/.test(err(as(U1, `delete from public.summary_prefs`)) || ''), 'no direct delete');

  console.log('── 3. summary_email_available');
  ok(CHECKS.anonNoAvailable(), 'anon cannot call it');
  ok(psql(as(U1, `select public.summary_email_available()`)) === 'f', 'no key in Vault: false');
  psql(`insert into vault.secrets values ('resend_api_key', '   short ')`);
  ok(psql(as(U1, `select public.summary_email_available()`)) === 'f', 'a stub "key" (under ten characters): false');
  psql(`update vault.secrets set secret = '${KEY}' where name = 'resend_api_key'`);
  ok(psql(as(U1, `select public.summary_email_available()`)) === 't', 'a key in Vault: true');
  ok(psql(`select pg_get_function_result('public.summary_email_available()'::regprocedure)`) === 'boolean', 'it returns a boolean — never the key');

  console.log('── 4. summary_email_key');
  ok(CHECKS.keyServiceOnly(), 'a signed-in host and anon: refused');
  ok(psql(svc(`select public.summary_email_key()`)) === KEY, 'the service role reads it');

  console.log('── 5. summary_email_hosts');
  ok(/permission denied/.test(err(as(U1, `select * from public.summary_email_hosts()`)) || ''), 'a signed-in host cannot list them');
  ok(/permission denied/.test(err(anon(`select * from public.summary_email_hosts()`)) || ''), 'anon cannot');
  ok(CHECKS.confirmedOnly(), 'only the host who chose email, with a confirmed address, not banned (U2 off, U3 unconfirmed, U4 banned)',
    psql(svc(`select string_agg(user_id::text, ',') from public.summary_email_hosts()`)));
  ok(psql(svc(`select email from public.summary_email_hosts()`)) === 'host1@example.com', '…with the address');
  psql(`update auth.users set banned_until = now() - interval '1 day' where id = '${U4}'`);
  ok(psql(svc(`select count(*) from public.summary_email_hosts()`)) === '2', 'a ban that ended: back on the list');
  psql(`update auth.users set banned_until = now() + interval '10 years' where id = '${U4}'`);

  console.log('── 6. idempotent');
  psql(MIG); psql(MIG); psql(MIG);
  ok(stored(U1) === 'true' && stored(U2) === 'false' && psql(`select count(*) from public.summary_prefs`) === '4', 'run three more times: every choice still there');
  ok(psql(`select count(*) from pg_policies where tablename = 'summary_prefs'`) === '1', 'one policy, not three');

  console.log('── 7. the functions');
  const fns = psql(`select string_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), ''), ' | ' order by p.proname)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('set_summary_email', 'summary_email_available', 'summary_email_key', 'summary_email_hosts')`);
  ok(fns.split(' | ').length === 4 && fns.split(' | ').every(f => /:true:search_path=public, pg_temp$/.test(f)),
    'all four: SECURITY DEFINER, search_path = public, pg_temp', fns);
  const ex = psql(`select string_agg(r || ':' || f || ':' || has_function_privilege(r, f, 'execute'), ' ' order by r, f)
    from (values ('anon'), ('authenticated'), ('service_role')) rr(r),
         (values ('public.set_summary_email(boolean)'), ('public.summary_email_available()'), ('public.summary_email_key()'), ('public.summary_email_hosts()')) ff(f)`);
  ok(ex === [
    'anon:public.set_summary_email(boolean):false', 'anon:public.summary_email_available():false', 'anon:public.summary_email_hosts():false', 'anon:public.summary_email_key():false',
    'authenticated:public.set_summary_email(boolean):true', 'authenticated:public.summary_email_available():true', 'authenticated:public.summary_email_hosts():false', 'authenticated:public.summary_email_key():false',
    // Supabase's default privileges give the service role every function; with
    // no user in its token set_summary_email refuses it (not_signed_in, above).
    'service_role:public.set_summary_email(boolean):true', 'service_role:public.summary_email_available():true', 'service_role:public.summary_email_hosts():true', 'service_role:public.summary_email_key():true',
  ].join(' '), 'EXECUTE: anon none; a host sets and asks; the key and the list for the service role only', ex);

  console.log('── 8. the account goes, its choice goes');
  psql(`delete from auth.users where id = '${U2}'`);
  ok(stored(U2) === 'none', 'the row is gone');

  console.log('── 9. mutations — each weakened migration is caught');
  const MUTANTS = [
    ['the key granted to signed-in hosts', 'keyServiceOnly',
      'grant execute on function public.summary_email_key() to service_role;', 'grant execute on function public.summary_email_key() to service_role, authenticated;'],
    ['the confirmed-address filter dropped', 'confirmedOnly',
      '     and u.email_confirmed_at is not null\n', ''],
    ['the read policy open to every row', 'ownRowOnly',
      '  using (user_id = (select auth.uid()));', '  using (true);'],
    ['direct writes granted to signed-in hosts', 'noDirectWrite',
      'grant select on table public.summary_prefs to authenticated;', 'grant select, insert, update on table public.summary_prefs to authenticated;\ndrop policy if exists qa_mut_w on public.summary_prefs; create policy qa_mut_w on public.summary_prefs for all to authenticated using (true) with check (true);'],
    ['availability callable by anon', 'anonNoAvailable',
      'grant execute on function public.summary_email_available() to authenticated, service_role;', 'grant execute on function public.summary_email_available() to anon, authenticated, service_role;'],
  ];
  for (const [what, check, from, to] of MUTANTS) {
    ok(MIG.includes(from), `mutation "${what}": its target is in the migration`);
    psql(MIG.replace(from, () => to));
    const caught = !CHECKS[check]();
    // Undo what CREATE OR REPLACE and the revokes do not: the extra policy.
    psql(`drop policy if exists qa_mut_w on public.summary_prefs;
          revoke all on table public.summary_prefs from public, anon, authenticated;
          revoke all on function public.summary_email_key() from public, anon, authenticated;
          revoke all on function public.summary_email_available() from public, anon, authenticated;`);
    psql(MIG);
    ok(caught && CHECKS[check](), `mutation "${what}": caught by ${check}, and the real migration restores it`);
  }
} finally {
  spawnSync('su', ['postgres', '-c', `${PGBIN}/pg_ctl -D ${DIR} -m immediate stop`]);
  rmSync(DIR, { recursive: true, force: true });
}
console.log(`\n${fails} failing checks`);
process.exit(fails ? 1 : 0);
