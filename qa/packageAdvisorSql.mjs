/* The package-help chat's ceilings — 20261214100200_package_advisor (WORKPLAN
 * 181 part 2) — on a real PostgreSQL 16, every migration replayed in order.
 *
 *   bash qa/migrationFlight/pgstart.sh
 *   node qa/packageAdvisorSql.mjs
 *   bash qa/migrationFlight/pgstart.sh stop
 *
 * (PGFLIGHT_HOST / PGFLIGHT_PORT point it at another throwaway cluster, so it
 * can run beside other harnesses without sharing theirs.)
 *
 * What it proves: per address an hour and a day, per conversation, the global
 * daily ceiling — and that a refusal is counted, not raised; that nothing
 * readable is stored (no address, no conversation id, only salted hashes, and
 * the salt is gone the next day); that only service_role can claim and only an
 * admin can read the daily counts; that simultaneous claims respect the cap.
 * The migration is applied twice, as it might be.
 */
import { spawn, spawnSync } from 'child_process';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const HOST = process.env.PGFLIGHT_HOST || '/tmp/r3mig-pg';
const PORT = process.env.PGFLIGHT_PORT || '7200';
const MIGDIR = join(ROOT, 'supabase/migrations');
const NEW = '20261214100200_package_advisor.sql';
const DB = 'pkgadvisor';
const ADMIN = 'aaaaaaaa-0000-0000-0000-00000000000a';
const HOSTU = 'bbbbbbbb-0000-0000-0000-00000000000b';
const SET = `where id = '00000000-0000-0000-0000-000000000001'`;

const args = (db) => ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', db, '-tAq', '-v', 'ON_ERROR_STOP=1'];
const run = (db, sql) => {
  const r = spawnSync('psql', args(db), { input: sql, encoding: 'utf8', maxBuffer: 1 << 28 });
  return r.status === 0 ? { ok: true, out: r.stdout.trim() } : { ok: false, err: (r.stderr.match(/ERROR:\s*([^\n]*)/) || [, r.stderr])[1] };
};
const q = (sql) => { const r = run(DB, sql); if (!r.ok) throw new Error(`${sql}\n${r.err}`); return r.out; };
const as = (who, sql) => {
  const pre = who === 'anon' ? `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`
    : who === 'service' ? `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';`
    : `set local role authenticated; set local request.jwt.claims = '{"sub":"${who}","role":"authenticated"}';`;
  return run(DB, `begin; ${pre} ${sql}; commit;`);
};
const claim = (ip, session, who = 'service') => {
  const r = as(who, `select public.claim_advisor_turn(${ip ? `'${ip}'` : 'null'}, ${session ? `'${session}'` : 'null'})::text`);
  return r.ok ? JSON.parse(r.out) : { error: r.err };
};
const checks = [];
const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + detail : ''}`); };

// ── a fresh database, every migration before this one ─────────────────────
run('postgres', `drop database if exists ${DB}`);
run('postgres', `create database ${DB}`);
const boot = spawnSync('psql', [...args(DB), '-f', join(ROOT, 'qa/migrationFlight/bootstrap.sql')], { encoding: 'utf8' });
if (boot.status !== 0) { console.error(boot.stderr); process.exit(1); }
const migs = readdirSync(MIGDIR).filter(f => f.endsWith('.sql')).sort();
for (const f of migs.filter(f => f < NEW)) {
  const r = run(DB, readFileSync(join(MIGDIR, f), 'utf8'));
  if (!r.ok) { console.error(`base migration ${f} failed: ${r.err}`); process.exit(1); }
}
q(`insert into auth.users (id, email) values ('${ADMIN}', 'admin@x.test'), ('${HOSTU}', 'host@x.test')`);
q(`insert into public.profiles (id, email, role) values ('${ADMIN}', 'admin@x.test', 'admin') on conflict (id) do update set role = 'admin'`);
for (let i = 0; i < 2; i++) {
  for (const f of migs.filter(f => f >= NEW)) {
    const r = run(DB, readFileSync(join(MIGDIR, f), 'utf8'));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err);
  }
}
const reset = () => q(`delete from public.advisor_throttle; delete from public.advisor_daily; delete from public.advisor_salt;
  update public.app_settings set advisor_daily_global_cap = 400, advisor_ip_hourly_cap = 20, advisor_ip_daily_cap = 60, advisor_session_cap = 6 ${SET}`);
q(`insert into public.app_settings (id) values ('00000000-0000-0000-0000-000000000001') on conflict do nothing`);
reset();

// 1. a conversation: 6 turns, then refused as the conversation's
let got = [];
for (let i = 0; i < 6; i++) got.push(claim('203.0.113.7', 'conv-aaaaaaaa'));
pass('six turns of one conversation pass', got.every(r => r.ok === true), JSON.stringify(got.map(r => r.remaining)));
pass('the remaining count is the global ceiling minus today\'s turns', got[0].remaining === 399 && got[5].remaining === 394);
let r7 = claim('203.0.113.7', 'conv-aaaaaaaa');
pass('the 7th turn of that conversation is refused as "session"', r7.ok === false && r7.reason === 'session', JSON.stringify(r7));
pass('a new conversation from the same address still passes', claim('203.0.113.7', 'conv-bbbbbbbb').ok === true);

// 2. one address, many conversations: 20 an hour
reset();
got = [];
for (let i = 0; i < 20; i++) got.push(claim('198.51.100.9', `conv-${String(i).padStart(8, '0')}`));
pass('20 turns from one address in an hour pass', got.every(r => r.ok));
const r21 = claim('198.51.100.9', 'conv-zzzzzzzz');
pass('the 21st from that address is refused as "ip_hour"', r21.ok === false && r21.reason === 'ip_hour', JSON.stringify(r21));
pass('another address is not affected', claim('198.51.100.10', 'conv-yyyyyyyy').ok === true);
// an hour later the hourly window has moved, the daily one has not
q(`update public.advisor_throttle set created_at = now() - interval '61 minutes'`);
pass('an hour later the address may ask again', claim('198.51.100.9', 'conv-xxxxxxxx').ok === true);
// 20 + 1 turns today; a daily cap of 21 is now reached
q(`update public.app_settings set advisor_ip_daily_cap = 21 ${SET}`);
const rday = claim('198.51.100.9', 'conv-wwwwwwww');
pass('but its day is counted: past the daily cap it is refused as "ip_day"', rday.ok === false && rday.reason === 'ip_day', JSON.stringify(rday));

// 3. IPv6: the whole /64 is one address
reset();
q(`update public.app_settings set advisor_ip_hourly_cap = 2 ${SET}`);
claim('2001:db8:1:2::1', 'conv-v6aaaaaa'); claim('2001:db8:1:2::ffff', 'conv-v6bbbbbb');
const v6 = claim('2001:db8:1:2:abcd::9', 'conv-v6cccccc');
pass('three addresses in one IPv6 /64 count as one', v6.ok === false && v6.reason === 'ip_hour', JSON.stringify(v6));
pass('a different /64 is a different address', claim('2001:db8:1:3::1', 'conv-v6dddddd').ok === true);
pass('a value that is not an address is keyed as given, not an error', claim('not:an:ip', 'conv-badipaaa').ok === true);

// 4. the global daily ceiling
reset();
q(`update public.app_settings set advisor_daily_global_cap = 3 ${SET}`);
for (let i = 0; i < 3; i++) claim(`192.0.2.${i}`, `conv-g${i}aaaaaa`);
const rg = claim('192.0.2.200', 'conv-gzzzzzzz');
pass('past the global ceiling everyone is refused as "global"', rg.ok === false && rg.reason === 'global', JSON.stringify(rg));
pass('a refusal is COUNTED (returned, not raised — a raise would roll the count back)',
  q(`select answered || '/' || refused from public.advisor_daily`) === '3/1', q(`select answered || '/' || refused from public.advisor_daily`));
pass('no address and no conversation: refused past the global ceiling too', claim(null, null).ok === false);
q(`update public.app_settings set advisor_daily_global_cap = 400 ${SET}`);
pass('and under it, passes (only the global ceiling applies to it)', claim(null, null).ok === true);

// 5. nothing readable is stored
reset();
claim('203.0.113.55', 'conv-secret01');
const dump = q(`select string_agg(t::text, ' ') from public.advisor_throttle t`) + q(`select string_agg(d::text, ' ') from public.advisor_daily d`);
pass('neither the address nor the conversation id is stored, in any form readable as such', !/203\.0\.113\.55|conv-secret01/.test(dump));
pass('two hashed rows for one turn (address + conversation)', +q(`select count(*) from public.advisor_throttle`) === 2);
const unsalted = ['ip:203.0.113.55', 'ip::203.0.113.55', '203.0.113.55', 's:conv-secret01', 's::conv-secret01', 'conv-secret01'];
pass('the hashes are salted (neither is md5 of the value alone)',
  +q(`select count(*) from public.advisor_throttle where k in (${unsalted.map(s => `md5('${s}')`).join(', ')})`) === 0);
// a day passes: the rows and yesterday's salt go
q(`update public.advisor_throttle set created_at = now() - interval '25 hours'; update public.advisor_salt set day = day - 1`);
claim('203.0.113.56', 'conv-another1');
pass('after a day the old rows are deleted', +q(`select count(*) from public.advisor_throttle where created_at < now() - interval '1 day'`) === 0);
pass('and yesterday\'s salt with them — only today\'s is left', +q(`select count(*) from public.advisor_salt`) === 1
  && q(`select day from public.advisor_salt`) === q(`select (now() at time zone 'Asia/Jerusalem')::date`));

// 6. who may do what
const anonClaim = claim('203.0.113.1', 'conv-anon0001', 'anon');
pass('anon cannot claim', !!anonClaim.error, anonClaim.error);
const hostClaim = claim('203.0.113.1', 'conv-host0001', HOSTU);
pass('a signed-in host cannot claim', !!hostClaim.error, hostClaim.error);
pass('grants: execute only for service_role',
  q(`select string_agg(r, ',' order by r) from unnest(array['anon','authenticated','service_role','public']) r
      where r <> 'public' and has_function_privilege(r, 'public.claim_advisor_turn(text,text)', 'execute')`) === 'service_role');
for (const t of ['advisor_salt', 'advisor_throttle']) {
  const a = as('anon', `select count(*) from public.${t}`);
  const h = as(HOSTU, `select count(*) from public.${t}`);
  pass(`${t}: anon and hosts cannot read it`, !a.ok && !h.ok, `${a.err} / ${h.err}`);
}
const hostDaily = as(HOSTU, `select count(*) from public.advisor_daily`);
pass('advisor_daily: a host reads nothing (no grant at all since 14.12)', /permission denied/.test(hostDaily.err || '') || (hostDaily.ok && hostDaily.out === '0'), hostDaily.out ?? hostDaily.err);
// No direct-table admin policy (migration C's rule, review 14.12): an admin
// reads nothing here either; the counts go to the panel through an RPC.
const adminDaily = as(ADMIN, `select count(*) from public.advisor_daily`);
pass('advisor_daily: an admin has no direct-table read either', !adminDaily.ok || adminDaily.out === '0', adminDaily.out ?? adminDaily.err);
pass('advisor_daily: nobody but the function writes it', !as(ADMIN, `insert into public.advisor_daily (day) values ('2020-01-01')`).ok);
pass('the function is SECURITY DEFINER with search_path public, pg_temp',
  q(`select prosecdef::text || ' ' || array_to_string(proconfig, ',') from pg_proc where proname = 'claim_advisor_turn'`) === 'true search_path=public, pg_temp');

// 7. simultaneous claims hold the cap
reset();
q(`update public.app_settings set advisor_ip_hourly_cap = 10 ${SET}`);
const pre = `set local role service_role;`;
const par = await Promise.all(Array.from({ length: 40 }, (_, i) => new Promise(res => {
  const c = spawn('psql', args(DB));
  let out = '';
  c.stdout.on('data', d => { out += d; });
  c.on('close', () => res(out.trim()));
  c.stdin.end(`begin; ${pre} select (public.claim_advisor_turn('203.0.113.99', 'conv-par${String(i).padStart(5, '0')}')->>'ok'); commit;`);
})));
const passed = par.filter(x => x === 'true').length;
pass('40 simultaneous claims from one address against a cap of 10: exactly 10 pass', passed === 10, `${passed}`);

const bad = checks.filter(c => !c).length;
console.log(bad ? `\n${bad} of ${checks.length} FAILED` : `\nall ${checks.length} passed`);
process.exit(bad ? 1 : 0);
