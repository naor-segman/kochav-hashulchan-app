/* The per-event AI cap of 20261210000000_ai_event_cap (WORKPLAN 164), on a
 * real PostgreSQL 16, every migration replayed in order.
 *
 *   bash qa/migrationFlight/pgstart.sh
 *   node qa/aiEventCapSql.mjs
 *   bash qa/migrationFlight/pgstart.sh stop
 *
 * The owner's rule: 30 of each kind per event for the event's whole life,
 * never per day; at the cap the host is stopped (and we open more by hand).
 * The migration is applied twice, as it might be.
 */
import { spawnSync } from 'child_process';
import { newDb, applyAll, allMigs, runScript, mig, psql, par, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261210000000_ai_event_cap.sql';
const DB = 'aieventcap';
const A = 'aaaaaaaa-0000-0000-0000-00000000000a';
const B = 'bbbbbbbb-0000-0000-0000-00000000000b';
const EA = '11111111-1111-4111-8111-111111111111';   // A's event
const EA2 = '11111111-1111-4111-8111-222222222222';  // A's second event
const EB = '22222222-2222-4222-8222-222222222222';   // B's event
const SET = `where id = '00000000-0000-0000-0000-000000000001'`;

const sh = (sql, who) => {
  const pre = who ? `set local role authenticated; set local request.jwt.claims = '{"sub":"${who}","role":"authenticated"}';` : '';
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin; ${pre} ${sql}; commit;`, encoding: 'utf8' });
  return r.status === 0 ? { ok: true, out: r.stdout.trim() } : { ok: false, err: (r.stderr.match(/ERROR:\s*([^\n]*)/) || [, r.stderr])[1] };
};
const q = (sql) => psql(DB, sql);
const claim = (who, ev, kind = 'detect-floor-plan', perHour = 100) => {
  const r = sh(`select public.claim_ai_event_call('${kind}', ${ev ? `'${ev}'` : 'null'}, ${perHour})`, who);
  return r.ok ? +r.out : r.err;
};
const checks = [];
const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + detail : ''}`); };

newDb(DB);
const base = applyAll(DB, allMigs().filter(f => f < NEW), { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok)); process.exit(1); }
q(`insert into auth.users (id, email) values ('${A}', 'a@x.test'), ('${B}', 'b@x.test')`);
q(`insert into public.events (id, user_id, name, payload) values ('${EA}', '${A}', 'a', '{}'), ('${EA2}', '${A}', 'a2', '{}'), ('${EB}', '${B}', 'b', '{}')`);
// This migration and the ones after it (20261211: rows go with the event).
const LATER = allMigs().filter(f => f >= NEW);
for (let i = 0; i < 2; i++) {
  for (const f of LATER) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n')[0]);
  }
}

// 1. thirty claims for one event and one kind, then a refusal
const got = [];
for (let i = 0; i < 30; i++) got.push(claim(A, EA));
pass('30 claims for one event pass, counting down 29 … 0', got[0] === 29 && got[29] === 0 && got.every(x => typeof x === 'number'), `${got[0]} … ${got[29]}`);
const c31 = claim(A, EA);
pass('the 31st for that event is refused as the EVENT\'s limit', /event ai limit reached/.test(c31), c31);
// 2. not per day: the rows are a week old and still count
q(`update public.ai_usage set created_at = now() - interval '8 days' where event_id = '${EA}'`);
const old = claim(A, EA);
pass('a week later the event is still at its cap (not per day)', /event ai limit reached/.test(old), old);
q(`select public.prune_ai_usage()`);
pass('the manual sweep keeps an event\'s rows', +q(`select count(*) from public.ai_usage where event_id = '${EA}'`) === 30);
// 3. every kind has its own 30; another event its own
pass('another kind on the same event has its own 30', claim(A, EA, 'excel-import') === 29);
pass('another event of the same host has its own 30', claim(A, EA2) === 29);
// 4. someone else's event, or none
pass('another host\'s event is refused', /event not found/.test(claim(A, EB)));
pass('no event is refused', /event not found/.test(claim(A, null)));
// 5. more for one event, by hand
q(`insert into public.ai_event_bonus (event_id, extra, note) values ('${EA}', 5, 'פנה אלינו')`);
pass('a bonus of 5 opens five more for that event', claim(A, EA) === 4);
const bonusRead = sh(`select count(*) from public.ai_event_bonus`, A);
pass('a host cannot read the bonus table', bonusRead.ok && bonusRead.out === '0', bonusRead.out ?? bonusRead.err);
const bonusWrite = sh(`insert into public.ai_event_bonus (event_id, extra) values ('${EA2}', 1000)`, A);
pass('nor give himself a bonus', !bonusWrite.ok, bonusWrite.err);
// 6. the hourly and global ceilings still hold
q(`delete from public.ai_usage`);
for (let i = 0; i < 3; i++) claim(A, EA2, 'detect-floor-plan', 3);
pass('the per-user hourly limit still holds', /rate limit reached/.test(claim(A, EA2, 'detect-floor-plan', 3)));
q(`delete from public.ai_usage; update public.app_settings set ai_daily_global_cap = 2 ${SET}`);
claim(A, EA2); claim(B, EB);
pass('the global daily ceiling still holds', /global ai limit reached/.test(claim(A, EA2)));
q(`update public.app_settings set ai_daily_global_cap = 300 ${SET}`);
// 7. ten at once with room for three → exactly three
// (the bonus of step 5 goes first — with it the cap would be 8, which is how this check first failed)
q(`delete from public.ai_usage; delete from public.ai_event_bonus; update public.app_settings set ai_per_event_cap = 3 ${SET}`);
await par(DB, Array.from({ length: 10 }, () => `begin; set local role authenticated; set local request.jwt.claims = '{"sub":"${A}","role":"authenticated"}';
  select public.claim_ai_event_call('detect-floor-plan', '${EA}', 100); select pg_sleep(0.2); commit;`));
pass('ten claims at once with a cap of 3 → exactly 3', +q(`select count(*) from public.ai_usage where event_id = '${EA}'`) === 3,
  q(`select count(*) from public.ai_usage where event_id = '${EA}'`));
pass('the cap is a setting (lowered to 3 above)', +q(`select ai_per_event_cap from public.app_settings ${SET}`) === 3);
q(`update public.app_settings set ai_per_event_cap = 30 ${SET}`);
// 8. the old per-user claim is GONE (20261213000000_drop_claim_ai_call, 12.12).
// Until that migration this check asserted the opposite — "still resolves" —
// and failed on every run after it landed: the harness followed the old rule,
// not the code. Gone means a client from before gets "does not exist", never a
// second path around the per-event cap.
const legacy = sh(`select public.claim_ai_call('detect-floor-plan')`, B);
pass('the old one-argument claim is gone (no path around the per-event cap)', !legacy.ok && /claim_ai_call.*does not exist/.test(legacy.err), legacy.err ?? legacy.out);
pass('— and no overload of it survives', +q(`select count(*) from pg_proc where proname = 'claim_ai_call' and pronamespace = 'public'::regnamespace`) === 0);
// 9. a host cannot write usage directly
pass('a host cannot insert usage rows', !sh(`insert into public.ai_usage (user_id, kind, event_id) values ('${A}', 'x', '${EA}')`, A).ok);
pass('nor delete his own', sh(`delete from public.ai_usage where user_id = '${A}' returning 1`, A).out === '');

// 10. an event's rows go with it (20261211) — the privacy page says so.
// Since 195.7a the host's delete puts the event in the bin for 30 days
// (20261222100100): the row stays, so the AI rows and the bonus stay WITH it
// — a delete and a restore must not hand the event a fresh AI allowance —
// and the event can claim nothing while it is there. They go when the row
// does: the purge's real delete (event_bin_purge_finalize), as before.
q(`delete from public.ai_usage; delete from public.ai_event_bonus`);
claim(A, EA); claim(A, EA); claim(B, EB);
q(`insert into public.ai_event_bonus (event_id, extra) values ('${EA}', 3)`);
const del = sh(`delete from public.events where id = '${EA}' returning 1`, A);
const binned = q(`select (deleted_at is not null)::text from public.events where id = '${EA}'`);
pass('the host deletes the event — it goes to the bin', del.ok && del.out === '' && binned === 'true', del.err ?? `${del.out}|${binned}`);
pass('— in the bin it keeps its AI rows and bonus (a restore is no fresh allowance)', +q(`select count(*) from public.ai_usage where event_id = '${EA}'`) === 2
  && +q(`select count(*) from public.ai_event_bonus where event_id = '${EA}'`) === 1);
pass('— and claims nothing while it is there', typeof claim(A, EA) === 'string');
q(`update public.events set deleted_at = now() - interval '31 days' where id = '${EA}'`);
const fin = sh(`set local role service_role; select public.event_bin_purge_finalize('${EA}')`);
pass('the purge deletes it for good — its AI rows and its bonus go with it', fin.ok && fin.out === 't'
  && +q(`select count(*) from public.ai_usage where event_id = '${EA}'`) === 0
  && +q(`select count(*) from public.ai_event_bonus where event_id = '${EA}'`) === 0, fin.err ?? fin.out);
pass('— another event\'s rows stay', +q(`select count(*) from public.ai_usage where event_id = '${EB}'`) === 1);

const failed = checks.filter(c => !c).length;
console.log(failed ? `\n${failed} FAILED` : `\nall ${checks.length} passed`);
process.exit(failed ? 1 : 0);
