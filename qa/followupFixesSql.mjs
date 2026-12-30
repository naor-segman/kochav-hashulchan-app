/* WORKPLAN 195 follow-up — the second review of the 30.12 tracks, on a real
 * PostgreSQL 16: every migration before 20261230100100 replayed in order, a
 * few rows written the way production could hold them, then 20261230100100
 * and everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/fx2-pg QA_PG_PORT=7377 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/fx2-pg QA_PG_PORT=7377 node qa/followupFixesSql.mjs
 *   QA_PG_DIR=/tmp/fx2-pg QA_PG_PORT=7377 node qa/followupFixesSql.mjs --prove-fail
 *
 * Calls are sent as PostgREST sends them: `set local role authenticated` with
 * `request.jwt.claims`, under RLS. --prove-fail edits the migrations ON DISK
 * from bytes held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const FIRST = '20261230100100_paid_event_lock.sql';
const FIX = '20261230100500_followup_fixes.sql';
const LOCK = '20261230100100_paid_event_lock.sql';
const CS = '20261230100300_comanager_simple.sql';
const R3 = '20261230100600_round3.sql';
const DB = 'followup';
const SELF = fileURLToPath(import.meta.url);

// ── prove-fail ───────────────────────────────────────────────────────────────
const MUTANTS = [
  // 1 — a package for one event never spans the account
  { file: FIX, name: '1: the entitlement reads the old "null and manual" comp test',
    from: "and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))\n       and s.plan in ('pro', 'enterprise')\n     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc\n     limit 1), 'free');",
    to: "and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))\n       and s.plan in ('pro', 'enterprise')\n     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc\n     limit 1), 'free');" },
  { file: FIX, name: '1: the allowance reads the old comp test',
    from: "(s.event_id = p_event or (s.event_id is null and s.scope = 'account'))",
    to: "(s.event_id = p_event or (s.event_id is null and s.is_manually_managed is true))" },
  { file: FIX, name: '1: the best plan of the account reads the old comp test',
    from: "(s.event_id is not null or s.scope = 'account')\n       and s.plan in ('pro', 'enterprise')",
    to: "(s.event_id is not null or s.is_manually_managed is true)\n       and s.plan in ('pro', 'enterprise')" },
  { file: FIX, name: '1: the purchased records read the old comp test',
    from: "     and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))\n     and s.plan in ('pro', 'enterprise')\n   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,\n            (s.event_id is not null) desc, s.created_at desc\n   limit 1;\n$$;\nrevoke all on function public.event_purchased_records",
    to: "     and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))\n     and s.plan in ('pro', 'enterprise')\n   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,\n            (s.event_id is not null) desc, s.created_at desc\n   limit 1;\n$$;\nrevoke all on function public.event_purchased_records" },
  { file: FIX, name: '1: an insert without scope is always "event"',
    from: "case when new.event_id is null and new.is_manually_managed then 'account' else 'event' end);",
    to: "'event');" },
  { file: FIX, name: '1: a deleted event does not end its package',
    from: "      new.expires_at := now();\n    end if;\n    new.updated_at := now();",
    to: "      null;\n    end if;\n    new.updated_at := now();" },
  { file: FIX, name: '1: the backfill calls every manual row without an event a comp',
    from: "          and not exists (select 1 from public.admin_audit_log a\n                           where a.action = 'package.grant'\n                             and a.after ->> 'subscription_id' = s.id::text\n                             and a.after ->> 'event_id' is not null)\n",
    to: '\n' },
  { file: FIX, name: '1: the scope can be changed later',
    from: "    raise exception 'subscriptions.scope is fixed when the row is written' using errcode = '22023';",
    to: '    null;' },
  { file: FIX, name: '1: the panel does not hear the scope',
    from: "             'scope', s.scope, 'event_deleted_at', s.event_deleted_at,\n", to: '' },
  // admin_user_detail's live definition is 20261230100600_round3's (it adds
  // support_bot): the customer screen's half of the mutant above is aimed there.
  { file: R3, name: '1: the customer screen does not hear the scope',
    from: "               'scope', s.scope, 'event_deleted_at', s.event_deleted_at,\n", to: '' },
  { file: LOCK, name: '1: the admin delete leaves the package live',
    from: "    update public.subscriptions set status = 'cancelled', expires_at = now(), updated_at = now()\n     where id = s.id;\n",
    to: '' },
  { file: LOCK, name: '1: the cancelled package is not logged',
    from: "    perform public.admin_log('package.revoke', 'event', e.id::text,", to: "    perform public.admin_log('package.other', 'event', e.id::text," },
  // 2 — account deletion with a live package
  { file: FIX, name: '2: account deletion counts provider purchases only',
    from: "          and (s.is_manually_managed = false\n               or (s.event_id is not null and s.plan in ('pro', 'enterprise')))\n",
    to: "          and s.is_manually_managed = false\n" },
  { file: FIX, name: '2: account deletion no longer counts a provider purchase',
    from: "          and (s.is_manually_managed = false\n               or (s.event_id is not null", to: "          and (false\n               or (s.event_id is not null" },
  // 3 — a restored version keeps to the records cap
  { file: FIX, name: '3: the restore does not check the records',
    from: "  if p_actor is distinct from 'admin' then\n    v_allow := public.event_record_allowance(e.id, e.user_id);",
    to: "  if false then\n    v_allow := public.event_record_allowance(e.id, e.user_id);" },
  { file: FIX, name: '3: a restore that does not grow the count is refused too',
    from: "      if v_new > v_old and v_new > v_allow then", to: "      if v_new > v_allow then" },
  { file: FIX, name: '3: the admin is held to the cap',
    from: "  if p_actor is distinct from 'admin' then", to: "  if true then" },
  { file: FIX, name: '3: the used-and-deleted rows are not counted',
    from: "      v_new := public.event_records_count(e.id, v_pay);", to: "      v_new := public.event_records_used(v_pay);" },
  { file: FIX, name: '3: no Hebrew hint',
    from: /,\n                hint = format\('הגרסה הזו[^\n]*\);/, to: ';' },
  // 4 — the ping names a manager, never an admin
  { file: CS, name: '4: the ping stores whoever wrote',
    from: "    if v_by is not null and v_by is distinct from new.user_id\n", to: "    if false and v_by is distinct from new.user_id\n" },
  { file: CS, name: '4: the second manager is not named',
    from: "       and not exists (select 1 from public.event_managers m where m.event_id = new.id and m.user_id = v_by) then\n      v_by := null;",
    to: "       then\n      v_by := null;" },
  // 6 — the swap keeps to the shared ceiling; a new second manager pings
  { file: CS, name: '6: the swap adds the old owner past 20',
    from: "      if (select count(*) from public.event_managers m where m.user_id = old.user_id) < 20 then",
    to: "      if true then" },
  { file: CS, name: '6: the transfer does not say the old owner was left off',
    from: "  v_kept := v_swap and exists (select 1 from public.event_managers m\n                                where m.event_id = p_event and m.user_id = e.user_id);",
    to: "  v_kept := v_swap;" },
  { file: CS, name: '6: a new second manager does not ping',
    from: "  after insert on public.event_managers\n  for each row execute function public.event_managers_ping();",
    to: "  after insert on public.event_managers\n  for each row when (false) execute function public.event_managers_ping();" },
  // claim_my_manager_invites' live definition is 20261230100600_round3's (the
  // invitation's 14 days): the mutant is aimed there, at its text.
  { file: R3, name: '6: an open invitation is not listened to',
    from: "                or exists (select 1 from public.event_manager_invites inv\n                            where inv.event_id = e.id and inv.accepted_at is null and inv.revoked_at is null\n                              and inv.expires_at > now()))",
    to: "                or false)" },
];

if (process.argv.includes('--prove-fail')) {
  const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
  const list = only ? MUTANTS.filter(m => m.name.startsWith(only + ':')) : MUTANTS;
  const files = [...new Set(list.map(m => m.file))];
  const orig = Object.fromEntries(files.map(f => [f, readFileSync(`${MIGDIR}/${f}`)]));
  let allRed = true;
  try {
    for (const m of list) {
      const text = orig[m.file].toString();
      const mutated = typeof m.from === 'string' ? text.split(m.from).join(m.to) : text.replace(m.from, m.to);
      if (mutated === text) { console.log(`✗ mutation "${m.name}" did not apply`); allRed = false; continue; }
      writeFileSync(`${MIGDIR}/${m.file}`, mutated);
      const r = spawnSync('node', [SELF], { encoding: 'utf8', maxBuffer: 1 << 26, env: process.env });
      writeFileSync(`${MIGDIR}/${m.file}`, orig[m.file]);
      const red = r.status !== 0;
      allRed &&= red;
      const why = (r.stdout.split('\n').filter(l => l.startsWith('✗')).slice(0, 2).join(' | ')) || r.stderr.slice(0, 200);
      console.log(`${red ? '✓' : '✗'} mutant "${m.name}" → ${red ? 'RED' : 'still green'}  — ${why.slice(0, 300)}`);
    }
  } finally {
    for (const f of files) writeFileSync(`${MIGDIR}/${f}`, orig[f]);
  }
  const back = files.every(f => readFileSync(`${MIGDIR}/${f}`).equals(orig[f]));
  console.log(`migrations restored byte for byte: ${back}`);
  process.exit(allRed && back ? 0 : 1);
}

// ── plumbing ─────────────────────────────────────────────────────────────────
const checks = [];
const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const q = (sql) => psql(DB, sql);
const roleOf = (who) => who === 'anon' ? `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`
  : who === 'service' ? `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';`
  : `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated' })}';`;
function sh(sql, who) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${who ? roleOf(who) : ''} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return {
    ok: false,
    state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1],
    err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr,
    hint: (r.stderr.match(/HINT:\s+([^\n]*)/) || [])[1] || '',
  };
}
const J = (r) => { if (!r.ok) throw new Error(r.err); return JSON.parse(r.out || 'null'); };
const lit = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`;
const rows = (n, from = 0, p = 'g') => Array.from({ length: n }, (_, i) => ({ id: `${p}${from + i}`, name: `אורח ${from + i}` }));
const uid = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const eid = (n) => `${String(n).padStart(8, '0')}-1111-4111-8111-${String(n).padStart(12, '0')}`;
const live = (id) => q(`select deleted_at is null from public.events where id = '${id}'`) === 't';
const purge = (id) => { q(`update public.events set deleted_at = now() - interval '31 days' where id = '${id}'`); return sh(`select public.event_bin_purge_finalize('${id}')`, 'service'); };

const ADM = uid(1);
// 3 — versions
const V1 = uid(31), VM = uid(32), EV = eid(31), EW = eid(32), EX = eid(33);
// 4 — pings
const P1 = uid(41), PM = uid(42), EP4 = eid(41);
// 6 — swap ceiling, the new manager's ping
const O6 = uid(61), N6 = uid(62), O7 = uid(71), M7 = uid(72), E6 = eid(61), E7 = eid(71);
const OTH = Array.from({ length: 20 }, (_, i) => uid(600 + i)), OTHE = Array.from({ length: 20 }, (_, i) => eid(600 + i));
// 2 — account deletion
const D1 = uid(21), D2 = uid(22), D3 = uid(23), ED1 = eid(21), ED3 = eid(23);
// 1 — packages
const U1 = uid(11), U2 = uid(12), U3 = uid(13), U4 = uid(14), U5 = uid(15);
const E1 = eid(11), E1b = eid(111), E2 = eid(12), E2b = eid(121), E3 = eid(13), E3b = eid(131), E4 = eid(14), E5 = eid(15), E5b = eid(151);

// ── build: the base, then rows production could hold, then the new files ──
newDb(DB);
const base = applyAll(DB, allMigs().filter(f => f < FIRST), { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok).map(r => r.f + ' ' + r.err.slice(0, 300))); process.exit(1); }
q(`insert into auth.users (id, email, created_at, email_confirmed_at) values ('${ADM}', 'admin@x.test', now(), now()),
   ${[U1, U2, U3, U4, U5, D1, D2, D3, V1, VM, P1, PM, O6, N6, O7, M7, ...OTH].map((u, i) => `('${u}', 'u${i + 1}@x.test', now(), now())`).join(', ')}`);
q(`update public.profiles set role = 'admin' where id = '${ADM}'`);
q(`insert into public.events (id, user_id, name, payload) values
   ('${E1}', '${U1}', 'נמכרה ביד', ${lit({ guests: [] })}), ('${E1b}', '${U1}', 'אירוע אחר', ${lit({ guests: rows(100) })}),
   ('${E2}', '${U2}', 'נמכרה ביד ונמחקה לפני התיקון', ${lit({ guests: [] })}), ('${E2b}', '${U2}', 'אחר', ${lit({ guests: [] })}),
   ('${E3}', '${U3}', 'אירוע', ${lit({ guests: [] })}), ('${E3b}', '${U3}', 'אירוע שני', ${lit({ guests: [] })}),
   ('${E4}', '${U4}', 'אירוע', ${lit({ guests: [] })}),
   ('${E5}', '${U5}', 'שולם', ${lit({ guests: [] })}), ('${E5b}', '${U5}', 'אחר', ${lit({ guests: [] })})`);
// Production-shaped history, BEFORE the fix: an admin package for E2, whose
// event was then deleted for real — event_id went null and the row is still live.
J(sh(`select public.admin_grant_package('${U2}', '${E2}', 'pro', null, 'נמכר ביד')`, ADM));
q(`delete from public.events where id = '${E2}'`);
// …and an account comp (U3), granted with no event.
J(sh(`select public.admin_grant_package('${U3}', null, 'pro', null, 'מתנה')`, ADM));

const LATER = allMigs().filter(f => f >= FIRST);
for (let i = 0; i < 2; i++) {
  for (const f of LATER) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n').filter(l => /ERROR/.test(l)).join(' '));
  }
}
console.log(q('select version()').split(' ').slice(0, 2).join(' '), '(local)  ·  production: PostgreSQL 17');

// ── 1. a package for one event never turns account-wide ─────────────────────
{
  pass('1 backfill: the comp granted with no event is "account"',
    q(`select string_agg(scope, ',') from public.subscriptions where user_id = '${U3}'`) === 'account');
  pass('1 backfill: the package granted for E2 (its event already gone) is "event", and ended',
    q(`select scope || '|' || (expires_at <= now())::text || '|' || (event_deleted_at is not null)::text from public.subscriptions where user_id = '${U2}'`) === 'event|true|true',
    q(`select scope || '|' || coalesce(expires_at::text, 'null') from public.subscriptions where user_id = '${U2}'`));
  pass('1 …so U2\'s other event is free (it read "pro" before the fix)',
    q(`select public.event_entitlement_plan('${E2b}') || '|' || public.event_record_allowance('${E2b}', '${U2}')`) === 'free|100');

  const g = J(sh(`select public.admin_grant_package('${U1}', '${E1}', 'pro', null, 'נמכר ביד')`, ADM));
  q(`update public.subscriptions set records = 300 where id = '${g.id}'`);
  pass('1 a package given for an event is "event"', q(`select scope from public.subscriptions where id = '${g.id}'`) === 'event');
  const c = J(sh(`select public.admin_grant_package('${U4}', null, 'enterprise', null, 'מתנה')`, ADM));
  pass('1 a package given with no event is "account"', q(`select scope from public.subscriptions where id = '${c.id}'`) === 'account');
  q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${U5}', '${E5}', 'pro', 'active')`);
  pass('1 a provider purchase is "event"', q(`select scope from public.subscriptions where user_id = '${U5}'`) === 'event');
  pass('1 before: E1 pro / 300, the other event free / 100',
    q(`select public.event_entitlement_plan('${E1}') || '|' || public.event_record_allowance('${E1}', '${U1}') || '|' || public.event_entitlement_plan('${E1b}') || '|' || public.event_record_allowance('${E1b}', '${U1}')`) === 'pro|300|free|100');

  // The path that turned it account-wide: the event purged with its package still live.
  const pr = purge(E1);
  pass('1 E1 purged from the bin with its package still live', pr.ok && q(`select count(*) from public.events where id = '${E1}'`) === '0', pr.err);
  pass('1 …the row is kept (the record of the sale), without its event, stamped and ended',
    q(`select (event_id is null)::text || '|' || scope || '|' || (event_deleted_at is not null)::text || '|' || (expires_at <= now())::text from public.subscriptions where id = '${g.id}'`) === 'true|event|true|true',
    q(`select row_to_json(s)::text from public.subscriptions s where id = '${g.id}'`));
  pass('1 …and the account\'s other event stays free / 100 (the review measured pro / 300)',
    q(`select public.event_entitlement_plan('${E1b}') || '|' || public.event_record_allowance('${E1b}', '${U1}') || '|' || coalesce(public.event_purchased_records('${E1b}')::text, 'null') || '|' || public.account_best_plan('${U1}')`) === 'free|100|null|free',
    q(`select public.event_entitlement_plan('${E1b}') || '|' || public.event_record_allowance('${E1b}', '${U1}')`));
  const add = sh(`update public.events set payload = ${lit({ guests: rows(101) })} where id = '${E1b}'`, U1);
  pass('1 …so its 101st record is refused', !add.ok && /event_quota:records/.test(add.err), add.err);

  // Belt and braces: the rules themselves read the scope, not the expiry
  // alone. A live manual row with no event that was NOT granted as a comp
  // (written by hand, say) grants nothing either.
  q(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed, scope, records)
     values ('${U1}', null, 'enterprise', 'active', true, 'event', 500)`);
  pass('1 a live manual row of scope "event" with no event grants nothing (plan, records, amount)',
    q(`select public.event_entitlement_plan('${E1b}') || '|' || public.event_record_allowance('${E1b}', '${U1}') || '|' || coalesce(public.event_purchased_records('${E1b}')::text, 'null') || '|' || coalesce(public.event_purchased_amount('${E1b}')::text, 'null') || '|' || public.account_best_plan('${U1}')`) === 'free|100|null|null|free',
    q(`select public.event_entitlement_plan('${E1b}') || '|' || public.event_record_allowance('${E1b}', '${U1}') || '|' || public.account_best_plan('${U1}')`));

  const del3 = purge(E3);
  pass('1 an account comp is not touched by another event\'s purge: U3\'s other event stays pro',
    del3.ok && q(`select public.event_entitlement_plan('${E3b}') || '|' || scope || '|' || (expires_at is null)::text from public.subscriptions where user_id = '${U3}'`) === 'pro|account|true');

  const sc = sh(`update public.subscriptions set scope = 'account', event_id = null where id = '${g.id}'`);
  pass('1 the scope cannot be changed afterwards', !sc.ok && /scope is fixed/.test(sc.err), sc.err);
  const shape = sh(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed, scope) values ('${U5}', '${E5b}', 'pro', 'active', true, 'account')`);
  pass('1 "account" with an event is refused by the check', !shape.ok && /subscriptions_scope_account_shape/.test(shape.err), shape.err);
  const paidComp = sh(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed, scope) values ('${U5}', null, 'pro', 'active', false, 'account')`);
  pass('1 "account" for a provider row is refused too', !paidComp.ok && /subscriptions_scope_account_shape/.test(paidComp.err), paidComp.err);

  const lp = J(sh(`select public.admin_list_purchases('all', null, 50)`, ADM));
  const row = (lp?.rows || []).find(r => r.id === g.id);
  pass('1 the panel\'s purchases list says scope and event_deleted_at', row?.scope === 'event' && !!row?.event_deleted_at, JSON.stringify(row));
  const lv = J(sh(`select public.admin_list_purchases('live', null, 50)`, ADM));
  pass('1 …and the ended row is not among the live ones', !(lv?.rows || []).some(r => r.id === g.id));
  const ud = J(sh(`select public.admin_user_detail('${U3}')`, ADM));
  pass('1 the customer screen says scope', ud?.purchases?.[0]?.scope === 'account', JSON.stringify(ud?.purchases?.[0]));
}

// ── 1'. the admin's delete ends the event's package (cancel → refund → delete)
{
  const r = J(sh(`select public.admin_delete_event('${E4}', 'ביקש למחוק')`, ADM));
  pass('1 the admin deletes an event of an account with a comp: nothing is cancelled', r?.packages_cancelled === 0 && !live(E4), JSON.stringify(r));
  pass('1 …the account comp stays live',
    q(`select status || '|' || (expires_at is null)::text from public.subscriptions where user_id = '${U4}'`) === 'active|true');
}
{
  const r = J(sh(`select public.admin_delete_event('${E5}', 'ביטול עסקה, הוחזר')`, ADM));
  pass('1 the admin deletes a PAID event: its package is cancelled', r?.paid === true && r?.packages_cancelled === 1 && !live(E5), JSON.stringify(r));
  pass('1 …the row: cancelled, expired now, kept',
    q(`select status || '|' || (expires_at <= now())::text from public.subscriptions where event_id = '${E5}'`) === 'cancelled|true');
  pass('1 …logged as package.revoke with the note, and in event.delete',
    q(`select note from public.admin_audit_log where action = 'package.revoke' and target_id = '${E5}' order by id desc limit 1`) === 'ביטול עסקה, הוחזר'
    && q(`select jsonb_array_length(after -> 'packages_cancelled') from public.admin_audit_log where action = 'event.delete' and target_id = '${E5}' order by id desc limit 1`) === '1');
  const back = sh(`select public.restore_deleted_event('${E5}')`, U5);
  pass('1 the customer takes it back from the bin — it comes back FREE',
    back.ok && live(E5) && q(`select public.event_paid_lock('${E5}')::text || '|' || public.event_entitlement_plan('${E5}')`) === 'false|free', back.err);
  const del = sh(`delete from public.events where id = '${E5}'`, U5);
  pass('1 …and, free, the customer can delete it again', del.ok && !live(E5), del.err);
}

// ── 2. account deletion with a live package stays blocked (13d) ─────────────
{
  q(`insert into public.events (id, user_id, name, payload) values
     ('${ED1}', '${D1}', 'נמכרה ביד', ${lit({ guests: [] })}), ('${ED3}', '${D3}', 'אירוע', ${lit({ guests: [] })})`);
  const g = J(sh(`select public.admin_grant_package('${D1}', '${ED1}', 'pro', null, 'נמכר ביד')`, ADM));
  const r = sh(`select public.account_delete_begin('מחיקה')`, D1);
  pass('2 a package the admin gave for an event blocks deleting the account (the review measured it passing)',
    !r.ok && /רכישה פעילה/.test(r.err) && q(`select count(*) from public.admin_audit_log where action = 'user.self_delete' and target_id = '${D1}'`) === '0', r.ok ? r.out : r.err);
  J(sh(`select public.admin_revoke_package('${g.id}', 'הוחזר')`, ADM));
  const r2 = sh(`select public.account_delete_begin('מחיקה')`, D1);
  pass('2 …taken back → the account can be deleted', r2.ok && JSON.parse(r2.out).audit_id > 0, r2.err);

  J(sh(`select public.admin_grant_package('${D2}', null, 'pro', null, 'מתנה')`, ADM));
  const r3 = sh(`select public.account_delete_begin('מחיקה')`, D2);
  pass('2 an account comp (a gift, not a purchase) does not block it', r3.ok, r3.err);

  q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${D3}', null, 'pro', 'active')`);
  const r4 = sh(`select public.account_delete_begin('מחיקה')`, D3);
  pass('2 a live provider purchase still blocks it (as before)', !r4.ok && /רכישה פעילה/.test(r4.err), r4.ok ? r4.out : r4.err);
}

// ── 3. a restored version keeps to the records cap ──────────────────────────
{
  const version = (ev, n, from = 0) => q(`insert into public.event_versions (event_id, user_id, reason, actor, guest_rows, payload)
     values ('${ev}', '${V1}', 'auto', 'system', ${n}, ${lit({ guests: rows(n, from) })}) returning id`);
  const count = (ev) => q(`select public.event_records_count('${ev}', payload) from public.events where id = '${ev}'`);
  q(`insert into public.events (id, user_id, name, payload) values
     ('${EV}', '${V1}', 'גרסאות', ${lit({ guests: [...rows(50), ...rows(50, 500)] })}),
     ('${EW}', '${V1}', 'גרסה קטנה', ${lit({ guests: rows(50) })}),
     ('${EX}', '${V1}', 'מעל אחרי הורדה', ${lit({ guests: rows(100) })})`);
  q(`insert into public.event_managers (event_id, user_id, invited_by) values ('${EV}', '${VM}', '${V1}')`);
  // The review's path: 100 rows, the second 50 were sent a message and then
  // replaced — they keep counting; the old version brings 100 rows back.
  const old = version(EV, 100);
  J(sh(`select public.mark_records_used('${EV}', array(select 'g' || (500 + i) from generate_series(0, 49) i))`, 'service'));
  q(`update public.events set payload = ${lit({ guests: [...rows(50), ...rows(50, 900)] })} where id = '${EV}'`);
  q(`update public.events set payload = ${lit({ guests: rows(50) })} where id = '${EV}'`);
  pass('3 …the host trims the list to 50 rows: 100 records with the 50 used', count(EV) === '100', count(EV));
  const r = sh(`select public.restore_event_version(${old})`, V1);
  pass('3 restoring the 100-row version (→ 150 records, package 100) is refused (the review measured it written)',
    !r.ok && /^version_records/.test(r.err) && count(EV) === '100', `${r.ok ? r.out : r.err} | ${count(EV)}`);
  pass('3 …with the Hebrew sentence and both numbers', /הגרסה הזו מכילה 150 רשומות/.test(r.hint) && /\(100\)/.test(r.hint), r.hint);
  pass('3 …and no "before restore" copy was written', q(`select count(*) from public.event_versions where event_id = '${EV}' and reason = 'before_restore'`) === '0');
  const rm = sh(`select public.restore_event_version(${old})`, VM);
  pass('3 the second manager is refused the same way', !rm.ok && /^version_records/.test(rm.err), rm.ok ? rm.out : rm.err);
  const ra = sh(`select public.admin_restore_event_version(${old}, 'בקשת הלקוח')`, ADM);
  pass('3 the admin may restore it (exempt, as from the cap)', ra.ok && count(EV) === '150', ra.ok ? count(EV) : ra.err);

  const small = version(EW, 80);
  const rs = sh(`select public.restore_event_version(${small})`, V1);
  pass('3 a version within the package restores (50 → 80 of 100)', rs.ok && count(EW) === '80', rs.ok ? count(EW) : rs.err);

  J(sh(`select public.admin_set_event_records('${EX}', 50, 'הורדה')`, ADM));
  const down = version(EX, 90);
  const rd = sh(`select public.restore_event_version(${down})`, V1);
  pass('3 over the package after a downgrade: a version that does not grow the count restores (100 → 90 of 50)', rd.ok && count(EX) === '90', rd.ok ? count(EX) : rd.err);
  const up = version(EX, 95);
  const ru = sh(`select public.restore_event_version(${up})`, V1);
  pass('3 …one that grows it is refused (90 → 95 of 50)', !ru.ok && /^version_records/.test(ru.err) && count(EX) === '90', ru.ok ? ru.out : ru.err);
}

// ── 4. the ping names a manager, never an admin ─────────────────────────────
{
  q(`insert into public.events (id, user_id, name, payload) values ('${EP4}', '${P1}', 'משותף', ${lit({ guests: rows(3) })})`);
  q(`insert into public.event_managers (event_id, user_id, invited_by) values ('${EP4}', '${PM}', '${P1}')`);
  const by = () => q(`select coalesce(updated_by::text, 'null') from public.event_sync_pings where event_id = '${EP4}'`);
  const o = sh(`update public.events set name = 'משותף 2' where id = '${EP4}'`, P1);
  pass('4 the owner saves → the ping names the owner', o.ok && by() === P1, o.err ?? by());
  const m = sh(`update public.events set name = 'משותף 3' where id = '${EP4}'`, PM);
  pass('4 the second manager saves → the ping names them', m.ok && by() === PM, m.err ?? by());
  const v = q(`insert into public.event_versions (event_id, user_id, reason, actor, guest_rows, payload)
     values ('${EP4}', '${P1}', 'auto', 'system', 2, ${lit({ guests: rows(2) })}) returning id`);
  const vb = q(`select version from public.events where id = '${EP4}'`);
  const a = sh(`select public.admin_restore_event_version(${v}, 'בקשת הלקוח')`, ADM);
  pass('4 support restores a version → the ping moves, and names nobody (the review saw the admin\'s id)',
    a.ok && q(`select version from public.events where id = '${EP4}'`) !== vb && by() === 'null', a.err ?? by());
  const pm = sh(`select coalesce(updated_by::text, 'none') from public.event_sync_pings where event_id = '${EP4}'`, PM);
  pass('4 …so the manager reading the ping (under RLS) sees no admin\'s account id', pm.ok && pm.out === 'none', pm.out ?? pm.err);
}

// ── 6. the swap keeps to the shared ceiling; a new second manager pings ───
{
  // O6 already co-manages 20 other accounts' events — the ceiling.
  q(`insert into public.events (id, user_id, name, payload) values
     ${OTHE.map((e, i) => `('${e}', '${OTH[i]}', 'של אחרים ${i}', ${lit({ guests: [] })})`).join(', ')},
     ('${E6}', '${O6}', 'עובר לבן הזוג', ${lit({ guests: [] })})`);
  q(`insert into public.event_managers (event_id, user_id, invited_by) values
     ${OTHE.map((e, i) => `('${e}', '${O6}', '${OTH[i]}')`).join(', ')}, ('${E6}', '${N6}', '${O6}')`);
  const n6 = q(`select email from public.profiles where id = '${N6}'`);
  const r = J(sh(`select public.admin_transfer_event('${E6}', '${n6}', 'החלפה')`, ADM));
  pass('6 a move to the second manager swaps the roles…', r?.roles_swapped === true && q(`select user_id from public.events where id = '${E6}'`) === N6, JSON.stringify(r));
  pass('6 …but an old owner already at 20 shared events is not added (the review saw a 21st)',
    q(`select count(*) from public.event_managers where event_id = '${E6}'`) === '0'
    && q(`select count(*) from public.event_managers where user_id = '${O6}'`) === '20');
  pass('6 …and the transfer says so: old_owner_kept false, logged with the reason',
    r?.old_owner_kept === false
    && q(`select (after ->> 'old_owner_kept') || '|' || (after ->> 'old_owner_not_kept') from public.admin_audit_log where action = 'event.transfer' and target_id = '${E6}' order by id desc limit 1`) === 'false|shared_cap');

  // Under the ceiling the swap keeps both (one shared event freed).
  q(`delete from public.event_managers where event_id = '${OTHE[0]}'`);
  q(`insert into public.event_managers (event_id, user_id, invited_by) values ('${E6}', '${O6}', '${N6}')`);
  const o6 = q(`select email from public.profiles where id = '${O6}'`);
  const back = J(sh(`select public.admin_transfer_event('${E6}', '${o6}', 'בחזרה')`, ADM));
  pass('6 under the ceiling the swap keeps both, old_owner_kept true',
    back?.roles_swapped === true && back?.old_owner_kept === true
    && q(`select user_id from public.event_managers where event_id = '${E6}'`) === N6, JSON.stringify(back));

  // The new manager's ping, and the owner listening from the invitation.
  q(`insert into public.events (id, user_id, name, payload) values ('${E7}', '${O7}', 'נוסיף מנהל', ${lit({ guests: [] })})`);
  const shared = () => J(sh(`select public.claim_my_manager_invites()`, O7))?.shared ?? [];
  pass('6 no invitation: the event is not listened to', !shared().includes(E7));
  const m7 = q(`select email from public.profiles where id = '${M7}'`);
  const inv = sh(`select public.invite_event_manager('${E7}', '${m7}')`, O7);
  pass('6 an open invitation: the owner\'s app listens to the event already', inv.ok && shared().includes(E7), inv.err ?? JSON.stringify(shared()));
  pass('6 …no ping yet', q(`select count(*) from public.event_sync_pings where event_id = '${E7}'`) === '0');
  const cl = J(sh(`select public.claim_my_manager_invites()`, M7));
  pass('6 the partner signs in: the invitation is taken', (cl?.claimed || []).some(c => c.event_id === E7), JSON.stringify(cl));
  pass('6 …and the event pinged at once, naming nobody, at the event\'s version',
    q(`select (version = (select version from public.events where id = '${E7}'))::text || '|' || coalesce(updated_by::text, 'null') from public.event_sync_pings where event_id = '${E7}'`) === 'true|null');
  pass('6 …the owner still listens to it (now a shared event)', shared().includes(E7));
  q(`update public.event_manager_invites set revoked_at = now() where event_id = '${E7}'`);
}

const failed = checks.filter(c => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
