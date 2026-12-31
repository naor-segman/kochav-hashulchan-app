/* WORKPLAN 195 round 3 — 20261230100600_round3 (the owner's answers of 30.12,
 * evening) — on a real PostgreSQL 16: every earlier migration replayed in
 * order, then this one and everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/r3pg QA_PG_PORT=55491 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/r3pg QA_PG_PORT=55491 node qa/round3Sql.mjs
 *   QA_PG_DIR=/tmp/r3pg QA_PG_PORT=55491 node qa/round3Sql.mjs --prove-fail [--only=1]
 *
 * 1. the event day opens the records cap (walk-ins at the door)
 * 2. a co-manager invitation expires 14 days after it was sent; re-sending
 *    starts the clock again
 * 3. a signup that did not finish is a lead after one day (was three)
 * 4. the support assistant answers paid accounts and those the admin opened
 *    it for; everyone else is refused before anything is counted
 *
 * Acts the way PostgREST does: `set local role authenticated|anon|service_role`
 * with `request.jwt.claims`. --prove-fail edits the migration ON DISK from
 * bytes held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261230100600_round3.sql';
const DB = 'round3';
const SELF = fileURLToPath(import.meta.url);

// ── prove-fail ───────────────────────────────────────────────────────────────
const MUTANTS = [
  // 1 — the event day
  { name: '1: the event day ends at midnight',
    from: "           ((p_at at time zone 'Asia/Jerusalem') - interval '6 hours')::date), false);",
    to: "           (p_at at time zone 'Asia/Jerusalem')::date), false);" },
  { name: '1: the event day is the UTC date',
    from: "           (p_at at time zone 'Asia/Jerusalem')::date,\n", to: "           (p_at at time zone 'UTC')::date,\n" },
  { name: '1: the list\'s save is not opened on the event day',
    from: "  if tg_op = 'UPDATE' and public.event_day_open(new.date) then\n    return new;\n  end if;\n", to: '' },
  { name: '1: an insert on its own day passes the cap too',
    from: "  if tg_op = 'UPDATE' and public.event_day_open(new.date) then", to: "  if public.event_day_open(new.date) then" },
  { name: '1: the family table is not opened on the event day',
    from: "  if public.event_day_open(v_date) then return new; end if;   -- round 3: the event day\n", to: '' },
  { name: '1: authenticated cannot run event_day_open (the invoker trigger breaks)',
    from: "grant execute on function public.event_day_open(text, timestamptz) to authenticated, service_role;",
    to: "revoke all on function public.event_day_open(text, timestamptz) from authenticated;" },
  // 2 — the invitation's 14 days
  { name: '2: new invitations still last 7 days',
    from: "alter column expires_at set default now() + interval '14 days';", to: "alter column expires_at set default now() + interval '7 days';" },
  { name: '2: invitations already open keep their old date',
    from: "update public.event_manager_invites i\n   set expires_at = i.created_at + interval '14 days'\n", to: "update public.event_manager_invites i\n   set expires_at = i.expires_at\n" },
  { name: '2: the address claims an expired invitation',
    from: "         and inv.expires_at > now()   -- round 3: 14 days, then the owner re-sends\n", to: '' },
  { name: '2: the owner listens for an expired invitation',
    from: "where inv.event_id = e.id and inv.accepted_at is null and inv.revoked_at is null\n                              and inv.expires_at > now()))",
    to: "where inv.event_id = e.id and inv.accepted_at is null and inv.revoked_at is null))" },
  // 3 — one day
  { name: '3: the settings row stays at 3',
    from: "update public.app_settings set leads_stalled_days = 1\n where id = '00000000-0000-0000-0000-000000000001' and leads_stalled_days = 3;",
    to: "select 1;" },
  { name: '3: the column default stays 3',
    from: "alter table public.app_settings alter column leads_stalled_days set default 1;", to: "select 1;" },
  { name: '3: a re-run overwrites the admin\'s own number',
    from: " where id = '00000000-0000-0000-0000-000000000001' and leads_stalled_days = 3;", to: " where id = '00000000-0000-0000-0000-000000000001';" },
  { name: '3: the fallback stays 3',
    from: "select greatest(coalesce(s.leads_stalled_days, 1), 1) into n_days", to: "select greatest(coalesce(s.leads_stalled_days, 3), 1) into n_days" },
  // 4 — who may ask the support assistant
  { name: '4: the gate lets everyone in',
    from: "  if public.support_bot_access(v_uid) is null then\n    return jsonb_build_object('ok', false, 'reason', 'no_access');\n  end if;\n", to: '' },
  { name: '4: no_access is counted',
    from: "  if public.support_bot_access(v_uid) is null then\n    return jsonb_build_object('ok', false, 'reason', 'no_access');\n  end if;\n  perform pg_advisory_xact_lock(hashtextextended('support_bot', 0));",
    to: "  perform pg_advisory_xact_lock(hashtextextended('support_bot', 0));\n  insert into public.support_bot_daily (day) values (d) on conflict (day) do nothing;\n  if public.support_bot_access(v_uid) is null then\n    update public.support_bot_daily set refused = refused + 1 where day = d;\n    return jsonb_build_object('ok', false, 'reason', 'no_access');\n  end if;" },
  { name: '4: every account counts as paid', file: '20261230100700_support_bot_comanager.sql',
    from: "    when public.account_best_plan(p_user) in ('pro', 'enterprise') then 'paid'", to: "    when true then 'paid'" },
  { name: '4: the admin\'s opening does nothing', file: '20261230100700_support_bot_comanager.sql',
    from: "    when exists (select 1 from public.support_bot_grants g where g.user_id = p_user) then 'granted'\n", to: '' },
  { name: '4: a second manager is left out', file: '20261230100700_support_bot_comanager.sql',
    from: "                    and public.event_entitlement_plan(e.id) in ('pro', 'enterprise')) then 'manager'", to: "                    and false) then 'manager'" },
  { name: '4: a second manager of a FREE event gets in', file: '20261230100700_support_bot_comanager.sql',
    from: "                    and public.event_entitlement_plan(e.id) in ('pro', 'enterprise')) then 'manager'", to: "                    ) then 'manager'" },
  { name: '4: a second manager of an event in the bin gets in', file: '20261230100700_support_bot_comanager.sql',
    from: "on e.id = m.event_id and e.deleted_at is null", to: "on e.id = m.event_id" },
  { name: '4: the switch without admin_assert',
    from: "  perform public.admin_assert('write');\n  if p_user is null or p_enabled is null then", to: "  if p_user is null or p_enabled is null then" },
  { name: '4: the switch writes no audit row',
    from: "  v_audit := public.admin_log('user.support_bot', 'user', p_user::text,", to: "  v_audit := null; perform jsonb_build_object('user.support_bot', 'user', p_user::text," },
  { name: '4: anon may ask who may ask',
    from: "revoke all on function public.my_support_bot_access() from public, anon;", to: "grant execute on function public.my_support_bot_access() to anon;" },
  { name: '4: the panel does not hear the switch',
    from: "           'support_bot', jsonb_build_object(", to: "           'support_bot_hidden', jsonb_build_object(" },
];

if (process.argv.includes('--prove-fail')) {
  const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
  const list = only ? MUTANTS.filter(m => m.name.startsWith(only + ':')) : MUTANTS;
  // A mutant of a function a later migration redefines names that file.
  const pathOf = (m) => `${MIGDIR}/${m.file ?? NEW}`;
  const origs = new Map(MUTANTS.map(m => [pathOf(m), readFileSync(pathOf(m))]));
  let allRed = true;
  try {
    for (const m of list) {
      const file = pathOf(m), orig = origs.get(file), text = orig.toString();
      const mutated = typeof m.from === 'string' ? text.split(m.from).join(m.to) : text.replace(m.from, m.to);
      if (mutated === text) { console.log(`✗ mutation "${m.name}" did not apply`); allRed = false; continue; }
      writeFileSync(file, mutated);
      const r = spawnSync('node', [SELF], { encoding: 'utf8', maxBuffer: 1 << 26, env: process.env });
      writeFileSync(file, orig);
      const red = r.status !== 0;
      allRed &&= red;
      const why = (r.stdout.split('\n').filter(l => l.startsWith('✗')).slice(0, 2).join(' | ')) || r.stderr.slice(0, 200);
      console.log(`${red ? '✓' : '✗'} mutant "${m.name}" → ${red ? 'RED' : 'still green'}  — ${why.slice(0, 300)}`);
    }
  } finally {
    for (const [f, o] of origs) writeFileSync(f, o);
  }
  const back = [...origs].every(([f, o]) => readFileSync(f).equals(o));
  console.log(`migration restored byte for byte: ${back}`);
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
    { input: `\\set VERBOSITY verbose\nbegin; ${who ? roleOf(who) : ''} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1],
    err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr,
    hint: (r.stderr.match(/HINT:\s*([^\n]*)/) || [])[1] || '' };
}
const E = (r) => (r.ok ? '' : `${r.state} ${r.err}`);
const J = (r) => { if (!r.ok) throw new Error(E(r)); return JSON.parse(r.out || 'null'); };
const lit = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`;
const list = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `g${from + i}`, name: `אורח ${from + i}` }));
const save = (who, ev, guests) => sh(`update public.events set payload = ${lit({ guests })} where id = '${ev}'`, who);
const count = (ev) => Number(q(`select jsonb_array_length(payload -> 'guests') from public.events where id = '${ev}'`));
const grantOf = (f, role) => q(`select has_function_privilege('${role}', 'public.${f}', 'execute')`) === 't';
const toPublic = (f) => q(`select exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where p.oid = 'public.${f}'::regprocedure and x.grantee = 0)`) === 't';
// Israel's date, `d` days from today — the dates the triggers are measured on.
const ilDate = (d) => q(`select to_char((now() at time zone 'Asia/Jerusalem')::date + ${d}, 'YYYY-MM-DD')`);

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';   // admin
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';   // customer
const M = 'dddddddd-0000-4000-8000-00000000000d';   // B's second manager on ED
const C = 'cccccccc-0000-4000-8000-00000000000c';   // a stranger

// ── build ────────────────────────────────────────────────────────────────────
newDb(DB);
const base = applyAll(DB, allMigs().filter(f => f < NEW), { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok).map(r => r.f + ' ' + r.err.slice(0, 300))); process.exit(1); }
q(`insert into auth.users (id, email, email_confirmed_at) values ('${A}', 'admin@x.test', now()), ('${B}', 'b@x.test', now()),
   ('${M}', 'm@x.test', now()), ('${C}', 'c@x.test', now())`);
q(`update public.profiles set role = 'admin' where id = '${A}'`);

// 2 — invitations written BEFORE this migration, under the 7-day rule.
const I1 = '0a000000-0000-4000-8000-000000000001';   // B's event, sent 10 days ago to p10 (expired by the old 7 days)
const I2 = '0a000000-0000-4000-8000-000000000002';   // B's event, sent 20 days ago to p20
const I3 = '0a000000-0000-4000-8000-000000000003';   // accepted long ago — left alone
const P10 = 'eeeeeeee-1000-4000-8000-000000000010', P20 = 'eeeeeeee-1000-4000-8000-000000000020', PAC = 'eeeeeeee-1000-4000-8000-000000000030';
const EV10 = 'e1000000-0000-4000-8000-000000000010', EV20 = 'e1000000-0000-4000-8000-000000000020', EVAC = 'e1000000-0000-4000-8000-000000000030';
q(`insert into auth.users (id, email, email_confirmed_at) values ('${P10}', 'p10@x.test', now()), ('${P20}', 'p20@x.test', now()), ('${PAC}', 'pac@x.test', now())`);
q(`insert into public.events (id, user_id, name, type, payload) values ('${EV10}', '${B}', 'עשרה ימים', 'חתונה', '{"guests":[]}'),
   ('${EV20}', '${B}', 'עשרים יום', 'חתונה', '{"guests":[]}'), ('${EVAC}', '${B}', 'התקבלה', 'חתונה', '{"guests":[]}')`);
q(`insert into public.event_manager_invites (id, event_id, email, token_hash, invited_by, created_at, expires_at, accepted_at, accepted_by) values
   ('${I1}', '${EV10}', 'p10@x.test', 'h1', '${B}', now() - interval '10 days', now() - interval '3 days', null, null),
   ('${I2}', '${EV20}', 'p20@x.test', 'h2', '${B}', now() - interval '20 days', now() - interval '13 days', null, null),
   ('${I3}', '${EVAC}', 'pac@x.test', 'h3', '${B}', now() - interval '40 days', now() - interval '33 days', now() - interval '39 days', '${PAC}')`);
q(`insert into public.event_managers (event_id, user_id, invited_by) values ('${EVAC}', '${PAC}', '${B}')`);

// 3 — the settings row as 20261230100200 left it.
const STALLED_BEFORE = q(`select leads_stalled_days from public.app_settings where id = '00000000-0000-0000-0000-000000000001'`);

const LATER = allMigs().filter(f => f >= NEW);
for (let i = 0; i < 2; i++) {
  for (const f of LATER) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n').filter(l => /ERROR/.test(l)).join(' '));
  }
}
console.log(q('select version()').split(' ').slice(0, 2).join(' '), '(local)  ·  production: PostgreSQL 17.6');

// ═════════════════════════════════════════════════════════════════════════════
// 1. The event day opens the records cap
// ═════════════════════════════════════════════════════════════════════════════
{
  const ED = '11111111-1111-4111-8111-111111111111';  // B, free, its date is today — the event day
  const ET = '22222222-2222-4222-8222-222222222222';  // B, free, tomorrow
  const EO = '33333333-3333-4333-8333-333333333333';  // B, free, two days ago — over
  const EN = '44444444-4444-4444-8444-444444444444';  // B, inserted on its own day
  const T0 = ilDate(0), T1 = ilDate(1), Tm2 = ilDate(-2);
  q(`insert into public.events (id, user_id, name, type, date, payload, collab_token) values
     ('${ED}', '${B}', 'היום', 'חתונה', '${T0}', ${lit({ guests: list(100) })}, 'collab-token-today-1'),
     ('${ET}', '${B}', 'מחר', 'חתונה', '${T1}', ${lit({ guests: list(100) })}, 'collab-token-tomorrow'),
     ('${EO}', '${B}', 'שלשום', 'חתונה', '${Tm2}', ${lit({ guests: list(100) })}, null)`);
  q(`insert into public.event_managers (event_id, user_id) values ('${ED}', '${M}')`);

  // a. the window, on fixed instants (the client's own, src/utils/packageRecords.test.js)
  const open = (d, at) => q(`select public.event_day_open('${d}', '${at}'::timestamptz)`) === 't';
  pass('summer: 23:59:59 the evening before → closed; 00:00 → open',
    !open('2026-06-10', '2026-06-09T20:59:59Z') && open('2026-06-10', '2026-06-09T21:00:00Z'));
  pass('summer: 05:59:59 the next morning → open; 06:00 → closed',
    open('2026-06-10', '2026-06-11T02:59:59Z') && !open('2026-06-10', '2026-06-11T03:00:00Z'));
  pass('winter, across the year: 00:00 → open, 06:00 on 1.1 → closed',
    !open('2026-12-31', '2026-12-30T21:59:59Z') && open('2026-12-31', '2026-12-30T22:00:00Z')
    && open('2026-12-31', '2027-01-01T03:59:59Z') && !open('2026-12-31', '2027-01-01T04:00:00Z'));
  pass('the nights the clocks move: still 06:00 on the wall clock (26.3.2027, 25.10.2026)',
    open('2027-03-25', '2027-03-26T02:59:59Z') && !open('2027-03-25', '2027-03-26T03:00:00Z')
    && open('2026-10-24', '2026-10-25T03:59:59Z') && !open('2026-10-24', '2026-10-25T04:00:00Z'));
  const bad = ['', 'x', '10/06/2026', '2026-02-30'].map(d => q(`select public.event_day_open('${d}', now())`)).join(',')
    + ',' + q(`select public.event_day_open(null, now())`);
  pass('no date, a malformed one, one that is not a day → false (never null)', bad === 'f,f,f,f,f', bad);
  pass('today in Israel is open, tomorrow and two days ago are not',
    q(`select public.event_day_open('${T0}')`) === 't' && q(`select public.event_day_open('${T1}')`) === 'f' && q(`select public.event_day_open('${Tm2}')`) === 'f');
  pass('event_day_open: authenticated + service_role, not anon, not PUBLIC',
    grantOf('event_day_open(text, timestamptz)', 'authenticated') && grantOf('event_day_open(text, timestamptz)', 'service_role')
    && !grantOf('event_day_open(text, timestamptz)', 'anon') && !toPublic('event_day_open(text, timestamptz)'));
  pass('events_records_cap stays SECURITY INVOKER; collab_guests_records_cap stays a definer; both internal',
    q(`select prosecdef::text from pg_proc where oid = 'public.events_records_cap'::regproc`) === 'false'
    && q(`select prosecdef::text || '|' || array_to_string(proconfig, ',') from pg_proc where oid = 'public.collab_guests_records_cap'::regproc`) === 'true|search_path=public, pg_temp'
    && !grantOf('events_records_cap()', 'authenticated') && !grantOf('collab_guests_records_cap()', 'authenticated'));

  // b. the list's save
  const d1 = save(B, ED, list(101));
  pass('the event day: 100 → 101 → passes (the walk-in at the door)', d1.ok && count(ED) === 101, E(d1));
  const d2 = save(B, ED, list(130));
  pass('… and on to 130', d2.ok && count(ED) === 130, E(d2));
  const used = J(sh(`select public.admin_event_records('${ED}')`, A)).used;
  pass('the rows added that day are records: used = 130', used === 130, used);
  const m1 = save(M, ED, list(131));
  pass('the second manager at the door too: 131 → passes', m1.ok, E(m1));
  const t1 = save(B, ET, list(101));
  pass('the day before (tomorrow\'s event): 100 → 101 → refused, event_quota:records', !t1.ok && /event_quota:records/.test(t1.err), E(t1));
  const o1 = save(B, EO, list(101));
  pass('two days after: 100 → 101 → refused', !o1.ok && /event_quota:records/.test(o1.err), E(o1));
  // The day after: the event is over its number; edits pass, adding does not.
  q(`update public.events set date = '${Tm2}' where id = '${ED}'`);
  const after = JSON.parse(q(`select payload -> 'guests' from public.events where id = '${ED}'`));
  const a1 = save(B, ED, after.map((g, i) => (i === 0 ? { ...g, name: 'שם מתוקן', rsvp: 'confirmed' } : g)));
  pass('the day after, 131 of 100: an edit passes', a1.ok, E(a1));
  const a2 = save(B, ED, [...after, { id: 'late', name: 'מאוחר' }]);
  pass('… adding one is refused again', !a2.ok && /event_quota:records/.test(a2.err), E(a2));
  q(`update public.events set date = '${T0}' where id = '${ED}'`);
  // An event first saved on its own day is held to its package.
  const ins = sh(`insert into public.events (id, user_id, name, type, date, payload) values ('${EN}', '${B}', 'חדש היום', 'חתונה', '${T0}', ${lit({ guests: list(101) })})`, B);
  pass('a NEW event inserted on its own day with 101 rows → refused (as the app holds it)', !ins.ok && /event_quota:records/.test(ins.err), E(ins));
  const ins2 = sh(`insert into public.events (id, user_id, name, type, date, payload) values ('${EN}', '${B}', 'חדש היום', 'חתונה', '${T0}', ${lit({ guests: list(100) })})`, B);
  const ins3 = save(B, EN, list(101));
  pass('… inserted with 100, its next save on the day takes 101', ins2.ok && ins3.ok, `${ins2.err ?? ''} ${ins3.err ?? ''}`);
  const s1 = save(C, ED, list(500));
  pass('a stranger still writes nothing on the event day (RLS)', s1.ok && count(ED) === 131, `${s1.state} ${s1.err} ${count(ED)}`);

  // c. the family table
  const row = (id, name) => `'${JSON.stringify({ id, name, phone: '0521234567', side: 'bride', guest_group: 'חברים', guests_count: 1 })}'::jsonb`;
  const R1 = 'eeeeeeee-0000-4000-8000-000000000001';
  const R2 = 'eeeeeeee-0000-4000-8000-000000000002';
  const c1 = sh(`select public.collab_upsert_by_token('collab-token-today-1', ${row(R1, 'בן דוד')})`, 'anon');
  pass('the family table on the event day, 131 of 100: a NEW row → passes', c1.ok, E(c1));
  const c2 = sh(`select public.collab_upsert_by_token('collab-token-tomorrow', ${row(R2, 'בת דודה')})`, 'anon');
  pass('… the day before, at 100 of 100: refused, "records full"', !c2.ok && /records full/.test(c2.err), E(c2));
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. A co-manager invitation is good for 14 days
// ═════════════════════════════════════════════════════════════════════════════
{
  const days = (id) => q(`select round(extract(epoch from expires_at - created_at) / 86400)::int from public.event_manager_invites where id = '${id}'`);
  pass('the open invitation sent 10 days ago is re-dated to 14 days — live again', days(I1) === '14' && q(`select (expires_at > now())::text from public.event_manager_invites where id = '${I1}'`) === 'true', days(I1));
  pass('the one sent 20 days ago: 14 days from its sending — expired', days(I2) === '14' && q(`select (expires_at <= now())::text from public.event_manager_invites where id = '${I2}'`) === 'true', days(I2));
  pass('an accepted invitation is left as it was', days(I3) === '7', days(I3));
  pass('the column default is 14 days', /14 days/.test(q(`select column_default from information_schema.columns where table_name = 'event_manager_invites' and column_name = 'expires_at'`)));

  // The owner's card sees the expired one as expired; the app's list leaves it out.
  const card = J(sh(`select public.event_managers_of('${EV20}')`, B));
  pass("the owner's card: the invitation is there, expired", card?.invite?.email === 'p20@x.test' && card.invite.expired === true, JSON.stringify(card?.invite));
  pass('the invitee\'s list (my_manager_invites) does not offer it', J(sh(`select public.my_manager_invites()`, P20)).length === 0);
  const own = J(sh(`select public.claim_my_manager_invites()`, B));
  pass('the owner does not listen for an expired invitation (shared), and does for a live one',
    !own.shared.includes(EV20) && own.shared.includes(EV10), JSON.stringify(own.shared));

  const c10 = J(sh(`select public.claim_my_manager_invites()`, P10));
  pass('the address claims a live invitation (10 days old)', c10.claimed.length === 1 && c10.claimed[0].event_id === EV10
    && q(`select count(*) from public.event_managers where event_id = '${EV10}' and user_id = '${P10}'`) === '1', JSON.stringify(c10));
  const c20 = J(sh(`select public.claim_my_manager_invites()`, P20));
  pass('… and not an expired one (20 days old): nothing claimed, not a manager', c20.claimed.length === 0
    && q(`select count(*) from public.event_managers where event_id = '${EV20}'`) === '0', JSON.stringify(c20));
  const acc = sh(`select public.accept_event_manager_invite(null, '${I2}')`, P20);
  pass('accepting it by id: invite_expired', !acc.ok && /invite_expired/.test(acc.err), E(acc));

  // Re-sent: a new invitation, 14 days from now; the old one cancelled.
  const re = J(sh(`select public.invite_event_manager('${EV20}', 'p20@x.test')`, B));
  pass('re-sending writes a new invitation good for 14 days from now',
    q(`select (abs(extract(epoch from expires_at - (now() + interval '14 days'))) < 60)::text from public.event_manager_invites where id = '${re.invite_id}'`) === 'true'
    && q(`select (revoked_at is not null)::text from public.event_manager_invites where id = '${I2}'`) === 'true');
  const card2 = J(sh(`select public.event_managers_of('${EV20}')`, B));
  pass("the owner's card: open again, not expired", card2?.invite?.expired === false, JSON.stringify(card2?.invite));
  const c20b = J(sh(`select public.claim_my_manager_invites()`, P20));
  pass('after the re-send the address claims it', c20b.claimed.length === 1 && c20b.claimed[0].event_id === EV20, JSON.stringify(c20b));
  // 13 days on, still good; past 14, not.
  const EV13 = 'e1000000-0000-4000-8000-000000000013';
  q(`insert into public.events (id, user_id, name, type, payload) values ('${EV13}', '${B}', 'שלושה עשר', 'חתונה', '{"guests":[]}')`);
  const r13 = J(sh(`select public.invite_event_manager('${EV13}', 'c@x.test')`, B));
  q(`update public.event_manager_invites set created_at = created_at - interval '13 days 23 hours', expires_at = expires_at - interval '13 days 23 hours' where id = '${r13.invite_id}'`);
  const c13 = J(sh(`select public.my_manager_invites()`, C));
  pass('13 days and 23 hours after the sending it is still offered', c13.length === 1, JSON.stringify(c13));
  q(`update public.event_manager_invites set created_at = created_at - interval '2 hours', expires_at = expires_at - interval '2 hours' where id = '${r13.invite_id}'`);
  const c14 = J(sh(`select public.claim_my_manager_invites()`, C));
  pass('… 14 days and 1 hour after: not claimed', c14.claimed.length === 0, JSON.stringify(c14));
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. A signup that did not finish is a lead after one day
// ═════════════════════════════════════════════════════════════════════════════
{
  const SET = `public.app_settings where id = '00000000-0000-0000-0000-000000000001'`;
  pass('before: the settings row held 3 (20261230100200); after: 1', STALLED_BEFORE === '3' && q(`select leads_stalled_days from ${SET}`) === '1',
    `${STALLED_BEFORE} → ${q(`select leads_stalled_days from ${SET}`)}`);
  pass('the column default is 1', q(`select column_default from information_schema.columns where table_name = 'app_settings' and column_name = 'leads_stalled_days'`) === '1');
  // A number the admin chose survives a second run of the migration.
  q(`update ${SET.replace(' where', ' set leads_stalled_days = 5 where')}`);
  // The later files again too: this one alone would bring back functions they redefine.
  const rerun = LATER.map(f => runScript(DB, mig(f))).find(r => !r.ok) ?? { ok: true };
  pass('an admin\'s own number (5) is left alone by a re-run', rerun.ok && q(`select leads_stalled_days from ${SET}`) === '5', rerun.err?.slice(0, 200));
  q(`update ${SET.replace(' where', ' set leads_stalled_days = 1 where')}`);

  const mk = (id, email, age) => {
    q(`insert into auth.users (id, email, created_at, email_confirmed_at) values ('${id}', '${email}', now() - interval '${age}', now())`);
    q(`update public.profiles set created_at = now() - interval '${age}' where id = '${id}'`);
  };
  const L25 = 'f0000000-0000-4000-8000-000000000025', L23 = 'f0000000-0000-4000-8000-000000000023', LB = 'f0000000-0000-4000-8000-0000000000bb';
  const L89 = 'f0000000-0000-4000-8000-000000000089', L91 = 'f0000000-0000-4000-8000-000000000091', LF = 'f0000000-0000-4000-8000-0000000000ff';
  mk(L25, 'h25@x.test', '25 hours'); mk(L23, 'h23@x.test', '23 hours'); mk(LB, 'buyer@x.test', '2 days');
  mk(L89, 'd89@x.test', '89 days'); mk(L91, 'd91@x.test', '91 days');
  const EB = 'f1000000-0000-4000-8000-0000000000bb';
  q(`insert into public.events (id, user_id, name, type, payload) values ('${EB}', '${LB}', 'קנו', 'חתונה', '{"guests":[]}')`);
  q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${LB}', '${EB}', 'pro', 'active')`);
  const leadOf = (id) => q(`select count(*) from public.leads where source = 'signup' and user_id = '${id}'`) === '1';
  q(`select public.leads_sync_stalled()`);
  pass('25 hours after signing up, nothing done → a lead', leadOf(L25));
  pass('23 hours → not yet', !leadOf(L23));
  pass('a buyer two days on → not a lead (unchanged rule)', !leadOf(LB));
  pass('89 days → a lead; 91 days → not (the 90-day window, unchanged)', leadOf(L89) && !leadOf(L91));
  pass('the lead says it was made at 1 day', q(`select context ->> 'days' from public.leads where user_id = '${L25}'`) === '1');
  // No settings row at all: the fallback is one day too.
  mk(LF, 'h36@x.test', '36 hours');
  q(`create table public._r3_settings as select * from public.app_settings`);
  q(`delete from public.app_settings`);
  q(`select public.leads_sync_stalled()`);
  const fb = leadOf(LF);
  q(`insert into public.app_settings select * from public._r3_settings`);
  q(`drop table public._r3_settings`);
  pass('with no settings row, the fallback is one day: 36 hours → a lead', fb);
}

// ═════════════════════════════════════════════════════════════════════════════
// 4. Who may ask the support assistant
// ═════════════════════════════════════════════════════════════════════════════
{
  const FREE = 'b4000000-0000-4000-8000-000000000001', PAID = 'b4000000-0000-4000-8000-000000000002';
  const COMP = 'b4000000-0000-4000-8000-000000000003', EXP = 'b4000000-0000-4000-8000-000000000004';
  q(`insert into auth.users (id, email, email_confirmed_at) values ('${FREE}', 'free@x.test', now()), ('${PAID}', 'paid@x.test', now()),
     ('${COMP}', 'comp@x.test', now()), ('${EXP}', 'exp@x.test', now())`);
  const EPD = 'e4000000-0000-4000-8000-000000000002', EEX = 'e4000000-0000-4000-8000-000000000004';
  q(`insert into public.events (id, user_id, name, type, payload) values ('${EPD}', '${PAID}', 'שולם', 'חתונה', '{"guests":[]}'),
     ('${EEX}', '${EXP}', 'פג', 'חתונה', '{"guests":[]}')`);
  q(`insert into public.subscriptions (user_id, event_id, plan, status, expires_at, is_manually_managed) values
     ('${PAID}', '${EPD}', 'pro', 'active', null, false),
     ('${EXP}', '${EEX}', 'pro', 'active', now() - interval '1 day', false),
     ('${COMP}', null, 'enterprise', 'active', null, true)`);

  // a. the shape and the grants
  pass('support_bot_grants: RLS on, no policy, nothing granted to authenticated or anon',
    q(`select relrowsecurity::text || ':' || (select count(*) from pg_policies where tablename = 'support_bot_grants') from pg_class where oid = 'public.support_bot_grants'::regclass`) === 'true:0'
    && q(`select (has_table_privilege('authenticated', 'public.support_bot_grants', 'select') or has_table_privilege('anon', 'public.support_bot_grants', 'select'))::text`) === 'false');
  pass('support_bot_access: internal — nobody', !grantOf('support_bot_access(uuid)', 'authenticated') && !grantOf('support_bot_access(uuid)', 'anon') && !toPublic('support_bot_access(uuid)'));
  pass('my_support_bot_access: authenticated, not anon, not PUBLIC', grantOf('my_support_bot_access()', 'authenticated') && !grantOf('my_support_bot_access()', 'anon') && !toPublic('my_support_bot_access()'));
  pass('admin_set_support_bot: authenticated (admin_assert inside), not anon, not PUBLIC; a definer with search_path',
    grantOf('admin_set_support_bot(uuid, boolean, text)', 'authenticated') && !grantOf('admin_set_support_bot(uuid, boolean, text)', 'anon') && !toPublic('admin_set_support_bot(uuid, boolean, text)')
    && q(`select prosecdef::text || '|' || array_to_string(proconfig, ',') from pg_proc where oid = 'public.admin_set_support_bot(uuid, boolean, text)'::regprocedure`) === 'true|search_path=public, pg_temp');
  const directGrant = sh(`insert into public.support_bot_grants (user_id) values ('${FREE}')`, FREE);
  pass('a customer cannot open it for themselves', !directGrant.ok && directGrant.state === '42501', E(directGrant));

  // b. who may ask
  const mine = (who) => J(sh(`select public.my_support_bot_access()`, who));
  const views = [FREE, PAID, COMP, EXP, A].map(mine);
  pass('my_support_bot_access: free → no; paid → paid; an account comp → paid; an expired package → no; the admin → admin',
    JSON.stringify(views) === JSON.stringify([{ why: null, allowed: false }, { why: 'paid', allowed: true }, { why: 'paid', allowed: true },
      { why: null, allowed: false }, { why: 'admin', allowed: true }]), JSON.stringify(views));
  const day = () => q(`select coalesce((select answered || '/' || refused from public.support_bot_daily where day = (now() at time zone 'Asia/Jerusalem')::date), '0/0')`);
  const before = day();
  const cf = J(sh(`select public.claim_support_turn()`, FREE));
  pass('THE GATE: a free account claiming a turn → { ok: false, reason: no_access }', cf?.ok === false && cf.reason === 'no_access', JSON.stringify(cf));
  pass('… and nothing is counted (the day, the account\'s turns)', day() === before && q(`select count(*) from public.support_bot_turns where user_id = '${FREE}'`) === '0', `${before} → ${day()}`);
  const ce = J(sh(`select public.claim_support_turn()`, EXP));
  pass('an expired package → no_access', ce?.reason === 'no_access', JSON.stringify(ce));
  const cp = J(sh(`select public.claim_support_turn()`, PAID));
  pass('a paid account → ok, counted', cp?.ok === true && q(`select count(*) from public.support_bot_turns where user_id = '${PAID}'`) === '1', JSON.stringify(cp));
  pass('anon still cannot claim', sh(`select public.claim_support_turn()`, 'anon').state === '42501');

  // b2. the second manager of a paid event (owner 31.12)
  const MGR = 'b4000000-0000-4000-8000-000000000005';
  q(`insert into auth.users (id, email, email_confirmed_at) values ('${MGR}', 'mgr@x.test', now())`);
  q(`insert into public.event_managers (event_id, user_id) values ('${EEX}', '${MGR}')`);
  pass('second manager of an event whose package ended → no', mine(MGR).allowed === false, JSON.stringify(mine(MGR)));
  q(`delete from public.event_managers where user_id = '${MGR}'; insert into public.event_managers (event_id, user_id) values ('${EPD}', '${MGR}')`);
  pass('second manager of a PAID event → manager, and the gate lets them in',
    mine(MGR).why === 'manager' && J(sh(`select public.claim_support_turn()`, MGR))?.ok === true, JSON.stringify(mine(MGR)));
  pass('… the panel says so', J(sh(`select public.admin_user_detail('${MGR}')`, A)).support_bot?.access === 'manager');
  q(`update public.events set deleted_at = now() where id = '${EPD}'`);
  pass('… the event in the bin → no', mine(MGR).allowed === false, JSON.stringify(mine(MGR)));
  q(`update public.events set deleted_at = null where id = '${EPD}'`);
  q(`delete from public.event_managers where user_id = '${MGR}'`);
  pass('… removed from the event → no', mine(MGR).allowed === false, JSON.stringify(mine(MGR)));

  // c. the admin's switch
  const asCust = sh(`select public.admin_set_support_bot('${FREE}', true, null)`, PAID);
  pass('a customer calling admin_set_support_bot → 42501 admin only', !asCust.ok && asCust.state === '42501' && /admin only/.test(asCust.err), E(asCust));
  const nAudit = () => q(`select count(*) from public.admin_audit_log where action = 'user.support_bot' and target_id = '${FREE}'`);
  const on = J(sh(`select public.admin_set_support_bot('${FREE}', true, 'לקוח חשוב')`, A));
  pass('the admin opens it for the free account: changed, access granted', on.changed === true && on.enabled === true && on.access === 'granted' && Number.isInteger(on.audit_id), JSON.stringify(on));
  pass('… one audit row: user.support_bot, before false → after true, with the note',
    q(`select before ->> 'enabled' || '/' || (after ->> 'enabled') || '/' || note || '/' || target_type from public.admin_audit_log where id = ${on.audit_id}`) === 'false/true/לקוח חשוב/user');
  pass('… the grant row names who and when', q(`select (granted_by = '${A}')::text || '/' || (granted_at is not null)::text || '/' || note from public.support_bot_grants where user_id = '${FREE}'`) === 'true/true/לקוח חשוב');
  pass('… the account may ask now', mine(FREE).why === 'granted' && J(sh(`select public.claim_support_turn()`, FREE))?.ok === true);
  const det = J(sh(`select public.admin_user_detail('${FREE}')`, A)).support_bot;
  pass('admin_user_detail answers support_bot { access, granted, granted_at }', det?.access === 'granted' && det.granted === true && !!det.granted_at
    && JSON.stringify(Object.keys(det).sort()) === '["access","granted","granted_at"]', JSON.stringify(det));
  const again = J(sh(`select public.admin_set_support_bot('${FREE}', true, null)`, A));
  pass('opening it again changes nothing and logs nothing', again.changed === false && again.audit_id === null && nAudit() === '1', JSON.stringify(again));
  // The ceilings hold for an opened account too.
  q(`update public.app_settings set support_bot_user_daily_cap = 1 where id = '00000000-0000-0000-0000-000000000001'`);
  const capped = J(sh(`select public.claim_support_turn()`, FREE));
  pass('the per-account ceiling still holds (1 here): the second turn → user_day', capped?.ok === false && capped.reason === 'user_day', JSON.stringify(capped));
  q(`update public.app_settings set support_bot_user_daily_cap = 30 where id = '00000000-0000-0000-0000-000000000001'`);
  const off = J(sh(`select public.admin_set_support_bot('${FREE}', false, null)`, A));
  pass('closed again: access null, the row gone, a second audit row', off.changed === true && off.access === null && nAudit() === '2'
    && q(`select count(*) from public.support_bot_grants where user_id = '${FREE}'`) === '0', JSON.stringify(off));
  pass('… and the gate refuses again', J(sh(`select public.claim_support_turn()`, FREE))?.reason === 'no_access');
  const paidDet = J(sh(`select public.admin_user_detail('${PAID}')`, A)).support_bot;
  pass('a paid account: access paid, not granted', paidDet?.access === 'paid' && paidDet.granted === false && paidDet.granted_at === null, JSON.stringify(paidDet));
  const nul = sh(`select public.admin_set_support_bot('${FREE}', null, null)`, A);
  pass('p_enabled null → 22023', !nul.ok && nul.state === '22023', E(nul));
  const nf = sh(`select public.admin_set_support_bot('${'f'.repeat(8)}-0000-4000-8000-000000000000', true, null)`, A);
  pass('an unknown account → P0002', !nf.ok && nf.state === 'P0002', E(nf));
  // Deleted with the account.
  J(sh(`select public.admin_set_support_bot('${EXP}', true, null)`, A));
  q(`delete from auth.users where id = '${EXP}'`);
  pass('an opened account deleted takes its row with it', q(`select count(*) from public.support_bot_grants where user_id = '${EXP}'`) === '0');
}

// ═════════════════════════════════════════════════════════════════════════════
const failed = checks.filter(c => !c).length;
console.log(`\n${failed ? `${failed} FAILED` : 'ALL PASSED'} of ${checks.length}`);
process.exit(failed ? 1 : 0);
