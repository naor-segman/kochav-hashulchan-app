/* The admin panel's server layer — 20261213000100_admin_panel (WORKPLAN 176,
 * spec §5 and §10.2) — on a real PostgreSQL 16, every migration replayed in
 * order and the new one applied TWICE, as it might be.
 *
 *   bash qa/migrationFlight/pgstart.sh
 *   node qa/adminRpcSql.mjs                 # every section
 *   node qa/adminRpcSql.mjs --only=gate     # gate | behave | lists | parity | scale
 *   node qa/adminRpcSql.mjs --prove-fail    # four mutations, each must go red
 *   bash qa/migrationFlight/pgstart.sh stop
 *
 * Acts through `set local role authenticated; set local request.jwt.claims`,
 * the way PostgREST does. Production is PostgreSQL 17.6; this is 16 — the
 * version line of both is printed.
 *
 * --prove-fail edits the migration ON DISK (bytes held in memory first, and
 * written back in a finally) — removing an admin_assert, an anon revoke, the
 * safe_iso_date grant and an index — and runs the matching section against
 * each. All four must fail.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, par, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';
import { planForEvent, bestPlanOnAccount } from '../src/utils/entitlement.js';
import { countGranting, planGrantedBy } from '../src/admin/lib/purchaseCounts.js';
import { FIXTURES, makeAdminState } from './fixtures/adminRpc.js';

const NEW = '20261213000100_admin_panel.sql';
const DB = 'adminrpc';
const SELF = fileURLToPath(import.meta.url);
const arg = (k) => process.argv.find(a => a.startsWith(`--${k}`));
const ONLY = (arg('only')?.split('=')[1] || 'gate,behave,lists,parity,scale').split(',');

// ── prove-fail driver ────────────────────────────────────────────────────────
if (arg('prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: 'admin_list_events without its admin_assert', only: 'gate',
      from: /(create or replace function public\.admin_list_events[\s\S]*?)perform public\.admin_assert\('read'\);/, to: '$1' },
    { name: 'admin_caps without its anon revoke', only: 'gate',
      from: 'revoke all on function public.admin_caps(jsonb) from public, anon;', to: '' },
    { name: 'safe_iso_date not granted back to authenticated', only: 'gate',
      from: 'grant execute on function public.safe_iso_date(text) to authenticated, service_role;', to: '' },
    { name: 'the profiles (created_at, id) index dropped', only: 'scale',
      from: /create index if not exists profiles_created_id[^\n]*\n/, to: '' },
  ];
  let allRed = true;
  try {
    for (const m of mutants) {
      const mutated = typeof m.from === 'string' ? text.split(m.from).join(m.to) : text.replace(m.from, m.to);
      if (mutated === text) { console.log(`✗ mutation "${m.name}" did not apply`); allRed = false; continue; }
      writeFileSync(file, mutated);
      const r = spawnSync('node', [SELF, `--only=${m.only}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
      writeFileSync(file, orig);
      const red = r.status !== 0;
      allRed &&= red;
      const why = (r.stdout.split('\n').filter(l => l.startsWith('✗')).slice(0, 3).join(' | ')) || r.stderr.slice(0, 200);
      console.log(`${red ? '✓' : '✗'} mutant "${m.name}" → ${red ? 'RED' : 'still green'}  — ${why}`);
    }
  } finally {
    writeFileSync(file, orig);
  }
  const back = readFileSync(file).equals(orig);
  console.log(`migration restored byte for byte: ${back}`);
  process.exit(allRed && back ? 0 : 1);
}

// ── plumbing ─────────────────────────────────────────────────────────────────
const checks = [];
const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const q = (sql) => psql(DB, sql);
// One transaction as `who` (null = postgres, 'anon', or a user id) with an
// optional aal claim. Returns {ok, out, err, notices}.
function sh(sql, who, { aal = null, pre = '' } = {}) {
  let role = '';
  if (who === 'anon') role = `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`;
  else if (who) role = `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated', ...(aal ? { aal } : {}) })}';`;
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `${pre} begin; ${role} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  const err = (r.stderr.match(/ERROR:\s*([^\n]*)/) || [])[1];
  return r.status === 0 ? { ok: true, out: r.stdout.trim(), notices: r.stderr } : { ok: false, err: err || r.stderr, notices: r.stderr };
}
// Big statements go through stdin (a -c argument is capped at 128 kB).
const qi = (sql) => { const r = sh(sql, null); if (!r.ok) throw new Error(r.err.slice(0, 300)); return r.out; };
const J = (r) => { if (!r.ok) throw new Error(r.err); return JSON.parse(r.out); };
const call = (who, fn, args = '', opts) => sh(`select public.${fn}(${args})`, who, opts);
const callJ = (who, fn, args = '', opts) => J(call(who, fn, args, opts));
const lit = (v) => v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';   // admin
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';   // plain customer
const C = 'cccccccc-0000-4000-8000-00000000000c';   // becomes the second admin
const EA = '11111111-1111-4111-8111-111111111111';  // B's event
const EB = '22222222-2222-4222-8222-222222222222';  // C's event
const SET = `where id = '00000000-0000-0000-0000-000000000001'`;

// The spec's list (§5.2, §5.3). The gate enumerates pg_proc and compares.
const PUBLIC_FNS = ['admin_whoami', 'admin_overview', 'admin_list_users', 'admin_user_detail', 'admin_list_events',
  'admin_event_detail', 'admin_event_guests', 'admin_list_purchases', 'admin_caps', 'admin_list_overrides',
  'admin_error_groups', 'admin_list_feedback', 'admin_ai_usage', 'admin_list_audit', 'admin_list_admins',
  'admin_search', 'admin_set_ai_bonus', 'admin_set_caps', 'admin_set_note', 'admin_set_event_flag',
  'admin_grant_package', 'admin_revoke_package', 'admin_mark_errors', 'admin_mark_feedback', 'admin_set_role',
  'admin_record_action', 'admin_undo',
  // 20261214200100_admin_ops_2 (spec night2 §3.1), applied on top by this harness.
  'admin_site_notice', 'admin_set_site_notice', 'admin_user_action_begin', 'admin_health',
  'admin_list_templates', 'admin_save_template', 'admin_delete_template',
  // 20261222100100_event_history (195.7a): the versions and the bin.
  'admin_event_versions', 'admin_restore_event_version', 'admin_deleted_events', 'admin_restore_deleted_event',
  // 20261222100400_package_records (195.8): the records allowance per event.
  'admin_event_records', 'admin_set_event_records',
  // 20261222100200_support_tools (WORKPLAN 195.7b).
  'admin_list_reports', 'admin_set_report_status', 'admin_rotate_event_link', 'admin_transfer_event',
  'admin_event_sync_status', 'admin_event_guests_export',
  // 20261222100300_event_comanager (195.7c): the event's second manager.
  'admin_event_managers', 'admin_remove_event_manager',
  // 20261230100100_paid_event_lock (13b–13c): the admin deletes a paid event.
  'admin_delete_event',
  // 20261230100200_leads (195, decision 17).
  'admin_list_leads', 'admin_set_lead_status',
  // 20261230100600_round3: the support assistant, opened for an account.
  'admin_set_support_bot'].sort();

// ── build the database ───────────────────────────────────────────────────────
newDb(DB);
const base = applyAll(DB, allMigs().filter(f => f < NEW), { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok)); process.exit(1); }
q(`insert into auth.users (id, email, last_sign_in_at, email_confirmed_at) values
   ('${A}', 'admin@x.test', now() - interval '1 hour', now()),
   ('${B}', 'host@x.test', now() - interval '2 days', now()),
   ('${C}', 'second@x.test', null, null)`);
q(`update public.profiles set role = 'admin' where id = '${A}'`);
q(`insert into public.events (id, user_id, name, type, date, venue, payload) values
   ('${EA}', '${B}', 'החתונה של דנה', 'חתונה', to_char((now() at time zone 'Asia/Jerusalem')::date + 10, 'YYYY-MM-DD'), 'אולם הגן',
    '{"localId":"loc-1","albumToken":"alb-1","eventSite":{"enabled":true},
      "tables":[{"id":"t1","name":"שולחן 1","capacity":10,"shape":"rect"},{"id":"t2","name":"שולחן 2","capacity":"8","shape":"<svg>"},"junk"],
      "coupleType":"bride-bride","brideName":"דנה","groomName":"מיה","sideLabels":{"bride":"משפחת דנה"},
      "guests":[{"id":"g1","name":"ישראל ישראלי","count":3,"phone":"0501234567","side":"כלה","group":"משפחה"},
                {"id":"g2","name":"רותי כהן","count":"abc","phone":"0529876543"},
                {"id":"g3","name":"אבי לוי","count":2}],
      "seating":{"g1":"t1","g2":"t1","g3":"t2"}}'),
   ('${EB}', '${C}', 'בר מצווה', 'בר מצווה', null, null, '{}')`);
q(`update public.events set rsvp_token = 'rsvp-tok', invite_token = 'inv-tok', hostess_token = 'host-tok' where id = '${EA}'`);

// F1 / F2 exist BEFORE the migration: an admin can update another host's event.
const f1Before = sh(`update public.events set venue = venue where id = '${EA}' returning 1`, A);
pass('before: F1 lets an admin update a customer\'s event (the hole being closed)', f1Before.ok && f1Before.out === '1', f1Before.out ?? f1Before.err);

const LATER = allMigs().filter(f => f >= NEW);
for (let i = 0; i < 2; i++) {
  for (const f of LATER) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n').filter(l => /ERROR/.test(l)).join(' '));
  }
}
console.log(q('select version()').split(' ').slice(0, 2).join(' '), '(local)  ·  production: PostgreSQL 17.6');

// ═════════════════════════════════════════════════════════════════════════════
if (ONLY.includes('gate')) {
  console.log('\n— 1. the gate, enumerated over every public.admin_% function');
  const fns = q(`select json_agg(json_build_object('name', p.proname, 'oid', p.oid::int, 'types', oidvectortypes(p.proargtypes),
       'secdef', p.prosecdef, 'config', p.proconfig, 'src', p.prosrc,
       'anon', has_function_privilege('anon', p.oid, 'execute'),
       'auth', has_function_privilege('authenticated', p.oid, 'execute'),
       'pub', exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0)))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'admin\\_%'`);
  const list = JSON.parse(fns);
  const granted = list.filter(f => f.auth).map(f => f.name).sort();
  pass(`the functions granted to authenticated are exactly the spec's ${PUBLIC_FNS.length}`, JSON.stringify(granted) === JSON.stringify(PUBLIC_FNS),
    granted.filter(n => !PUBLIC_FNS.includes(n)).concat(PUBLIC_FNS.filter(n => !granted.includes(n)).map(n => 'missing ' + n)).join(', '));
  pass('every admin_% function is SECURITY DEFINER', list.every(f => f.secdef), list.filter(f => !f.secdef).map(f => f.name).join(', '));
  pass('every admin_% function has a fixed search_path', list.every(f => (f.config || []).some(c => /^search_path=/.test(c))),
    list.filter(f => !(f.config || []).some(c => /^search_path=/.test(c))).map(f => f.name).join(', '));
  pass('anon can execute none of them', list.every(f => !f.anon), list.filter(f => f.anon).map(f => f.name).join(', '));
  pass('PUBLIC holds EXECUTE on none of them', list.every(f => !f.pub), list.filter(f => f.pub).map(f => f.name).join(', '));
  pass('every one granted to authenticated calls admin_assert( in its body',
    list.filter(f => f.auth).every(f => f.src.includes('admin_assert(')), list.filter(f => f.auth && !f.src.includes('admin_assert(')).map(f => f.name).join(', '));
  const internal = list.filter(f => !f.auth).map(f => f.name).sort();
  pass('the internal helpers (admin_assert, admin_log, …) are not executable by authenticated',
    ['admin_assert', 'admin_log', 'admin_like', 'admin_uuid', 'admin_error_fp', 'admin_near_cap_users',
     'admin_user_action_finish', 'admin_storage_paths_for_user', 'admin_orphan_storage_paths'].every(n => internal.includes(n)), internal.join(', '));

  const refused = [];
  for (const f of list.filter(f => f.auth)) {
    const args = f.types ? f.types.split(', ').map(t => `null::${t}`).join(', ') : '';
    const r = call(B, f.name, args);
    if (r.ok || !/admin only/.test(r.err)) refused.push(`${f.name}: ${r.ok ? 'ALLOWED' : r.err}`);
    const noSub = sh(`select public.${f.name}(${args})`, null, { pre: '' });
    void noSub;
  }
  pass('a plain customer gets 42501 "admin only" from every one of them', refused.length === 0, refused.join(' | '));
  const sqlstate = sh(`do $$ begin perform public.admin_overview(); exception when insufficient_privilege then raise notice 'state=42501'; end $$`, B);
  pass('— and the SQLSTATE is 42501 (what the panel maps to "forbidden")', sqlstate.ok && /state=42501/.test(sqlstate.notices), sqlstate.err);
  const anonCall = call('anon', 'admin_overview');
  pass('anon cannot even reach admin_overview', !anonCall.ok && /permission denied/.test(anonCall.err), anonCall.err);
  const noUser = sh(`set local role authenticated; set local request.jwt.claims = '{"role":"authenticated"}'; select public.admin_overview()`, null);
  pass('a session with no user id is refused', !noUser.ok && /admin only/.test(noUser.err), noUser.err);

  console.log('\n— 2. the other customer-facing grants');
  const grants = q(`select json_object_agg(p.proname, json_build_object('anon', has_function_privilege('anon', p.oid, 'execute'), 'auth', has_function_privilege('authenticated', p.oid, 'execute')))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('event_features', 'event_entitlement_plan', 'account_best_plan')`);
  const g = JSON.parse(grants);
  pass('event_features: authenticated yes, anon no', g.event_features?.auth === true && g.event_features?.anon === false, JSON.stringify(g.event_features));
  pass('event_entitlement_plan / account_best_plan: internal', !g.event_entitlement_plan.auth && !g.event_entitlement_plan.anon && !g.account_best_plan.auth && !g.account_best_plan.anon);

  console.log('\n— 3. the four new tables: no policies, no grants, admin included');
  for (const t of ['admin_audit_log', 'admin_notes', 'flag_catalog', 'event_flags']) {
    const pol = +q(`select count(*) from pg_policies where schemaname = 'public' and tablename = '${t}'`);
    const rls = q(`select relrowsecurity from pg_class where oid = 'public.${t}'::regclass`);
    const sel = sh(`select count(*) from public.${t}`, A);
    const del = sh(`delete from public.${t}`, A);
    const ins = sh(`insert into public.${t} default values`, A);
    const anonSel = sh(`select count(*) from public.${t}`, 'anon');
    pass(`${t}: RLS on, 0 policies, admin select/insert/delete and anon select all denied`,
      rls === 't' && pol === 0 && [sel, del, ins, anonSel].every(r => !r.ok && /permission denied/.test(r.err)),
      `rls=${rls} policies=${pol} ${[sel, del, ins, anonSel].map(r => r.ok ? 'OK!' : r.err.slice(0, 40)).join(' / ')}`);
  }

  console.log('\n— 4. F1 / F2 dropped');
  const pols = q(`select coalesce(string_agg(policyname, ', '), '') from pg_policies where policyname in ('events: admins update all', 'profiles: admins update all')`);
  pass('neither policy exists any more', pols === '', pols);
  const f1 = sh(`update public.events set venue = 'x' where id = '${EA}' returning 1`, A);
  pass('an admin cannot update a customer\'s events row directly', f1.ok && f1.out === '', f1.out ?? f1.err);
  const f2 = sh(`update public.profiles set role = 'admin' where id = '${B}' returning 1`, A);
  pass('nor promote someone with a direct profiles update', f2.ok && f2.out === '', f2.out ?? f2.err);
  const own = sh(`update public.events set venue = venue where id = '${EA}' returning 1`, B);
  pass('the host still updates his own event', own.ok && own.out === '1', own.err ?? own.out);
  // The new indexes are evaluated AS THE WRITER. A host's insert and a date
  // change (non-HOT: date is indexed) must still go through — the expression
  // index on safe_iso_date once made every one of them fail.
  const hostInsert = sh(`insert into public.events (user_id, name, date, venue, payload) values ('${B}', 'אירוע חדש', '2027-01-02', 'אולם', '{}') returning 1`, B);
  pass('a host can still create an event (every new index evaluated as him)', hostInsert.ok && hostInsert.out === '1', hostInsert.err ?? hostInsert.out);
  const hostDate = sh(`update public.events set date = '2027-02-03', name = 'שם חדש', venue = 'אולם אחר' where id = '${EA}' returning 1`, B);
  pass('and change its date, name and hall', hostDate.ok && hostDate.out === '1', hostDate.err ?? hostDate.out);
  sh(`update public.events set date = to_char((now() at time zone 'Asia/Jerusalem')::date + 10, 'YYYY-MM-DD'), name = 'החתונה של דנה', venue = 'אולם הגן' where id = '${EA}'`, null);
  sh(`delete from public.events where name = 'אירוע חדש'`, null);
  const ownProfile = sh(`update public.profiles set full_name = 'דנה' where id = '${B}' returning 1`, B);
  pass('and his own profile', ownProfile.ok && ownProfile.out === '1', ownProfile.err ?? ownProfile.out);
}

// ═════════════════════════════════════════════════════════════════════════════
if (ONLY.includes('behave')) {
  console.log('\n— 5. an admin succeeds');
  const reads = [
    ['admin_whoami', ''], ['admin_overview', ''], ['admin_list_users', ''], ['admin_user_detail', lit(B)],
    ['admin_list_events', ''], ['admin_event_detail', lit(EA)], ['admin_list_purchases', ''], ['admin_caps', ''],
    ['admin_list_overrides', ''], ['admin_error_groups', ''], ['admin_list_feedback', ''], ['admin_ai_usage', ''],
    ['admin_list_audit', ''], ['admin_list_admins', ''], ['admin_search', "'דנה'"]];
  const failed = reads.map(([f, a]) => [f, call(A, f, a)]).filter(([, r]) => !r.ok);
  pass(`all ${reads.length} read functions answer an admin`, failed.length === 0, failed.map(([f, r]) => `${f}: ${r.err}`).join(' | '));
  const who = callJ(A, 'admin_whoami');
  pass('admin_whoami says who and how', who.role === 'admin' && who.email === 'admin@x.test' && who.aal === 'aal1' && who.mfa_enrolled === false, JSON.stringify(who));

  console.log('\n— 6. MFA');
  q(`insert into auth.mfa_factors (user_id, status) values ('${A}', 'unverified')`);
  pass('an UNVERIFIED factor changes nothing (aal1 still passes)', call(A, 'admin_whoami').ok);
  q(`update auth.mfa_factors set status = 'verified' where user_id = '${A}'`);
  const aal1 = call(A, 'admin_whoami');
  pass('a verified factor + an aal1 session → "mfa required"', !aal1.ok && /mfa required/.test(aal1.err), aal1.err);
  const aal1w = call(A, 'admin_set_note', `'user', '${B}', 'x'`);
  pass('— on writes too', !aal1w.ok && /mfa required/.test(aal1w.err), aal1w.err);
  const aal2 = call(A, 'admin_whoami', '', { aal: 'aal2' });
  pass('the same account at aal2 passes, and whoami reports the factor', aal2.ok && JSON.parse(aal2.out).mfa_enrolled === true, aal2.err);
  q(`delete from auth.mfa_factors`);

  console.log('\n— 7. the overview and the event screen hold no guest data');
  const det = callJ(A, 'admin_event_detail', lit(EA));
  const detText = JSON.stringify(det);
  pass('admin_event_detail carries no guest name or phone', !/ישראל ישראלי|רותי|0501234567|0529876543/.test(detText));
  pass('— and no payload', !('payload' in det) && !/"guests"/.test(detText));
  const t1 = det.tables.find(t => t.id === 't1'), t2 = det.tables.find(t => t.id === 't2');
  pass('tables and seated counts computed in SQL (3 + 1 on t1, 2 on t2; a junk table skipped)',
    det.tables.length === 2 && t1.seated === 4 && t1.capacity === 10 && t2.seated === 2 && t2.capacity === 8, JSON.stringify(det.tables));
  pass('each table carries its shape for the glyph; an unknown shape is dropped, not passed through',
    t1.shape === 'rect' && t2.shape === null, `${t1.shape} ${t2.shape}`);
  pass('the event screen still carries no couple names (they come with the logged guest reveal)', !/מיה|משפחת דנה/.test(detText));
  pass('the guest links: which exist, and the guest-facing tokens only',
    det.tokens.rsvp && det.tokens.invite && det.tokens.hostess && !det.tokens.gift && det.tokens.album
    && det.guest_tokens.invite === 'inv-tok' && !detText.includes('host-tok'), JSON.stringify(det.tokens));
  pass('site enabled and days-to-go read in Jerusalem', det.site_enabled === true && det.days === 10, `${det.site_enabled} ${det.days}`);

  const before = +q(`select count(*) from public.admin_audit_log`);
  const guests = callJ(A, 'admin_event_guests', `'${EA}', 'בקשת הלקוח'`);
  pass('admin_event_guests returns the guests with their tables', guests.guests.length === 3
    && guests.guests[0].name === 'ישראל ישראלי' && guests.guests[0].table === 'שולחן 1' && guests.guests[1].count === 1, JSON.stringify(guests.guests[1]));
  pass('— with what getSideLabels() needs to name the sides in the event\'s own words',
    guests.labels?.type === 'חתונה' && guests.labels.coupleType === 'bride-bride' && guests.labels.groomName === 'מיה'
    && guests.labels.sideLabels?.bride === 'משפחת דנה' && guests.labels.parentsType === null, JSON.stringify(guests.labels));
  const gv = J(sh(`select row_to_json(a) from public.admin_audit_log a order by id desc limit 1`));
  pass('— and leaves exactly one guests.view audit row with the reason',
    +q(`select count(*) from public.admin_audit_log`) === before + 1 && gv.action === 'guests.view' && gv.target_id === EA && gv.note === 'בקשת הלקוח' && gv.actor === A);

  console.log('\n— 8. writes: one audit row each, undo, and its refusals');
  const lastAudit = () => J(sh(`select row_to_json(a) from public.admin_audit_log a order by id desc limit 1`));
  const auditCount = () => +q(`select count(*) from public.admin_audit_log`);
  const claim = (who, ev) => { const r = sh(`select public.claim_ai_event_call('detect-floor-plan', '${ev}', 100)`, who); return r.ok ? +r.out : r.err; };

  // AI bonus
  let n0 = auditCount();
  const bonus = callJ(A, 'admin_set_ai_bonus', `'${EA}', 10, 'פנה בוואטסאפ'`);
  let a = lastAudit();
  pass('ai bonus 10: one audit row, before 0 → after 10', auditCount() === n0 + 1 && a.action === 'ai_bonus.set'
    && a.before.extra === 0 && a.after.extra === 10 && bonus.audit_id === a.id && bonus.cap === 40, JSON.stringify({ b: a.before, a: a.after, r: bonus }));
  pass('— the host\'s claim now counts down from 39 (the live claim reads the bonus)', claim(B, EA) === 39);
  const outB = call(A, 'admin_set_ai_bonus', `'${EA}', 1001, null`);
  pass('a bonus above 1000 is refused with a Hebrew message', !outB.ok && /בין 0 ל־1000/.test(outB.err), outB.err);
  const undo1 = callJ(A, 'admin_undo', bonus.audit_id);
  pass('undo restores: the bonus row is gone', undo1.conflict === false && +q(`select count(*) from public.ai_event_bonus`) === 0 && lastAudit().action === 'undo');
  const undoTwice = callJ(A, 'admin_undo', bonus.audit_id);
  pass('undo twice → conflict (already undone)', undoTwice.conflict === true && undoTwice.reason === 'already_undone', JSON.stringify(undoTwice));
  const b10 = callJ(A, 'admin_set_ai_bonus', `'${EA}', 10, null`);
  callJ(A, 'admin_set_ai_bonus', `'${EA}', 20, null`);
  const moved = callJ(A, 'admin_undo', b10.audit_id);
  pass('undo after the value moved on → conflict, nothing changes', moved.conflict === true && moved.reason === 'changed'
    && +q(`select extra from public.ai_event_bonus where event_id = '${EA}'`) === 20, JSON.stringify(moved));
  const b30 = callJ(A, 'admin_set_ai_bonus', `'${EA}', 30, null`);
  q(`update public.admin_audit_log set at = now() - interval '16 minutes' where id = ${b30.audit_id}`);
  const expired = callJ(A, 'admin_undo', b30.audit_id);
  pass('undo after 15 minutes → conflict (expired)', expired.conflict === true && expired.reason === 'expired', JSON.stringify(expired));
  n0 = auditCount();
  callJ(A, 'admin_set_ai_bonus', `'${EA}', 30, null`);
  pass('setting the same value again writes no audit row', auditCount() === n0);
  callJ(A, 'admin_set_ai_bonus', `'${EA}', 0, null`);

  // caps
  const caps = callJ(A, 'admin_caps');
  const stale = callJ(A, 'admin_set_caps', `'{"ai_per_event_cap": 40}', '2000-01-01'`);
  pass('a stale expected_updated_at → {conflict: true}, nothing written', stale.conflict === true
    && +q(`select ai_per_event_cap from public.app_settings ${SET}`) === 30, JSON.stringify(stale));
  n0 = auditCount();
  const capOk = callJ(A, 'admin_set_caps', `'{"ai_per_event_cap": 40, "system_notes": "לבדוק בחודש הבא"}', ${lit(caps.updated_at)}`);
  a = lastAudit();
  pass('a fresh write: one caps.update row with only the changed keys', capOk.conflict === false && auditCount() === n0 + 1
    && a.before.ai_per_event_cap === 30 && a.after.ai_per_event_cap === 40 && a.after.system_notes === 'לבדוק בחודש הבא'
    && !('ai_daily_global_cap' in a.after), JSON.stringify(a.after));
  const stale2 = callJ(A, 'admin_set_caps', `'{"ai_per_event_cap": 50}', ${lit(caps.updated_at)}`);
  pass('the other tab, still holding the old updated_at, now gets the conflict', stale2.conflict === true);
  for (const [k, v, re] of [['ai_daily_global_cap', 0, /בין 1 ל־5000/], ['ai_per_event_cap', 1001, /בין 1 ל־1000/],
    ['max_events_per_user', 10001, /בין 1 ל־10000/], ['max_event_payload_bytes', 999999, /32 MB/],
    ['max_user_payload_bytes', 2000000001, /2000 MB/], ['ai_per_event_cap', 2.5, /בין 1 ל־1000/], ['ai_per_event_cap', '"40"', /בין 1 ל־1000/]]) {
    const r = call(A, 'admin_set_caps', `'{"${k}": ${v}}', ${lit(capOk.updated_at)}`);
    pass(`caps out of bounds refused: ${k} = ${v}`, !r.ok && re.test(r.err), r.err);
  }
  const unknown = call(A, 'admin_set_caps', `'{"product_name": "x"}', ${lit(capOk.updated_at)}`);
  pass('a key outside the whitelist is refused', !unknown.ok && /לא מוכרת/.test(unknown.err), unknown.err);
  const probe = callJ(A, 'admin_caps', `'{"ai_per_event_cap": 1, "max_events_per_user": 1}'`);
  pass('admin_caps(p_probe) counts what a lower value would put over the line', probe.impact.ai_per_event_cap === 1 && probe.impact.max_events_per_user === 2, JSON.stringify(probe.impact));
  const capUndo = callJ(A, 'admin_undo', capOk.audit_id);
  pass('undo puts the caps and the notes back', capUndo.conflict === false && +q(`select ai_per_event_cap from public.app_settings ${SET}`) === 30
    && q(`select coalesce(system_notes, '∅') from public.app_settings ${SET}`) === '∅');

  // notes
  const note = callJ(A, 'admin_set_note', `'event', '${EA}', 'הלקוח ביקש שנחזור אליו'`);
  a = lastAudit();
  pass('a note: one note.set row, before null → after text', a.action === 'note.set' && a.before.body === null && a.after.body === 'הלקוח ביקש שנחזור אליו');
  pass('— it shows on the event screen', callJ(A, 'admin_event_detail', lit(EA)).note === 'הלקוח ביקש שנחזור אליו');
  callJ(A, 'admin_undo', note.audit_id);
  pass('undo removes it', +q(`select count(*) from public.admin_notes`) === 0);
  callJ(A, 'admin_set_note', `'user', '${B}', 'x'`);
  callJ(A, 'admin_set_note', `'user', '${B}', '   '`);
  pass('an empty body deletes the note', +q(`select count(*) from public.admin_notes`) === 0);
  const badNote = call(A, 'admin_set_note', `'event', '${EA}', repeat('א', 2001)`);
  pass('a note over 2000 characters is refused', !badNote.ok && /2000/.test(badNote.err), badNote.err);

  // switches + event_features
  q(`insert into public.flag_catalog (key, kind, default_value, label_he, min_int, max_int) values
     ('test_switch', 'bool', 'false', 'מתג בדיקה', null, null), ('test_int', 'int', '5', 'מספר בדיקה', 0, 10)`);
  pass('event_features: the owner reads the defaults', JSON.stringify(J(call(B, 'event_features', lit(EA)))) === '{"test_int":5,"test_switch":false}', call(B, 'event_features', lit(EA)).out);
  const other = call(C, 'event_features', lit(EA));
  pass('— another customer\'s event → null', other.ok && other.out === '', other.out);
  const anonF = call('anon', 'event_features', lit(EA));
  pass('— anon is denied', !anonF.ok && /permission denied/.test(anonF.err), anonF.err);
  const fl = callJ(A, 'admin_set_event_flag', `'${EA}', 'test_switch', 'true', 'ניסוי'`);
  a = lastAudit();
  pass('an override: one event_flag.set row, before null → after true', a.action === 'event_flag.set' && a.before.value === null && a.after.value === true && fl.effective === true);
  pass('— the owner now reads the override', J(call(B, 'event_features', lit(EA))).test_switch === true);
  const flagBad = call(A, 'admin_set_event_flag', `'${EA}', 'test_switch', '5', null`);
  const intBad = call(A, 'admin_set_event_flag', `'${EA}', 'test_int', '11', null`);
  const keyBad = call(A, 'admin_set_event_flag', `'${EA}', 'nope', 'true', null`);
  pass('a wrong kind, an out-of-range int and an unknown key are refused', !flagBad.ok && !intBad.ok && /מחוץ לטווח/.test(intBad.err) && !keyBad.ok, [flagBad.err, intBad.err, keyBad.err].join(' | '));
  pass('the override shows in the overrides list', callJ(A, 'admin_list_overrides').rows.some(r => r.key === 'test_switch' && r.event_id === EA));
  callJ(A, 'admin_undo', fl.audit_id);
  pass('undo returns the event to the default', J(call(B, 'event_features', lit(EA))).test_switch === false && +q(`select count(*) from public.event_flags`) === 0);
  q(`delete from public.flag_catalog`);

  // packages
  pass('before: the event is on the free plan', q(`select public.event_entitlement_plan('${EA}')`) === 'free');
  n0 = auditCount();
  const grant = callJ(A, 'admin_grant_package', `'${B}', '${EA}', 'pro', null, 'פיצוי'`);
  a = lastAudit();
  pass('grant pro to an event: a manual active row and one package.grant audit row',
    q(`select plan || ':' || status || ':' || is_manually_managed from public.subscriptions where id = '${grant.id}'`) === 'pro:active:true'
    && auditCount() === n0 + 1 && a.action === 'package.grant' && a.target_type === 'event' && a.target_id === EA);
  pass('— and the event is now pro (the SQL entitlement agrees)', q(`select public.event_entitlement_plan('${EA}')`) === 'pro'
    && callJ(A, 'admin_event_detail', lit(EA)).plan.source === 'manual');
  const cross = call(A, 'admin_grant_package', `'${B}', '${EB}', 'pro', null, null`);
  pass('grant to ANOTHER customer\'s event is refused', !cross.ok && /לא שייך/.test(cross.err), cross.err);
  const freeGrant = call(A, 'admin_grant_package', `'${B}', null, 'free', null, null`);
  pass('only pro / enterprise can be granted', !freeGrant.ok && /רק את החבילות/.test(freeGrant.err), freeGrant.err);
  const pastGrant = call(A, 'admin_grant_package', `'${B}', null, 'pro', now() - interval '1 day', null`);
  pass('an end date in the past is refused', !pastGrant.ok, pastGrant.err);
  const rev = callJ(A, 'admin_revoke_package', `'${grant.id}', 'בטעות'`);
  pass('revoke a manual row: status "cancelled", expires now, one audit row',
    q(`select status || ':' || (expires_at <= now()) from public.subscriptions where id = '${grant.id}'`) === 'cancelled:true'
    && lastAudit().action === 'package.revoke' && rev.audit_id === lastAudit().id && q(`select public.event_entitlement_plan('${EA}')`) === 'free');
  const revTwice = call(A, 'admin_revoke_package', `'${grant.id}', null`);
  pass('revoking it again is refused', !revTwice.ok, revTwice.err);
  const paid = q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${B}', '${EA}', 'pro', 'active') returning id`);
  const revPaid = call(A, 'admin_revoke_package', `'${paid}', null`);
  pass('revoking a PAID row is refused (refunds go through the provider)', !revPaid.ok && /refunded through the provider/.test(revPaid.err), revPaid.err);
  const undoGrant = call(A, 'admin_undo', grant.audit_id);
  pass('a grant cannot be "undone" (revoke is its reverse)', !undoGrant.ok && /אי אפשר לבטל/.test(undoGrant.err), undoGrant.err);
  q(`delete from public.subscriptions`);

  // errors
  const ua79 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.130 Safari/537.36';
  q(`insert into public.error_reports (created_at, user_id, message, stack, route, user_agent, kind) values
     ('2026-08-31 12:35:16+00', null, 'Object.hasOwn is not a function', 'TypeError: Object.hasOwn is not a function\n at x', '/', '${ua79}', 'render'),
     ('2026-09-03 18:28:12+00', null, 'Object.hasOwn is not a function', 'TypeError: …', '/', '${ua79}', 'render'),
     ('2026-09-03 21:46:57+00', null, 'Object.hasOwn is not a function', 'TypeError: …', '/', '${ua79}', 'render'),
     (now() - interval '1 hour', '${B}', 'x is undefined', 's', '/events/${EA}/seating', 'ua', 'render'),
     (now() - interval '2 hours', '${B}', 'x is undefined', 's', '/events/aaaaaaaa-0000-4000-8000-000000000123/seating?tab=2', 'ua', 'render')`);
  const groups = callJ(A, 'admin_error_groups', 'false');
  const chrome = groups.rows.find(r => r.message === 'Object.hasOwn is not a function');
  pass('the three production Chrome 79 rows form ONE group', groups.rows.length === 2 && chrome?.count === 3 && chrome.unseen === 3 && chrome.sample_agent === ua79,
    JSON.stringify(groups.rows.map(r => [r.message, r.count])));
  pass('a route with different ids folds to one route (/events/:id/seating)', groups.rows.find(r => r.message === 'x is undefined')?.count === 2
    && groups.rows.find(r => r.message === 'x is undefined')?.route_norm === '/events/:id/seating', JSON.stringify(groups.rows.map(r => r.route_norm)));
  pass('the overview counts 2 unseen groups', callJ(A, 'admin_overview').queue.errors_unseen_groups === 2);
  const mk = callJ(A, 'admin_mark_errors', `'${chrome.fingerprint}', true`);
  a = lastAudit();
  pass('marking the group seen updates all 3, one errors.mark row with the count', mk.count === 3 && a.action === 'errors.mark' && a.after.count === 3
    && +q(`select count(*) from public.error_reports where seen`) === 3);
  pass('— "חדשות" now shows one group, "הכל" two', callJ(A, 'admin_error_groups', 'false').rows.length === 1 && callJ(A, 'admin_error_groups', 'null').rows.length === 2);
  callJ(A, 'admin_undo', mk.audit_id);
  pass('undo makes them unseen again', +q(`select count(*) from public.error_reports where seen`) === 0);

  // feedback
  const fids = q(`insert into public.feedback (user_id, kind, message, contact) values ('${B}', 'idea', 'אפשר כפתור הדפסה?', 'host@x.test'), (null, 'bug', 'לא נטען', null) returning id`).split('\n');
  const fb = callJ(A, 'admin_list_feedback', 'false');
  pass('feedback list: unseen, with the customer\'s email', fb.rows.length === 2 && fb.rows.some(r => r.user_email === 'host@x.test') && fb.total === 2);
  const mf = callJ(A, 'admin_mark_feedback', `array['${fids[0]}', '${fids[1]}']::uuid[], true`);
  pass('marking two handled: one feedback.mark row', mf.count === 2 && lastAudit().action === 'feedback.mark' && callJ(A, 'admin_list_feedback', 'false').rows.length === 0);
  const tooMany = call(A, 'admin_mark_feedback', `array_fill('${fids[0]}'::uuid, array[201]), true`);
  pass('more than 200 ids at once is refused', !tooMany.ok, tooMany.err);
  callJ(A, 'admin_undo', mf.audit_id);
  pass('undo reopens them', callJ(A, 'admin_list_feedback', 'false').rows.length === 2);

  // roles
  const noAcc = call(A, 'admin_set_role', `'nobody@x.test', 'admin', null`);
  pass('adding an admin with no account → the Hebrew "sign up first" message', !noAcc.ok && /להירשם קודם/.test(noAcc.err), noAcc.err);
  const self = call(A, 'admin_set_role', `'ADMIN@x.test', 'user', null`);
  pass('demoting yourself is refused (email matched case-insensitively)', !self.ok && /את עצמכם/.test(self.err), self.err);
  const add = callJ(A, 'admin_set_role', `'second@x.test', 'admin', 'שותף'`);
  pass('adding a second admin: role.set row', add.changed === true && lastAudit().action === 'role.set' && q(`select role from public.profiles where id = '${C}'`) === 'admin');
  pass('admin_list_admins lists both', callJ(A, 'admin_list_admins').length === 2);
  // Two admins remove each other at the same moment: one wins, and the
  // last-admin guard stops the other (its admin_assert passed before the lock).
  await par(DB, [[A, 'second@x.test'], [C, 'admin@x.test']].map(([who, email]) => `begin;
    set local role authenticated; set local request.jwt.claims = '{"sub":"${who}","role":"authenticated"}';
    select public.admin_set_role('${email}', 'user', null); select pg_sleep(0.4); commit;`));
  const admins = +q(`select count(*) from public.profiles where role = 'admin'`);
  pass('two admins removing each other at once → exactly one admin remains', admins === 1, `${admins} admins`);
  const left = q(`select id from public.profiles where role = 'admin'`);
  if (left !== A) { q(`update public.profiles set role = 'admin' where id = '${A}'`); q(`update public.profiles set role = 'user' where id = '${C}'`); }

  // record_action
  const ra = callJ(A, 'admin_record_action', `'user.reset_email', 'user', '${B}', null`);
  pass('admin_record_action records the reset email', lastAudit().action === 'user.reset_email' && ra.audit_id === lastAudit().id);
  const raBad = call(A, 'admin_record_action', `'user.delete', 'user', '${B}', null`);
  pass('— and nothing else', !raBad.ok, raBad.err);

  const detailB = callJ(A, 'admin_user_detail', lit(B));
  pass('admin_user_detail: events, his feedback (not the anonymous one), errors and the audit rows for him and his events', detailB.events.length === 1 && detailB.feedback.length === 1
    && detailB.errors.length === 2 && detailB.audit.some(r => r.action === 'user.reset_email') && detailB.audit.some(r => r.action === 'ai_bonus.set'),
    JSON.stringify({ ev: detailB.events.length, fb: detailB.feedback.length, er: detailB.errors.length, au: detailB.audit.map(r => r.action) }));
  pass('admin_list_audit filters by several prefixes', callJ(A, 'admin_list_audit', `'errors.,feedback.'`).rows.every(r => /^(errors|feedback)\./.test(r.action))
    && callJ(A, 'admin_list_audit', `'errors.,feedback.'`).rows.length === 2);
  pass('admin_search finds the event by name and the customer by email', callJ(A, 'admin_search', "'דנה'").events[0]?.id === EA
    && callJ(A, 'admin_search', "'host@'").users[0]?.id === B);
  const ov = callJ(A, 'admin_overview');
  pass('the overview: storage read, photo purge degrades to null without pg_cron', ov.storage?.objects === 0 && ov.photo_purge === null && ov.upcoming[0]?.days === 10, JSON.stringify({ s: ov.storage, p: ov.photo_purge }));
  q(`create schema cron; create table cron.job (jobid bigint primary key, jobname text);
     create table cron.job_run_details (runid bigint, jobid bigint, start_time timestamptz, status text);
     insert into cron.job values (1, 'purge-event-photos'); insert into cron.job_run_details values (1, 1, now() - interval '3 hours', 'succeeded')`);
  pass('— and reads its last run once pg_cron is there', callJ(A, 'admin_overview').photo_purge?.last_status === 'succeeded');
  q(`drop schema cron cascade`);

  console.log('\n— 8b. the browser fixtures have the real shapes');
  // qa/fixtures/adminRpc.js answers the panel in the browser harness. A key
  // there that the server does not send (or the reverse) is a screen that
  // passes on the mock and breaks on the real thing.
  const OPAQUE = new Set(['before', 'after', 'changed', 'impact', 'value', 'default', 'effective']);
  const shape = (v, depth = 0) => {
    if (Array.isArray(v)) return v.length && depth < 3 ? [shape(v[0], depth + 1)] : [];
    // Free-form jsonb whose keys depend on the action or the key: compared as present, not by content.
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, depth < 3 && !OPAQUE.has(k) ? shape(v[k], depth + 1) : null]));
    return null;
  };
  const diff = (a, b, path = '') => {
    if (Array.isArray(a) && Array.isArray(b)) return a.length && b.length ? diff(a[0], b[0], path + '[0]') : [];
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      const out = [];
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!(k in a)) out.push(`${path}.${k} only on the server`);
        else if (!(k in b)) out.push(`${path}.${k} only in the fixture`);
        else out.push(...diff(a[k], b[k], `${path}.${k}`));
      }
      return out;
    }
    return [];
  };
  // Give the server something in every list, then compare like with like.
  q(`insert into public.ai_event_bonus (event_id, extra, note) values ('${EA}', 5, 'x') on conflict do nothing`);
  q(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed) values ('${B}', '${EA}', 'pro', 'active', true)`);
  const fx = makeAdminState();
  const shapes = [
    ['admin_whoami', '', {}], ['admin_overview', '', {}], ['admin_list_users', '', {}],
    ['admin_user_detail', lit(B), { p_id: fx.purchases[0].user_id }],
    ['admin_list_events', '', {}], ['admin_event_detail', lit(EA), { p_id: fx.purchases[0].event_id }],
    ['admin_event_guests', `'${EA}', null`, { p_id: fx.purchases[0].event_id }],
    ['admin_list_purchases', '', {}], ['admin_caps', `'{"ai_per_event_cap": 5}'`, { p_probe: { ai_per_event_cap: 5 } }],
    ['admin_list_overrides', '', {}], ['admin_error_groups', 'null', { p_seen: null }], ['admin_list_feedback', 'null', { p_seen: null }],
    ['admin_ai_usage', '', {}], ['admin_list_audit', '', {}], ['admin_list_admins', '', {}], ['admin_search', `'דנה'`, { p_q: 'דנה' }],
    ['admin_set_ai_bonus', `'${EA}', 7, null`, { p_event: fx.purchases[0].event_id, p_extra: 7 }],
    ['admin_set_note', `'event', '${EA}', 'n'`, { p_type: 'event', p_id: fx.purchases[0].event_id, p_body: 'n' }],
    // The id is read as postgres: after migration C (20261214200300) the admin
    // has no direct SELECT on feedback, which is the point of C.
    ['admin_mark_feedback', `array['${q(`select id from public.feedback order by id limit 1`)}']::uuid[], true`, { p_ids: Object.keys(fx.feedbackSeen).slice(0, 1), p_seen: true }],
    ['admin_record_action', `'user.reset_email', 'user', '${B}', null`, { p_action: 'user.reset_email', p_target_type: 'user', p_target_id: fx.purchases[0].user_id }],
  ];
  // 20261214200100_admin_ops_2: the notice, health, templates.
  q(`insert into public.system_heartbeat (key, ok, detail) values ('photo_purge', true, '{"files_removed": 1, "events": 1, "scanned": 1, "failures": 0}') on conflict (key) do nothing`);
  q(`insert into public.templates (name, type, icon, description, sort_order, is_active) values ('חתונה', 'חתונה', null, 'x', 1, true)`);
  const nv = +q(`select version from public.site_notice where id = 1`);
  const tpl = JSON.parse(q(`select json_build_object('id', id, 'u', updated_at) from public.templates order by created_at limit 1`));
  shapes.push(['admin_site_notice', '', {}], ['admin_health', '', {}], ['admin_list_templates', '', {}],
    ['admin_set_site_notice', `'{"message": "x"}', ${nv}`, { p: { message: 'x' }, p_expected_version: fx.notice.version }],
    ['admin_save_template', `'{"id": "${tpl.id}", "is_active": true}', ${lit(tpl.u)}`, { p: { id: fx.templates[0].id, is_active: true }, p_expected_updated_at: fx.templates[0].updated_at }]);
  const caps0 = callJ(A, 'admin_caps');
  shapes.push(['admin_set_caps', `'{"ai_per_event_cap": 31}', ${lit(caps0.updated_at)}`, { p_values: { ai_per_event_cap: 31 }, p_expected_updated_at: fx.capsUpdatedAt }]);
  const drift = [];
  for (const [fn, sqlArgs, fxArgs] of shapes) {
    const real = call(A, fn, sqlArgs);
    if (!real.ok) { drift.push(`${fn}: server error ${real.err}`); continue; }
    const fake = FIXTURES[fn](fxArgs, fx);
    drift.push(...diff(shape(fake), shape(JSON.parse(real.out || 'null'))).map(d => `${fn}${d}`));
  }
  pass(`${shapes.length} fixtures have exactly the keys the real functions return (3 levels deep)`, drift.length === 0, drift.slice(0, 8).join(' | '));
}

// ═════════════════════════════════════════════════════════════════════════════
// 195 review #4 — a customer's DELETE is a soft delete since 195.7a: binned
// events are not counted or listed as live anywhere in the panel.
if (ONLY.includes('behave')) {
  console.log('\n— 8c. the bin is not counted');
  const D = 'dddddddd-0000-4000-8000-0000000000d4';          // only a binned event
  const EBIN = '99999999-9999-4999-8999-999999999999';        // B's event, in the bin
  const EDB = '99999999-9999-4999-8999-99999999999d';         // D's, in the bin
  q(`insert into auth.users (id, email) values ('${D}', 'binonly@x.test')`);
  const before = callJ(A, 'admin_overview');
  const usersBefore = callJ(A, 'admin_list_users', `'host@x.test'`).rows[0];
  q(`insert into public.events (id, user_id, name, type, date, payload, deleted_at) values
     ('${EBIN}', '${B}', 'סלסלה במחזור', 'חתונה', to_char((now() at time zone 'Asia/Jerusalem')::date + 3, 'YYYY-MM-DD'), '{}', now() - interval '1 day'),
     ('${EDB}', '${D}', 'סלסלה של D', 'חתונה', null, '{}', now() - interval '1 day')`);
  const ov = callJ(A, 'admin_overview');
  pass('the home screen: total / new this week / next 30 / this week leave binned events out',
    ov.events.total === before.events.total && ov.events.week_new === before.events.week_new
    && ov.events.next30 === before.events.next30 && ov.events.this_week === before.events.this_week
    && !ov.upcoming.some(u => u.id === EBIN), JSON.stringify({ before: before.events, after: ov.events }));
  const list = callJ(A, 'admin_list_events', '');
  pass('the events list leaves them out, and every row says deleted_at', !list.rows.some(r => r.id === EBIN || r.id === EDB)
    && list.rows.every(r => 'deleted_at' in r && r.deleted_at === null), list.total);
  const binned = callJ(A, 'admin_list_events', `null, 'all', null, 'binned'`);
  pass('"בסל המחזור" (p_flag binned) lists only them, with the date they went', binned.rows.length === 2
    && binned.rows.every(r => [EBIN, EDB].includes(r.id) && r.deleted_at) && binned.total === 2, JSON.stringify(binned.rows.map(r => r.id)));
  const byId = callJ(A, 'admin_list_events', `'${EBIN}'`);
  pass('…an exact id still finds a binned event, marked', byId.rows.length === 1 && !!byId.rows[0].deleted_at);
  const srch = callJ(A, 'admin_search', `'סלסלה'`);
  const srchId = callJ(A, 'admin_search', `'${EBIN}'`);
  pass('the top-bar search: not by name; by id, marked', srch.events.length === 0 && srchId.events.length === 1 && !!srchId.events[0].deleted_at,
    JSON.stringify({ n: srch.events.length, id: srchId.events }));
  const usersAfter = callJ(A, 'admin_list_users', `'host@x.test'`).rows[0];
  pass('a customer\'s event count is of live events', usersAfter.event_count === usersBefore.event_count, `${usersBefore.event_count} → ${usersAfter.event_count}`);
  const withEv = callJ(A, 'admin_list_users', `null, 'with_events'`).rows.map(r => r.id);
  const noEv = callJ(A, 'admin_list_users', `null, 'no_events'`).rows.map(r => r.id);
  pass('an account whose only event is in the bin is "without events"', !withEv.includes(D) && noEv.includes(D));
  const det = callJ(A, 'admin_user_detail', `'${B}'`);
  pass('the customer screen\'s events (and so the grant-a-package choice) leave the binned one out', !det.events.some(e => e.id === EBIN)
    && callJ(A, 'admin_deleted_events', `'${B}'`).some(e => e.id === EBIN));
  q(`update public.app_settings set max_events_per_user = 1 ${SET}`);
  const near = q(`select count(*) from public.admin_near_cap_users() where user_id = '${D}'`);
  const caps = callJ(A, 'admin_caps', `'{"max_events_per_user": 1}'::jsonb`);
  const liveMax = +q(`select coalesce(max(n), 0) from (select count(*) n from public.events where deleted_at is null group by user_id) k`);
  const liveOver = +q(`select count(*) from (select user_id from public.events where deleted_at is null group by user_id having count(*) >= 1) k`);
  pass('"near the ceiling" and the ceilings screen count live events, as the customer\'s own trigger does',
    near === '0' && caps.usage.max_events_one_user === liveMax && caps.impact.max_events_per_user === liveOver,
    JSON.stringify({ near, max: caps.usage.max_events_one_user, liveMax, impact: caps.impact, liveOver }));
  q(`update public.app_settings set max_events_per_user = 500 ${SET}`);
  q(`delete from public.events where id in ('${EBIN}', '${EDB}'); delete from auth.users where id = '${D}'`);
}

// ═════════════════════════════════════════════════════════════════════════════
if (ONLY.includes('lists')) {
  console.log('\n— 9. lists: keyset paging with ties, injection, escaping');
  // 1,000 events with the SAME updated_at and created_at, a mix of dates.
  q(`insert into auth.users (id, email) values ('dddddddd-0000-4000-8000-00000000000d', 'many@x.test')`);
  q(`insert into public.events (user_id, name, date, payload, updated_at, created_at)
     select 'dddddddd-0000-4000-8000-00000000000d', 'רבים ' || i,
            case when i % 7 = 0 then null when i % 5 = 0 then 'garbage'
                 else to_char(date '2026-12-01' + (i % 40), 'YYYY-MM-DD') end,
            '{}', '2026-12-01 10:00:00+00', '2026-12-01 10:00:00+00'
       from generate_series(1, 1000) i`);
  const walk = (sort, when = 'all', limit = 37) => {
    const seen = []; let cursor = null; let pages = 0; let total = null;
    do {
      const r = callJ(A, 'admin_list_events', `null, ${lit(when)}, null, null, 'dddddddd-0000-4000-8000-00000000000d', ${lit(sort)}, ${cursor ? lit(JSON.stringify(cursor)) : 'null'}, ${limit}`);
      if (pages === 0) total = r.total;
      seen.push(...r.rows); cursor = r.next_cursor; pages++;
    } while (cursor && pages < 200);
    return { seen, total, pages };
  };
  for (const sort of ['updated', 'created', 'date']) {
    const { seen, total } = walk(sort);
    const ids = seen.map(r => r.id);
    pass(`sort ${sort}: 1,000 tied rows page through with no duplicate and no gap`, ids.length === 1000 && new Set(ids).size === 1000 && total === 1000, `${ids.length} rows, ${new Set(ids).size} unique, total ${total}`);
  }
  const dated = walk('date').seen;
  const firstNull = dated.findIndex(r => r.days === null);
  // "לפי תאריך האירוע" in "הכל" (spec §4.4: upcoming first) — the dashboard's
  // "לכל האירועים" lands here. Three runs: upcoming ascending from today, then
  // past most-recent first, then undated. It was ONE ascending run, so the
  // first rows were the oldest past events (review 13.12); this check said only
  // "ascending, undated last" and passed on it.
  const firstPast = dated.findIndex(r => r.days !== null && r.days < 0);
  const upcoming = dated.slice(0, firstPast), pastRun = dated.slice(firstPast, firstNull);
  pass('date sort in "all": upcoming first, from today, ascending', firstPast > 0 && upcoming.every(r => r.days >= 0)
    && upcoming.every((r, i, xs) => i === 0 || xs[i - 1].date <= r.date) && upcoming[0].days === Math.min(...upcoming.map(r => r.days)),
    `first rows ${dated.slice(0, 3).map(r => r.days).join(',')} · first past at ${firstPast}`);
  pass('— then the past, most recent first', pastRun.length > 0 && pastRun.every(r => r.days < 0)
    && pastRun.every((r, i, xs) => i === 0 || xs[i - 1].date >= r.date), `past run ${pastRun.length}, starts ${pastRun[0]?.days}`);
  pass('— then the undated (null and garbage), last', firstNull > firstPast && dated.slice(firstNull).every(r => r.days === null), `first null at ${firstNull}`);
  const badB = call(A, 'admin_list_events', `null, 'all', null, null, null, 'date', '{"b":7,"k":"2026-12-01","id":"${EA}"}', 5`);
  pass('— a cursor with an unknown bucket is a 22023 "bad cursor"', !badB.ok && /bad cursor/.test(badB.err), badB.err);
  const past = walk('date', 'past', 50).seen;
  pass('date sort in the past view: most recent first, no dup', past.length > 0 && new Set(past.map(r => r.id)).size === past.length
    && past.every((r, i, xs) => i === 0 || xs[i - 1].date >= r.date));
  const nodate = walk('updated', 'nodate', 100).seen;
  pass('"ללא תאריך" holds null AND unparseable dates', nodate.length === 1000 - dated.slice(0, firstNull).length, `${nodate.length}`);
  const inj = call(A, 'admin_list_events', `null, 'all', null, null, null, 'name; drop table public.events', null, 5`);
  pass('a sort of "name; drop table" falls back to the default and drops nothing', inj.ok && JSON.parse(inj.out).rows.length === 5 && +q(`select count(*) from public.events`) > 1000, inj.err);
  const badCur = call(A, 'admin_list_events', `null, 'all', null, null, null, 'updated', '{"k":"x; select 1","id":"y"}', 5`);
  pass('a malformed cursor is a 22023 "bad cursor", not a crash', !badCur.ok && /bad cursor/.test(badCur.err), badCur.err);
  pass('the limit is clamped to 100', callJ(A, 'admin_list_events', `null, 'all', null, null, null, 'updated', null, 5000`).rows.length === 100);
  q(`insert into public.events (user_id, name, payload) values ('${B}', '100% כיף', '{}'), ('${B}', '100x כיף', '{}'), ('${B}', 'a_b', '{}'), ('${B}', 'axb', '{}')`);
  const pct = callJ(A, 'admin_list_events', `'100%'`).rows.map(r => r.name);
  const und = callJ(A, 'admin_list_events', `'a_b'`).rows.map(r => r.name);
  pass('"%" and "_" in a search are literal', JSON.stringify(pct) === '["100% כיף"]' && JSON.stringify(und) === '["a_b"]', `${pct} / ${und}`);
  pass('a one-letter search is ignored (returns the unfiltered list)', callJ(A, 'admin_list_events', `'a'`).total > 1000);
  pass('a pasted event id matches exactly', callJ(A, 'admin_list_events', `'${EA.toUpperCase()}'`).rows.map(r => r.id).join() === EA);
  pass('search reaches the owner\'s email', callJ(A, 'admin_list_events', `'many@x'`).total === 1000);
  pass('the Hebrew event type filters (bug class 1)', callJ(A, 'admin_list_events', `null, 'all', 'בר מצווה'`).rows.map(r => r.id).join() === EB
    && callJ(A, 'admin_list_events', `null, 'all', 'wedding'`).rows.length === 0);
  // users: 1,000 profiles created at the same instant
  q(`insert into auth.users (id, email) select gen_random_uuid(), 'tie' || i || '@x.test' from generate_series(1, 1000) i`);
  q(`update public.profiles set created_at = '2026-11-11 11:11:11+00' where email like 'tie%'`);
  const us = []; let cur = null; let pg = 0;
  do {
    const r = callJ(A, 'admin_list_users', `'tie', 'all', 'created', ${cur ? lit(JSON.stringify(cur)) : 'null'}, 41`);
    us.push(...r.rows); cur = r.next_cursor; pg++;
  } while (cur && pg < 100);
  pass('1,000 customers created at the same instant page through with no dup and no gap', us.length === 1000 && new Set(us.map(r => r.id)).size === 1000, `${us.length}/${new Set(us.map(r => r.id)).size}`);
  pass('customer filters: admins / no_events / with_events', callJ(A, 'admin_list_users', `null, 'admins'`).rows.map(r => r.id).join() === A
    && callJ(A, 'admin_list_users', `null, 'with_events'`).total === 3 && callJ(A, 'admin_list_users', `'tie', 'no_events'`).total === 1000);
  q(`update public.app_settings set max_events_per_user = 1000 ${SET}`);
  pass('"near_cap": the account with 1,000 of 1,000 events', callJ(A, 'admin_list_users', `null, 'near_cap'`).rows.map(r => r.email).join() === 'many@x.test');
  pass('— and the overview counts it', callJ(A, 'admin_overview').queue.near_cap_accounts === 1);
  q(`update public.app_settings set max_events_per_user = 500 ${SET}`);
}

// ═════════════════════════════════════════════════════════════════════════════
if (ONLY.includes('parity')) {
  console.log('\n— 10. entitlement parity: src/utils/entitlement.js vs the SQL port');
  const plans = ['free', 'pro', 'enterprise'], statuses = ['active', 'trialing', 'cancelled', 'expired'];
  const exp = [null, 'past', 'future'], evs = ['E1', 'E2', null], manual = [true, false], due = [false, true];
  const rows = [];
  for (const plan of plans) for (const status of statuses) for (const e of exp) for (const ev of evs) for (const m of manual) for (const d of due)
    rows.push({ plan, status, exp: e, ev, m, d });
  // single rows, then random combinations of 2–4
  const scenarios = rows.map(r => [r]);
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 300; i++) scenarios.push(Array.from({ length: 2 + rnd(3) }, () => rows[rnd(rows.length)]));
  const uid = (i) => `${(i + 1).toString(16).padStart(8, '0')}-1000-4000-8000-000000000000`;
  const eid = (i, k) => `${(i + 1).toString(16).padStart(8, '0')}-200${k}-4000-8000-000000000000`;
  const sqlRows = [], users = [], events = [];
  const jsSubs = scenarios.map((sc, i) => {
    users.push(`('${uid(i)}', 'p${i}@x.test')`);
    events.push(`('${eid(i, 1)}', '${uid(i)}', 'e', '{}')`, `('${eid(i, 2)}', '${uid(i)}', 'e', '{}')`);
    return sc.map(r => {
      const expires = r.exp === 'past' ? new Date(Date.now() - 86400000).toISOString() : r.exp === 'future' ? new Date(Date.now() + 86400000).toISOString() : null;
      const event_id = r.ev === 'E1' ? eid(i, 1) : r.ev === 'E2' ? eid(i, 2) : null;
      sqlRows.push(`('${uid(i)}', ${lit(event_id)}, '${r.plan}', '${r.status}', ${lit(expires)}, ${r.m}, ${r.d})`);
      return { plan: r.plan, status: r.status, expires_at: expires, event_id, is_manually_managed: r.m, payment_past_due: r.d };
    });
  });
  qi(`insert into auth.users (id, email) values ${users.join(',')}`);
  qi(`insert into public.events (id, user_id, name, payload) values ${events.join(',')}`);
  const summary0 = callJ(A, 'admin_list_purchases', `'all', null, 1`).summary;   // rows other sections left behind
  const ov0 = callJ(A, 'admin_overview').purchases;
  const live0 = callJ(A, 'admin_list_purchases', `'live', null, 1`).total;
  const due0 = callJ(A, 'admin_list_purchases', `'past_due', null, 1`).total;
  qi(`insert into public.subscriptions (user_id, event_id, plan, status, expires_at, is_manually_managed, payment_past_due) values ${sqlRows.join(',')}`);
  const sqlOut = JSON.parse(q(`select json_agg(json_build_object('u', u.i, 'e1', public.event_entitlement_plan(u.e1), 'e2', public.event_entitlement_plan(u.e2), 'acc', public.account_best_plan(u.uid)) order by u.i)
     from (select i, ('${'x'}')::text from generate_series(0, ${scenarios.length - 1}) i) g(i, _)
     cross join lateral (select g.i, (lpad(to_hex(g.i + 1), 8, '0') || '-1000-4000-8000-000000000000')::uuid as uid,
                                 (lpad(to_hex(g.i + 1), 8, '0') || '-2001-4000-8000-000000000000')::uuid as e1,
                                 (lpad(to_hex(g.i + 1), 8, '0') || '-2002-4000-8000-000000000000')::uuid as e2) u`));
  const diffs = [];
  scenarios.forEach((sc, i) => {
    const js = { e1: planForEvent(jsSubs[i], { cloudId: eid(i, 1) }), e2: planForEvent(jsSubs[i], { cloudId: eid(i, 2) }), acc: bestPlanOnAccount(jsSubs[i]) };
    const s = sqlOut[i];
    if (js.e1 !== s.e1 || js.e2 !== s.e2 || js.acc !== s.acc) diffs.push({ i, js, sql: s, rows: jsSubs[i] });
  });
  const nonFree = sqlOut.filter(s => s.e1 !== 'free' || s.acc !== 'free').length;
  pass(`${scenarios.length} scenarios (expired, cancelled, past-due, manual account-wide, orphaned, mixes): JS and SQL agree on every answer`,
    diffs.length === 0, diffs.length ? JSON.stringify(diffs[0]) : `${nonFree} of them grant something`);
  pass('— the matrix is not trivially "free" (both outcomes exercised)', nonFree > 50 && nonFree < scenarios.length);
  // The purchases screen's header ("חבילות פעילות: X אירוע, Y הכל עלינו") is
  // admin_list_purchases' summary — it must count what entitlement.js counts:
  // a refund (expired) and an orphan (event deleted, not a comp) grant nothing.
  const s1 = callJ(A, 'admin_list_purchases', `'all', null, 1`).summary;
  const summary = { pro_live: s1.pro_live - summary0.pro_live, enterprise_live: s1.enterprise_live - summary0.enterprise_live };
  const flat = jsSubs.flat();
  const jsCount = { pro_live: countGranting(flat, 'pro'), enterprise_live: countGranting(flat, 'enterprise') };
  pass('the purchases summary counts live packages by the entitlement rule (orphans and refunds excluded)',
    summary.pro_live === jsCount.pro_live && summary.enterprise_live === jsCount.enterprise_live,
    `sql ${JSON.stringify(summary)} js ${JSON.stringify(jsCount)} orphans-live ${flat.filter(r => !r.event_id && !r.is_manually_managed && ['active', 'trialing'].includes(r.status)).length}`);
  // The dashboard's "רכישות החודש" and the 'live' / 'past_due' chips count by
  // the same rule as the header — an orphan is not a live purchase anywhere
  // (review 13.12: they counted every active, unexpired row; 36 orphans here).
  // Live by entitlement.js itself; a row of the free tier is asked as if paid,
  // since the counts are of rows, whatever their plan.
  const jsLive = flat.filter(r => planGrantedBy(r.plan === 'free' ? { ...r, plan: 'pro' } : r) !== 'free');
  const ov1 = callJ(A, 'admin_overview').purchases;
  const live1 = callJ(A, 'admin_list_purchases', `'live', null, 1`).total;
  const due1 = callJ(A, 'admin_list_purchases', `'past_due', null, 1`).total;
  pass('the overview\'s live and month counts leave the orphans out, like the header',
    ov1.live - ov0.live === jsLive.length && ov1.month - ov0.month === jsLive.length,
    `live +${ov1.live - ov0.live} month +${ov1.month - ov0.month} js ${jsLive.length}`);
  pass('— and the "פעילות" chip counts the same rows', live1 - live0 === jsLive.length, `chip +${live1 - live0} js ${jsLive.length}`);
  pass('— and "תשלום נכשל" too (on the dashboard queue and in the chip)', ov1.past_due - ov0.past_due === jsLive.filter(r => r.payment_past_due).length
    && due1 - due0 === jsLive.filter(r => r.payment_past_due).length, `ov +${ov1.past_due - ov0.past_due} chip +${due1 - due0} js ${jsLive.filter(r => r.payment_past_due).length}`);
  const unknown = sh(`insert into public.subscriptions (user_id, plan) values ('${uid(0)}', 'gold')`);
  pass('an unknown plan cannot be stored at all (CHECK) — the JS skip is belt and braces', !unknown.ok && /check/.test(unknown.err));
}

// ═════════════════════════════════════════════════════════════════════════════
if (ONLY.includes('scale')) {
  console.log('\n— 11. scale: 50,000 customers, 100,000 events');
  const t0 = Date.now();
  q(`insert into auth.users (id, email, created_at) select gen_random_uuid(), 'scale' || i || '@load.test', now() - make_interval(mins => i) from generate_series(1, 50000) i`);
  q(`update public.profiles p set created_at = u.created_at, full_name = 'לקוח ' || substr(u.email, 6, 5) from auth.users u where u.id = p.id and u.email like 'scale%'`);
  q(`insert into public.events (user_id, name, type, date, venue, payload, created_at, updated_at)
     select u.id, 'אירוע ' || g.i, (array['חתונה', 'בר מצווה', 'בת מצווה', 'ברית'])[1 + g.i % 4],
            case when g.i % 9 = 0 then null else to_char(current_date + (g.i % 700) - 350, 'YYYY-MM-DD') end,
            'אולם ' || (g.i % 500), '{"tables":[],"guests":[]}',
            now() - make_interval(secs => g.i * 7), now() - make_interval(secs => g.i * 3)
       from generate_series(1, 100000) g(i)
       join (select id, row_number() over (order by id) as rn from public.profiles where email like 'scale%') u
         on u.rn = 1 + g.i % 50000`);
  q(`insert into public.ai_usage (user_id, kind, event_id, created_at)
     select e.user_id, 'detect-floor-plan', e.id, now() - make_interval(mins => g) from (select id, user_id from public.events order by id limit 2000) e, generate_series(1, 3) g`);
  q('vacuum analyze');
  console.log(`  seeded in ${((Date.now() - t0) / 1000).toFixed(1)} s — ${q('select count(*) from public.profiles')} profiles, ${q('select count(*) from public.events')} events`);

  // Resolved here, not inside the measured call: a lookup by exact email has
  // no index of its own and would show up as the panel's Seq Scan.
  const S5 = q(`select id from public.profiles where email = 'scale5@load.test'`);
  const AE = `load 'auto_explain'; set auto_explain.log_min_duration = 0; set auto_explain.log_nested_statements = on; set auto_explain.log_level = notice; set auto_explain.log_format = text;`;
  const cases = [
    ['customers, first page', 'admin_list_users', ''],
    ['customers, search "scale12"', 'admin_list_users', `'scale12'`],
    ['customers, search by name', 'admin_list_users', `'לקוח 123'`],
    ['customers, signed up this week', 'admin_list_users', `null, 'week'`],
    ['customers, second page', 'admin_list_users', `null, 'all', 'created', '{"k":"${new Date(Date.now() - 3600e3).toISOString()}","id":"ffffffff-ffff-4fff-8fff-ffffffffffff"}'`],
    ['events, by updated', 'admin_list_events', ''],
    ['events, by created', 'admin_list_events', `null, 'all', null, null, null, 'created'`],
    ['events, by date (upcoming first)', 'admin_list_events', `null, 'all', null, null, null, 'date'`],
    ['events, next 30 days', 'admin_list_events', `null, '30d', null, null, null, 'date'`],
    ['events, past, most recent first', 'admin_list_events', `null, 'past', null, null, null, 'date'`],
    ['events, search name', 'admin_list_events', `'אירוע 4242'`],
    ['events, search venue / email', 'admin_list_events', `'scale777@'`],
    ['events, second page by updated', 'admin_list_events', `null, 'all', null, null, null, 'updated', '{"k":"${new Date(Date.now() - 3600e3).toISOString()}","id":"ffffffff-ffff-4fff-8fff-ffffffffffff"}'`],
    ['events of one owner', 'admin_list_events', `null, 'all', null, null, '${S5}'`],
    ['top-bar search', 'admin_search', `'scale4242'`],
    ['overview', 'admin_overview', ''],
    ['customer detail', 'admin_user_detail', `'${S5}'`],
    ['caps with usage', 'admin_caps', ''],
  ];
  // The one deliberate full pass: per-account totals (near-cap, the largest
  // account). Measured, not hidden — see admin_near_cap_users.
  // 195 review #4: the unfiltered list's first-page total over LIVE rows —
  // a Seq Scan under `limit 10001`, which stops at 10,001 rows, whatever the
  // table holds. Only that exact shape (no filter but the bin's).
  const ALLOWED_SEQ = /group by e\.user_id|admin_near_cap_users|from public\.events e\s+(cross join public\.usage_caps|order by pg_column_size|group by|where e\.deleted_at is null (and|group by|order by))|select count\(\*\) from public\.(profiles|events)( where deleted_at is null)?\)?$|^select count\(\*\) from \(select 1 from public\.events e where (true and )*e\.deleted_at is null limit 10001\) t$/i;
  for (const [label, fn, args] of cases) {
    const r = sh(`with x as materialized (select public.${fn}(${args}) as v) select extract(epoch from clock_timestamp() - statement_timestamp()) * 1000, (select (v ->> 'total') from x) from x`, A, { pre: AE });
    if (!r.ok) { pass(`${label}: runs`, false, r.err); continue; }
    const [ms, total] = r.out.split('|');
    // auto_explain notices: "Query Text: …\n<plan>" blocks.
    const blocks = r.notices.split(/NOTICE:\s+duration:/).slice(1);
    const bad = [], allowed = [];
    for (const b of blocks) {
      const text = (b.match(/Query Text:([\s\S]*?)\n\s*(?:Limit|Aggregate|Result|Sort|Seq|Index|Bitmap|Nested|Hash|Merge|Subquery|CTE|Unique|Append|Function|GroupAggregate|WindowAgg|Incremental|Gather|Materialize|ProjectSet|LockRows)/) || [, ''])[1].trim();
      if (/Seq Scan on (events|profiles)\b/.test(b)) (ALLOWED_SEQ.test(text.replace(/\s+/g, ' ')) ? allowed : bad).push(text.replace(/\s+/g, ' ').slice(0, 140));
    }
    if (allowed.length) console.log(`    (allowed full pass in ${label}: ${allowed.length} — ${allowed.map(t => t.slice(0, 70)).join(' ‖ ')})`);
    pass(`${label}: ${(+ms).toFixed(0)} ms${total ? `, total ${total}` : ''}, no Seq Scan on events/profiles`, bad.length === 0 && +ms < 1000, bad.join(' ‖ '));
  }
  const capped = callJ(A, 'admin_list_events', `'אירוע'`);
  pass('a search matching 100,000 events: total stops at 10,000 and says so', capped.total === 10000 && capped.total_capped === true, `${capped.total} ${capped.total_capped}`);
  const nearT = sh(`select extract(epoch from clock_timestamp() - statement_timestamp()) * 1000 from (select count(*) from public.admin_near_cap_users()) x`, null);
  console.log(`  the one full pass (near-cap accounts, 100k events): ${(+nearT.out).toFixed(0)} ms`);
  pass('the near-cap pass stays well inside the 8 s statement timeout', +nearT.out < 2000, nearT.out);
}

const failed = checks.filter(c => !c).length;
console.log(failed ? `\n${failed} FAILED of ${checks.length}` : `\nall ${checks.length} passed`);
process.exit(failed ? 1 : 0);
