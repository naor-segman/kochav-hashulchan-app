// 166 — the host's daily summary, server side. Against EVERY migration
// (supabase/setup_full.sql) on the Supabase stand-in (qa/lib/supabaseShim.sql),
// with small stand-ins for pg_cron, pg_net and Vault defined here.
// Migration 20261214100300_host_daily_summary.sql.
//
//   1. the cron job: scheduled once, re-running the migration replaces it
//   2. 20:00 in Israel: of the two UTC firings (17:00, 18:00) EXACTLY ONE goes
//      on, on every day of 2026–2028 — the two clock-change days included
//   3. the tick calls nothing until Vault holds the URL and the secret; then
//      it POSTs with x-summary-secret
//   4. save_push_subscription: signed-in only, a moved device leaves the old
//      account, ten devices at most, bad endpoints and keys refused
//   5. RLS: the owner reads their own devices; no direct writes; anon nothing;
//      daily_summary_state for the service role only
//   6. delete_push_subscription only removes the caller's own
//   7. deleting the account removes its devices and its state
//   8. every function here is SECURITY DEFINER with search_path public, pg_temp
//      and no EXECUTE for anon (and the tick for no one but the owner/cron)
//
//   node qa/dailySummarySql.mjs      (starts and stops its own cluster)
import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const ROOT  = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PGBIN = '/usr/lib/postgresql/16/bin';
const PORT  = process.env.PGPORT || '5836';
const DIR   = mkdtempSync(join(tmpdir(), 'pgsummary-'));
const MIG   = join(ROOT, 'supabase/migrations/20261214100300_host_daily_summary.sql');
const MIG_KEYS = join(ROOT, 'supabase/migrations/20261214300100_push_keys_in_vault.sql');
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
const as = (uid, sql) => `begin; set local role authenticated; set local "request.jwt.claim.sub" = '${uid}'; ${sql}; commit;`;
const anon = (sql) => `begin; set local role anon; ${sql}; commit;`;
const svc = (sql) => `begin; set local role service_role; ${sql}; commit;`;
const P256 = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const save = (ep, p = P256, a = AUTH) => `select public.save_push_subscription('${ep}', '${p}', '${a}', 'Mozilla/5.0 (iPhone)')`;
const count = (where = 'true') => psql(`select count(*) from public.push_subscriptions where ${where}`);

// pg_cron, pg_net and Vault, as much of each as the migration touches.
const STANDINS = `
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid $$;
create schema net;
create table net.calls (id bigserial primary key, url text, body jsonb, headers jsonb, timeout_milliseconds int);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds int default 5000) returns bigint language sql as $$
  insert into net.calls (url, body, headers, timeout_milliseconds) values (url, body, headers, timeout_milliseconds) returning id $$;
create schema vault;
create table vault.secrets (name text primary key, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text) returns uuid language sql as $$
  insert into vault.secrets values (new_name, new_secret); select gen_random_uuid() $$;
`;

try {
  execFileSync('chown', ['-R', 'postgres:postgres', DIR]);
  asPg(`${PGBIN}/initdb -D ${DIR} -U postgres -A trust`);
  asPg(`${PGBIN}/pg_ctl -D ${DIR} -o "-p ${PORT} -k /tmp -c listen_addresses=" -l ${join(DIR, 'log')} -w start`);
  psql(readFileSync(join(ROOT, 'qa/lib/supabaseShim.sql'), 'utf8'));
  psql(STANDINS);
  psql(readFileSync(join(ROOT, 'supabase/setup_full.sql'), 'utf8'));
  psql(`insert into auth.users (id, email) values ('${U1}', 'host1@x.co'), ('${U2}', 'host2@x.co');`);

  console.log('── 1. the cron job');
  const job = psql(`select schedule || ' | ' || command from cron.job where jobname = 'daily-summary'`);
  ok(job === '0 17,18 * * * | select public.daily_summary_tick()', 'scheduled at 17:00 and 18:00 UTC, calling the tick', job);
  psql(readFileSync(MIG, 'utf8'));
  psql(readFileSync(MIG, 'utf8'));
  // Its own job: since 195.7a another migration schedules one more
  // ('event-history-sweep'), so "every job" is no longer this one.
  ok(psql(`select count(*) from cron.job where jobname = 'daily-summary'`) === '1', 'the migration run three times: still one job');
  ok(psql(`select count(*) || ' | ' || min(schedule) || ' | ' || min(command) from cron.job where jobname = 'event-history-sweep'`) === '1 | 17 3 * * * | select public.event_history_sweep()',
    '(195.7a) the event history sweep is scheduled once, nightly', psql(`select jobname from cron.job`));

  console.log('── 2. 20:00 in Israel, every day');
  const tick = (ts) => psql(`select public.daily_summary_tick('${ts}'::timestamptz)`);
  ok(tick('2026-12-14 17:00:00+00') === 'not_the_hour', 'winter, 17:00 UTC is 19:00 in Israel: not the hour');
  ok(tick('2026-12-14 18:00:00+00') === 'not_configured', 'winter, 18:00 UTC is 20:00: goes on (stops at the missing Vault secrets)');
  ok(tick('2027-07-01 17:00:00+00') === 'not_configured', 'summer, 17:00 UTC is 20:00: goes on');
  ok(tick('2027-07-01 18:00:00+00') === 'not_the_hour', 'summer, 18:00 UTC is 21:00: not the hour');
  ok(tick('2027-03-26 17:00:00+00') === 'not_configured' && tick('2027-03-26 18:00:00+00') === 'not_the_hour',
    'Friday 26.3.2027, the clocks went forward at 02:00: the 17:00 UTC firing');
  ok(tick('2027-10-31 17:00:00+00') === 'not_the_hour' && tick('2027-10-31 18:00:00+00') === 'not_configured',
    'Sunday 31.10.2027, the clocks went back at 02:00: the 18:00 UTC firing');
  ok(tick('2026-12-14 17:00:30+00') === 'not_the_hour' && tick('2026-12-14 18:00:45+00') === 'not_configured',
    'a firing a few seconds late lands in the same hour');
  const bad = psql(`select count(*) from (
      select d, count(*) filter (where extract(hour from ((d + make_interval(hours => h)) at time zone 'Asia/Jerusalem')) = 20) as n
        from generate_series('2026-01-01'::timestamp, '2028-12-31'::timestamp, interval '1 day') d
       cross join (values (17), (18)) as hh(h)
       group by d) x
     where n <> 1`.replace(/\(d \+/g, "((d at time zone 'UTC') +"));
  ok(bad === '0', 'every day of 2026–2028: exactly one of the two firings is 20:00 in Israel', `${bad} days wrong`);
  const viaTick = psql(`select count(*) from (
      select d::date, count(*) filter (where public.daily_summary_tick((d at time zone 'UTC') + make_interval(hours => h)) <> 'not_the_hour') n
        from generate_series('2027-01-01'::timestamp, '2027-12-31'::timestamp, interval '1 day') d
       cross join (values (17), (18)) as hh(h) group by 1) x where n <> 1`);
  ok(viaTick === '0', '…and the tick itself agrees on every day of 2027', `${viaTick} days wrong`);
  ok(psql(`select count(*) from net.calls`) === '0', 'nothing was called while Vault was empty');

  console.log('── 3. the call');
  // setup_full.sql now includes 20261214300100, which made a random secret
  // (section 9 checks that); this section pins the tick with a known one.
  psql(`delete from vault.secrets where name = 'daily_summary_secret'`);
  psql(`insert into vault.secrets values ('daily_summary_url', 'https://proj.supabase.co/functions/v1/send-daily-summary')`);
  ok(tick('2026-12-14 18:00:00+00') === 'not_configured', 'the URL alone is not enough');
  psql(`insert into vault.secrets values ('daily_summary_secret', 'a-long-test-secret-0123456789')`);
  ok(tick('2026-12-14 17:00:00+00') === 'not_the_hour', 'configured, outside the hour: still nothing');
  ok(tick('2026-12-14 18:00:00+00') === 'called', 'configured, at 20:00: called');
  const call = JSON.parse(psql(`select row_to_json(c) from net.calls c order by id desc limit 1`));
  ok(call.url === 'https://proj.supabase.co/functions/v1/send-daily-summary', 'to the URL in Vault', call.url);
  ok(call.headers['x-summary-secret'] === 'a-long-test-secret-0123456789' && call.headers['Content-Type'] === 'application/json',
    'with x-summary-secret from Vault', JSON.stringify(call.headers));
  ok(psql(`select count(*) from net.calls`) === '1', 'exactly one call');

  console.log('── 4. saving a device');
  ok(/not_signed_in|permission denied/.test(err(anon(save('https://fcm.googleapis.com/fcm/send/a'))) || ''), 'anon cannot save a device');
  ok(err(as(U1, save('https://fcm.googleapis.com/fcm/send/a'))) === null, 'a signed-in host saves a device');
  ok(count(`user_id = '${U1}'`) === '1', '…one row, theirs');
  ok(psql(`select user_agent from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/a'`) === 'Mozilla/5.0 (iPhone)', '…with the device description');
  ok(err(as(U1, save('https://fcm.googleapis.com/fcm/send/a'))) === null && count() === '1', 'saving the same device again: still one row');
  ok(err(as(U2, save('https://fcm.googleapis.com/fcm/send/a'))) === null, 'the same phone signed in to another account saves it');
  ok(count(`user_id = '${U1}'`) === '0' && count(`user_id = '${U2}'`) === '1', '…and it MOVED: the first account no longer gets this phone\'s summary');
  for (let i = 0; i < 11; i++) {
    psql(as(U1, save(`https://web.push.apple.com/dev${i}`)));
    psql(`update public.push_subscriptions set created_at = now() - make_interval(mins => ${20 - i}) where endpoint = 'https://web.push.apple.com/dev${i}'`);
  }
  ok(count(`user_id = '${U1}'`) === '10', 'eleven devices saved: ten kept', count(`user_id = '${U1}'`));
  ok(count(`endpoint = 'https://web.push.apple.com/dev0'`) === '0', '…the oldest went');
  ok(/bad_endpoint/.test(err(as(U1, save('http://insecure.example/x'))) || ''), 'an http endpoint is refused');
  ok(/bad_endpoint/.test(err(as(U1, save('javascript:alert(1)'))) || ''), 'a javascript: "endpoint" is refused');
  ok(/bad_endpoint/.test(err(as(U1, save('https://x/' + 'a'.repeat(1000)))) || ''), 'an endpoint over 1000 characters is refused');
  // review 14.12: the evening run POSTs here — only real push services.
  for (const bad of ['https://evil.example/collect', 'https://fcm.googleapis.com.evil.example/x', 'https://evilfcm.googleapis.com/x',
                     'https://fcm.googleapis.com:8443/x', 'https://u@fcm.googleapis.com/x', 'https://127.0.0.1/x']) {
    ok(/bad_endpoint/.test(err(as(U1, save(bad))) || ''), `a non-push-service endpoint is refused: ${bad}`);
  }
  for (const good of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-db5p.notify.windows.com/w/?token=x']) {
    ok(!err(as(U1, save(good))), `a real push service is accepted: ${good}`);
  }
  ok(/check/.test(err(as(U1, save('https://fcm.googleapis.com/x', 'short'))) || ''), 'a malformed p256dh is refused');
  ok(/check/.test(err(as(U1, save('https://fcm.googleapis.com/x', P256, 'not base64url at all!'))) || ''), 'a malformed auth secret is refused');
  ok(/check/.test(err(as(U1, save('https://fcm.googleapis.com/x', P256, 'abc'))) || ''), 'a too-short auth secret is refused');

  console.log('── 5. who reads what');
  const mine = psql(as(U1, `select count(*) from public.push_subscriptions`));
  ok(mine === '10', 'the host reads their own devices', mine);
  ok(psql(as(U2, `select count(*) from public.push_subscriptions`)) === '1', '…and the other host only theirs');
  ok(/permission denied/.test(err(anon(`select * from public.push_subscriptions`)) || ''), 'anon cannot read devices at all');
  ok(/permission denied/.test(err(as(U1, `insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ('${U2}', 'https://evil.example/x', '${P256}', '${AUTH}')`)) || ''),
    'no direct insert — not even for oneself, and not as someone else');
  ok(/permission denied/.test(err(as(U1, `update public.push_subscriptions set user_id = '${U1}'`)) || ''), 'no direct update');
  ok(/permission denied/.test(err(as(U1, `delete from public.push_subscriptions`)) || ''), 'no direct delete');
  ok(/permission denied/.test(err(as(U1, `select * from public.daily_summary_state`)) || ''), 'a host cannot read the summary state');
  ok(/permission denied/.test(err(anon(`select * from public.daily_summary_state`)) || ''), 'anon cannot either');
  ok(err(svc(`insert into public.daily_summary_state (user_id, last_day, last_fingerprint) values ('${U1}', '2026-12-14', 'x');
              update public.daily_summary_state set last_fingerprint = 'y' where user_id = '${U1}';
              select count(*) from public.push_subscriptions; delete from public.push_subscriptions where endpoint = 'https://web.push.apple.com/dev1'`)) === null,
    'the service role reads and writes both (the edge function)');

  console.log('── 6. removing a device');
  psql(as(U1, `select public.delete_push_subscription('https://fcm.googleapis.com/fcm/send/a')`));
  ok(count(`endpoint = 'https://fcm.googleapis.com/fcm/send/a'`) === '1', 'a host cannot remove another host\'s device');
  psql(as(U2, `select public.delete_push_subscription('https://fcm.googleapis.com/fcm/send/a')`));
  ok(count(`endpoint = 'https://fcm.googleapis.com/fcm/send/a'`) === '0', 'the owner can');
  ok(/not_signed_in|permission denied/.test(err(anon(`select public.delete_push_subscription('x')`)) || ''), 'anon cannot call it');

  console.log('── 7. the account goes, its devices go');
  ok(count(`user_id = '${U1}'`) !== '0' && psql(`select count(*) from public.daily_summary_state where user_id = '${U1}'`) === '1', 'before: devices and state');
  psql(`delete from auth.users where id = '${U1}'`);
  ok(count(`user_id = '${U1}'`) === '0', 'the devices are gone');
  ok(psql(`select count(*) from public.daily_summary_state where user_id = '${U1}'`) === '0', 'the state is gone');

  console.log('── 8. the functions');
  const fns = psql(`select string_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), ''), ' | ' order by p.proname)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('save_push_subscription', 'delete_push_subscription', 'daily_summary_tick')`);
  ok(fns.split(' | ').length === 3 && fns.split(' | ').every(f => /:true:search_path=public, pg_temp$/.test(f)),
    'all three: SECURITY DEFINER, search_path = public, pg_temp', fns);
  const execs = psql(`select string_agg(r || ':' || f || ':' || has_function_privilege(r, f, 'execute'), ' ')
    from (values ('anon'), ('authenticated')) as rr(r),
         (values ('public.save_push_subscription(text,text,text,text)'), ('public.delete_push_subscription(text)'), ('public.daily_summary_tick(timestamptz)')) as ff(f)`);
  ok(/anon:public\.save_push_subscription\(text,text,text,text\):false/.test(execs)
     && /anon:public\.delete_push_subscription\(text\):false/.test(execs)
     && /anon:public\.daily_summary_tick\(timestamptz\):false/.test(execs)
     && /authenticated:public\.daily_summary_tick\(timestamptz\):false/.test(execs)
     && /authenticated:public\.save_push_subscription\(text,text,text,text\):true/.test(execs),
    'anon executes none; a signed-in host cannot fire the tick (and the secret call with it)', execs);
  ok(/permission denied/.test(err(as(U2, `select public.daily_summary_tick('2026-12-14 18:00:00+00')`)) || ''), '…tried: refused');
  console.log('── 9. the keys live in Vault, made by the server (20261214300100)');
  psql(`delete from vault.secrets`);
  psql(readFileSync(MIG_KEYS, 'utf8'));
  const sec = psql(`select decrypted_secret from vault.decrypted_secrets where name = 'daily_summary_secret'`);
  ok(/^[0-9a-f]{64}$/.test(sec), 'the migration made a 64-hex-character secret', String(sec?.length));
  psql(readFileSync(MIG_KEYS, 'utf8'));
  ok(psql(`select decrypted_secret from vault.decrypted_secrets where name = 'daily_summary_secret'`) === sec
     && psql(`select count(*) from vault.secrets where name = 'daily_summary_secret'`) === '1', 'run again: the same secret, never a second one');
  ok(psql(svc(`select public.daily_summary_secret_ok('${sec}')`)) === 't', 'the right secret: ok');
  ok(psql(svc(`select public.daily_summary_secret_ok('${sec.slice(0, -1)}x')`)) === 'f'
     && psql(svc(`select public.daily_summary_secret_ok('')`)) === 'f'
     && psql(svc(`select public.daily_summary_secret_ok(null)`)) === 'f', 'a wrong, empty or null secret: refused');
  ok(psql(svc(`select public.push_vapid_keys() is null`)) === 't' && psql(anon(`select public.push_public_key() is null`)) === 't',
    'no pair yet: nothing to read');
  const PUB = 'B' + 'a'.repeat(86), PRIV = 'c'.repeat(43);
  ok(/bad_keys/.test(err(svc(`select public.push_store_vapid_keys('short', '${PRIV}')`)) || ''), 'a malformed pair is refused');
  const first = JSON.parse(psql(svc(`select public.push_store_vapid_keys('${PUB}', '${PRIV}')`)));
  ok(first.public === PUB && first.private === PRIV, 'the first pair is stored');
  const second = JSON.parse(psql(svc(`select public.push_store_vapid_keys('${'D' + 'e'.repeat(86)}', '${'f'.repeat(43)}')`)));
  ok(second.public === PUB && second.private === PRIV && psql(`select count(*) from vault.secrets where name like 'vapid_%'`) === '2',
    'a second pair (a racing run) is thrown away; the stored one comes back');
  ok(psql(anon(`select public.push_public_key()`)) === PUB, 'anyone reads the PUBLIC half (it is public)');
  const kx = psql(`select string_agg(r || ':' || f || ':' || has_function_privilege(r, f, 'execute'), ' ')
    from (values ('anon'), ('authenticated')) as rr(r),
         (values ('public.daily_summary_secret_ok(text)'), ('public.push_vapid_keys()'), ('public.push_store_vapid_keys(text,text)')) as ff(f)`);
  ok(!/:true/.test(kx), 'the secret check, the private key and the store: service role only', kx);
  ok(/permission denied/.test(err(as(U1, `select public.push_vapid_keys()`)) || ''), '…a signed-in host asking for the private key: refused');
} finally {
  spawnSync('su', ['postgres', '-c', `${PGBIN}/pg_ctl -D ${DIR} -m immediate stop`]);
  rmSync(DIR, { recursive: true, force: true });
}
console.log(`\n${fails} failing checks`);
process.exit(fails ? 1 : 0);
