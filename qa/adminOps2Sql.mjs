/* The admin panel's second server layer — 20261214200100_admin_ops_2 (WORKPLAN
 * 176, spec night2 §3.1, §8.2) — on a real PostgreSQL 16: every migration
 * replayed in order, then this one and everything after it applied TWICE.
 *
 *   bash qa/migrationFlight/pgstart.sh
 *   node qa/adminOps2Sql.mjs                # cases 1–10
 *   node qa/adminOps2Sql.mjs --prove-fail   # case 11: four mutations, each must go red
 *
 * QA_PG_DIR / QA_PG_PORT pick the cluster (qa/migrationFlight/lib.mjs).
 *
 * Acts the way PostgREST does: `set local role authenticated` (or anon, or
 * service_role) with `request.jwt.claims`. --prove-fail edits the migration ON
 * DISK from bytes held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261214200100_admin_ops_2.sql';
const DB = 'adminops2';
const SELF = fileURLToPath(import.meta.url);
const arg = (k) => process.argv.find(a => a.startsWith(`--${k}`));

// ── case 11: prove-fail ──────────────────────────────────────────────────────
if (arg('prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: 'admin_user_action_begin without its admin_assert',
      from: /(create or replace function public\.admin_user_action_begin[\s\S]*?)perform public\.admin_assert\('write'\);/, to: '$1' },
    { name: 'site_notice() returns updated_by (the anon surface widened)',
      from: "'link_url', n.link_url, 'link_label', n.link_label, 'ends_at', n.ends_at)", to: "'link_url', n.link_url, 'link_label', n.link_label, 'ends_at', n.ends_at, 'updated_by', n.updated_by)" },
    { name: 'the finish replay index removed',
      from: /create unique index if not exists admin_audit_log_finish_once[\s\S]*?;\n/, to: '' },
    { name: 'the orphan predicate widened (no events check)',
      from: "and not exists (select 1 from public.events e where e.id::text = (storage.foldername(o.name))[1])", to: '' },
  ];
  let allRed = true;
  try {
    for (const m of mutants) {
      const mutated = typeof m.from === 'string' ? text.split(m.from).join(m.to) : text.replace(m.from, m.to);
      if (mutated === text) { console.log(`✗ mutation "${m.name}" did not apply`); allRed = false; continue; }
      writeFileSync(file, mutated);
      const r = spawnSync('node', [SELF], { encoding: 'utf8', maxBuffer: 1 << 26, env: process.env });
      writeFileSync(file, orig);
      const red = r.status !== 0;
      allRed &&= red;
      const why = (r.stdout.split('\n').filter(l => l.startsWith('✗')).slice(0, 3).join(' | ')) || r.stderr.slice(0, 200);
      console.log(`${red ? '✓' : '✗'} mutant "${m.name}" → ${red ? 'RED' : 'still green'}  — ${why.slice(0, 400)}`);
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
function sh(sql, who, { aal = null } = {}) {
  let role = '';
  if (who === 'anon') role = `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`;
  else if (who === 'service') role = `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';`;
  else if (who) role = `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated', ...(aal ? { aal } : {}) })}';`;
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin; ${role} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  const err = (r.stderr.match(/ERROR:\s*([^\n]*)/) || [])[1];
  return r.status === 0 ? { ok: true, out: r.stdout.trim() } : { ok: false, err: err || r.stderr };
}
const J = (r) => { if (!r.ok) throw new Error(r.err); return JSON.parse(r.out || 'null'); };
const call = (who, fn, args = '', opts) => sh(`select public.${fn}(${args})`, who, opts);
const callJ = (who, fn, args = '', opts) => J(call(who, fn, args, opts));
const lit = (v) => v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`;
// A call's SQLSTATE and message (psql's verbose error line: "ERROR:  42501: admin only").
const sqlState = (who, expr, opts) => {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${who === 'service' ? `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';` : who === 'anon' ? `set local role anon;` : `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated', ...(opts?.aal ? { aal: opts.aal } : {}) })}';`} select ${expr}; commit;`, encoding: 'utf8' });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1], err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr };
};

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';   // admin (the actor)
const A2 = 'aaaaaaaa-0000-4000-8000-0000000000a2';  // a second admin (a refused target)
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';   // customer, deleted in case 5
const C = 'cccccccc-0000-4000-8000-00000000000c';   // customer with an active PAID purchase
const D = 'dddddddd-0000-4000-8000-00000000000d';   // customer, already banned
const P = 'eeeeeeee-0000-4000-8000-00000000000e';   // plain customer (ban/unban round trip)
const EB1 = '11111111-1111-4111-8111-111111111111';
const EB2 = '11111111-1111-4111-8111-111111111112';
const EC = '33333333-3333-4333-8333-333333333333';
const EP = '55555555-5555-4555-8555-555555555555';
const ORPH = '99999999-9999-4999-8999-999999999999'; // a folder that is no event
const NOBODY = 'ffffffff-0000-4000-8000-0000000000ff';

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

q(`insert into auth.users (id, email, created_at, last_sign_in_at, email_confirmed_at, banned_until) values
   ('${A}', 'admin@x.test', now() - interval '90 days', now() - interval '1 hour', now(), null),
   ('${A2}', 'admin2@x.test', now() - interval '80 days', null, now(), null),
   ('${B}', 'Host@X.test', now() - interval '30 days', now() - interval '2 days', now(), null),
   ('${C}', 'paid@x.test', now() - interval '20 days', now() - interval '3 days', now(), null),
   ('${D}', 'banned@x.test', now() - interval '10 days', null, null, now() + interval '100 years'),
   ('${P}', 'plain@x.test', now() - interval '5 days', null, null, null)`);
q(`update public.profiles set role = 'admin' where id in ('${A}', '${A2}')`);
q(`insert into public.events (id, user_id, name, type, date) values
   ('${EB1}', '${B}', 'החתונה של דנה', 'חתונה', '2027-03-01'),
   ('${EB2}', '${B}', 'חינה', 'חינה', '2027-02-20'),
   ('${EC}', '${C}', 'בר מצווה', 'בר מצווה', null),
   ('${EP}', '${P}', 'ברית', 'ברית', null)`);
q(`insert into public.rsvp_responses (event_id, guest_name, attending) values ('${EB1}', 'אורח', true), ('${EB1}', 'אורחת', false), ('${EC}', 'x', true)`);
q(`insert into public.gifts (event_id, donor_name, amount) values ('${EB1}', 'דוד', 10000)`);
q(`insert into public.guest_submissions (event_id, name) values ('${EB2}', 'רות')`);
q(`insert into public.collab_guests (id, event_id, name) values (gen_random_uuid(), '${EB1}', 'שירה')`);
q(`insert into public.feedback (user_id, message, contact) values ('${B}', 'משוב של דנה', '050-1234567'), ('${C}', 'משוב אחר', null)`);
q(`insert into public.error_reports (user_id, message) values ('${B}', 'TypeError x')`);
q(`insert into public.ai_event_bonus (event_id, extra, note) values ('${EB1}', 5, 'x'), ('${EC}', 2, 'y')`);
q(`insert into public.guest_write_throttle (kind, event_id) values ('rsvp', '${EB1}'), ('rsvp', '${EC}')`);
q(`insert into public.admin_notes (target_type, target_id, body) values ('user', '${B}', 'בקשת מחיקה'), ('event', '${EB2}', 'n'), ('user', '${C}', 'stays')`);
q(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed, expires_at) values
   ('${B}', '${EB1}', 'pro', 'active', true, null),
   ('${B}', null, 'pro', 'active', false, now() - interval '1 day'),
   ('${C}', '${EC}', 'pro', 'active', false, null)`);
q(`insert into storage.buckets (id, name, public) values ('event-site', 'event-site', true), ('event-album', 'event-album', true), ('vendor-files', 'vendor-files', false), ('other', 'other', false) on conflict do nothing`);
q(`insert into storage.objects (bucket_id, name, metadata, created_at) values
   ('event-site', '${EB1}/a.jpg', '{"size":"1000"}', now() - interval '3 days'),
   ('event-album', '${EB1}/tok/b.jpg', '{"size":"2000"}', now() - interval '3 days'),
   ('vendor-files', '${EB2}/v1/c.pdf', '{"size":"3000"}', now() - interval '3 days'),
   ('other', '${EB1}/not-ours.txt', '{"size":"1"}', now() - interval '3 days'),
   ('event-site', '${EC}/c.jpg', '{"size":"500"}', now() - interval '3 days'),
   ('event-site', '${ORPH}/old1.jpg', '{"size":"700"}', now() - interval '120 days'),
   ('event-site', '${ORPH}/old2.jpg', '{"size":"300"}', now() - interval '120 days'),
   ('event-album', 'zz-not-an-event/x.jpg', '{"size":"50"}', now() - interval '2 days'),
   ('event-site', '${ORPH}/fresh.jpg', '{"size":"9"}', now() - interval '2 hours'),
   ('event-site', 'root-file.jpg', '{"size":"9"}', now() - interval '9 days')`);

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 1. grants: who may call what');
const NEW_AUTH = ['admin_site_notice', 'admin_set_site_notice', 'admin_user_action_begin', 'admin_health',
  'admin_list_templates', 'admin_save_template', 'admin_delete_template', 'admin_list_admins'];
const SERVICE_ONLY = ['admin_user_action_finish', 'admin_storage_paths_for_user', 'admin_orphan_storage_paths'];
const fns = JSON.parse(q(`select json_agg(json_build_object('name', p.proname, 'types', oidvectortypes(p.proargtypes),
     'secdef', p.prosecdef, 'config', p.proconfig, 'src', p.prosrc,
     'anon', has_function_privilege('anon', p.oid, 'execute'),
     'auth', has_function_privilege('authenticated', p.oid, 'execute'),
     'svc', has_function_privilege('service_role', p.oid, 'execute'),
     'pub', exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0)))
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = any (array[${[...NEW_AUTH, ...SERVICE_ONLY, 'site_notice'].map(lit).join(',')}])`));
const by = Object.fromEntries(fns.map(f => [f.name, f]));
pass('all 12 functions exist', [...NEW_AUTH, ...SERVICE_ONLY, 'site_notice'].every(n => by[n]), [...NEW_AUTH, ...SERVICE_ONLY, 'site_notice'].filter(n => !by[n]).join(', '));
pass('each is SECURITY DEFINER with search_path = public, pg_temp',
  fns.every(f => f.secdef && (f.config || []).includes('search_path=public, pg_temp')), fns.filter(f => !f.secdef || !(f.config || []).includes('search_path=public, pg_temp')).map(f => f.name).join(', '));
pass('PUBLIC holds EXECUTE on none', fns.every(f => !f.pub), fns.filter(f => f.pub).map(f => f.name).join(', '));
pass('anon holds EXECUTE only on site_notice()', fns.filter(f => f.anon).map(f => f.name).join(',') === 'site_notice', fns.filter(f => f.anon).map(f => f.name).join(','));
pass('the admin functions: authenticated yes, and admin_assert( first in the body',
  NEW_AUTH.every(n => by[n].auth && /^\s*(declare[\s\S]*?)?begin\s+perform public\.admin_assert\('(read|write)'\);/.test(by[n].src)),
  NEW_AUTH.filter(n => !(by[n].auth && /^\s*(declare[\s\S]*?)?begin\s+perform public\.admin_assert\('(read|write)'\);/.test(by[n].src))).join(', '));
pass('the service-role functions: service_role yes, authenticated no',
  SERVICE_ONLY.every(n => by[n].svc && !by[n].auth && !by[n].anon), SERVICE_ONLY.map(n => `${n}:svc=${by[n].svc},auth=${by[n].auth}`).join(' '));
pass('begin is not granted to service_role', by.admin_user_action_begin.svc === false, String(by.admin_user_action_begin.svc));
const plainRefused = [];
for (const n of NEW_AUTH) {
  const args = by[n].types ? by[n].types.split(', ').map(t => `null::${t}`).join(', ') : '';
  const r = sqlState(P, `public.${n}(${args})`);
  if (r.ok || r.state !== '42501' || !/admin only/.test(r.err)) plainRefused.push(`${n}: ${r.ok ? 'ALLOWED' : r.state + ' ' + r.err}`);
}
pass('a plain customer gets 42501 "admin only" from each admin function', plainRefused.length === 0, plainRefused.join(' | '));
const anonRefused = NEW_AUTH.filter(n => sh(`select public.${n}(${by[n].types ? by[n].types.split(', ').map(t => `null::${t}`).join(', ') : ''})`, 'anon').ok);
pass('anon reaches none of them', anonRefused.length === 0, anonRefused.join(', '));
const svcBegin = sqlState('service', `public.admin_user_action_begin('ban', '${P}'::uuid, 'plain@x.test', null)`);
pass('begin under the service role is refused with 42501', !svcBegin.ok && svcBegin.state === '42501', `${svcBegin.state} ${svcBegin.err}`);
const authFinish = sqlState(A, `public.admin_user_action_finish(1, true, null)`);
pass('finish as an authenticated admin is refused (permission denied)', !authFinish.ok && /permission denied/.test(authFinish.err), authFinish.err);
const authPaths = [sqlState(A, `public.admin_storage_paths_for_user('${B}')`), sqlState(A, `public.admin_orphan_storage_paths()`)];
pass('the path functions as an authenticated admin are refused', authPaths.every(r => !r.ok && /permission denied/.test(r.err)), authPaths.map(r => r.err).join(' | '));

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 2. MFA: a verified factor and an aal1 session');
q(`insert into auth.mfa_factors (user_id, status) values ('${A}', 'verified')`);
const mBegin = sqlState(A, `public.admin_user_action_begin('ban', '${P}'::uuid, 'plain@x.test', null)`, { aal: 'aal1' });
const mNotice = sqlState(A, `public.admin_set_site_notice('{}'::jsonb, 0)`, { aal: 'aal1' });
pass('aal1 with a verified factor: begin refused "mfa required"', !mBegin.ok && mBegin.state === '42501' && /mfa required/.test(mBegin.err), mBegin.err);
pass('aal1 with a verified factor: admin_set_site_notice refused "mfa required"', !mNotice.ok && /mfa required/.test(mNotice.err), mNotice.err);
const aal2 = sh(`select public.admin_site_notice()`, A, { aal: 'aal2' });
pass('aal2: allowed', aal2.ok, aal2.err);
const mfaAdmins = callJ(A, 'admin_list_admins', '', { aal: 'aal2' });
console.log('\n— 10. admin_list_admins returns mfa_enrolled');
pass('admin_list_admins: mfa_enrolled true for the enrolled admin, false for the other',
  mfaAdmins.find(a => a.id === A)?.mfa_enrolled === true && mfaAdmins.find(a => a.id === A2)?.mfa_enrolled === false, JSON.stringify(mfaAdmins.map(a => [a.email, a.mfa_enrolled])));
pass('— and keeps every key it had', ['id', 'email', 'full_name', 'created_at', 'last_sign_in_at', 'is_me', 'mfa_enrolled'].every(k => k in mfaAdmins[0]), Object.keys(mfaAdmins[0]).join(','));
q(`delete from auth.mfa_factors where user_id = '${A}'`);

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 3. begin refusals');
const begin = (who, action, user, email, note = null) => sqlState(who, `public.admin_user_action_begin(${lit(action)}, ${user ? `'${user}'::uuid` : 'null'}, ${lit(email)}, ${lit(note)})`);
const refusals = [
  ['self', begin(A, 'ban', A, 'admin@x.test'), '22023', /החשבון שלכם/],
  ['an admin target', begin(A, 'delete', A2, 'admin2@x.test'), '22023', /מנהל/],
  ['an unknown uuid', begin(A, 'ban', NOBODY, 'x@x.test'), 'P0002', /not found/],
  ['an email mismatch', begin(A, 'ban', P, 'other@x.test'), '22023', /לא תואם/],
  ['a missing email', begin(A, 'ban', P, null), '22023', /לא תואם/],
  ['ban when already banned', begin(A, 'ban', D, 'banned@x.test'), '22023', /כבר חסום/],
  ['unban when not banned', begin(A, 'unban', P, 'plain@x.test'), '22023', /לא חסום/],
  ['delete with an active paid purchase', begin(A, 'delete', C, 'paid@x.test'), '22023', /רכישה פעילה/],
  ['cleanup with a user', begin(A, 'cleanup_orphans', P, null), '22023', /לא שייך/],
  ['an unknown action', begin(A, 'nuke', P, 'plain@x.test'), '22023', /לא מוכרת/],
  ['a user action with no user', begin(A, 'ban', null, 'plain@x.test'), '22023', /חסר/],
];
for (const [name, r, state, re] of refusals) pass(`refused: ${name} (${state})`, !r.ok && r.state === state && re.test(r.err), r.ok ? 'ALLOWED' : `${r.state} ${r.err}`);
pass('no audit row was written by any refusal', +q(`select count(*) from public.admin_audit_log`) === 0, q(`select string_agg(action, ',') from public.admin_audit_log`));
// Allowed: a manual comp and an expired paid row do not block delete (B has both).
const caseEmail = begin(A, 'unban', D, '  BANNED@x.TEST ');
pass('the email check is case- and space-insensitive (unban of the banned customer)', caseEmail.ok, caseEmail.err);

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 4. begin writes one row; finish copies the actor, once');
q(`delete from public.admin_audit_log`);
const b1 = callJ(A, 'admin_user_action_begin', `'ban', '${P}', 'plain@x.test', 'בדיקה'`);
const row1 = JSON.parse(q(`select row_to_json(a) from public.admin_audit_log a where id = ${b1.audit_id}`));
pass('begin returns {audit_id, email, event_ids, feedback_ids}', b1.audit_id && b1.email === 'plain@x.test' && JSON.stringify(b1.event_ids) === JSON.stringify([EP]) && Array.isArray(b1.feedback_ids), JSON.stringify(b1));
pass('one row: user.ban, target user, actor A, the note, after null', +q(`select count(*) from public.admin_audit_log`) === 1 &&
  row1.action === 'user.ban' && row1.target_type === 'user' && row1.target_id === P && row1.actor === A && row1.actor_email === 'admin@x.test' && row1.note === 'בדיקה' && row1.after === null, JSON.stringify(row1).slice(0, 300));
pass('before = {email, role, banned_until, created_at, events, counts, feedback_count, feedback_ids}',
  JSON.stringify(Object.keys(row1.before).sort()) === JSON.stringify(['banned_until', 'counts', 'created_at', 'email', 'events', 'feedback_count', 'feedback_ids', 'role']) &&
  row1.before.events[0]?.name === 'ברית' && row1.before.counts.events === 1 && row1.before.role === 'user', JSON.stringify(row1.before));
const fin1 = J(sh(`select public.admin_user_action_finish(${b1.audit_id}, true, '{"files_removed": 0}')`, 'service'));
const done1 = JSON.parse(q(`select row_to_json(a) from public.admin_audit_log a where id = ${fin1.audit_id}`));
pass('finish (service role) writes user.ban.done with the begin row\'s actor and target',
  done1.action === 'user.ban.done' && done1.actor === A && done1.actor_email === 'admin@x.test' && done1.target_id === P && done1.after.of === b1.audit_id && done1.after.ok === true, JSON.stringify(done1).slice(0, 300));
const fin1again = J(sh(`select public.admin_user_action_finish(${b1.audit_id}, true, null)`, 'service'));
pass('a second finish of the same begin row → {conflict: true}, no new row', fin1again.conflict === true && +q(`select count(*) from public.admin_audit_log where action like 'user.ban.%'`) === 1, JSON.stringify(fin1again));
const b2 = callJ(A, 'admin_user_action_begin', `'ban', '${P}', 'plain@x.test', null`);
const failed = J(sh(`select public.admin_user_action_finish(${b2.audit_id}, false, '{"error": "${'x'.repeat(400)}"}')`, 'service'));
const failedRow = JSON.parse(q(`select row_to_json(a) from public.admin_audit_log a where id = ${failed.audit_id}`));
pass('a failed action writes user.ban.failed with the error cut to 300', failedRow.action === 'user.ban.failed' && failedRow.after.ok === false && failedRow.after.error.length === 300, failedRow.action);
q(`update public.admin_audit_log set at = now() - interval '16 minutes' where id = ${b2.audit_id}`);
const b3 = callJ(A, 'admin_user_action_begin', `'ban', '${P}', 'plain@x.test', null`);
q(`update public.admin_audit_log set at = now() - interval '16 minutes' where id = ${b3.audit_id}`);
const stale = sqlState('service', `public.admin_user_action_finish(${b3.audit_id}, true, null)`);
pass('finish of a begin row older than 15 minutes → 22023', !stale.ok && stale.state === '22023', `${stale.state} ${stale.err}`);
const nb = callJ(A, 'admin_set_site_notice', `'{"message": "x"}', 0`);
const wrong = sqlState('service', `public.admin_user_action_finish(${nb.audit_id}, true, null)`);
pass('finish of a row that is not a begin action (notice.set) → 22023', !wrong.ok && wrong.state === '22023', `${wrong.state} ${wrong.err}`);
const missing = sqlState('service', `public.admin_user_action_finish(999999, true, null)`);
pass('finish of a missing row → 22023', !missing.ok && missing.state === '22023', `${missing.state} ${missing.err}`);
// Unban of D with the done row.
const ub = callJ(A, 'admin_user_action_begin', `'unban', '${D}', 'banned@x.test', null`);
pass('unban begin writes user.unban', q(`select action from public.admin_audit_log where id = ${ub.audit_id}`) === 'user.unban');
const co = callJ(A, 'admin_user_action_begin', `'cleanup_orphans', null, null, null`);
const coRow = JSON.parse(q(`select row_to_json(a) from public.admin_audit_log a where id = ${co.audit_id}`));
pass('cleanup begin writes storage.cleanup_orphans with {objects, bytes}', coRow.action === 'storage.cleanup_orphans' && coRow.target_type === 'storage' && coRow.target_id === null &&
  coRow.before.objects === 3 && coRow.before.bytes === 1050, JSON.stringify(coRow.before));

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 6. the path functions');
const paths = J(sh(`select coalesce(json_agg(json_build_object('b', bucket_id, 'n', name) order by bucket_id, name), '[]') from public.admin_storage_paths_for_user('${B}')`, 'service'));
pass('the user\'s paths: his three objects across the three buckets, nothing from another bucket or user',
  JSON.stringify(paths) === JSON.stringify([{ b: 'event-album', n: `${EB1}/tok/b.jpg` }, { b: 'event-site', n: `${EB1}/a.jpg` }, { b: 'vendor-files', n: `${EB2}/v1/c.pdf` }]), JSON.stringify(paths));
const orphans = J(sh(`select coalesce(json_agg(name order by name), '[]') from public.admin_orphan_storage_paths()`, 'service'));
pass('orphans: only folders that are no event, older than 24 h (no live event, no fresh file, no root file)',
  JSON.stringify(orphans) === JSON.stringify([`${ORPH}/old1.jpg`, `${ORPH}/old2.jpg`, 'zz-not-an-event/x.jpg']), JSON.stringify(orphans));

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 5. delete: begin, the account removed, finish');
const bd = callJ(A, 'admin_user_action_begin', `'delete', '${B}', 'host@x.test', 'בקשת לקוח'`);
const bdRow = JSON.parse(q(`select row_to_json(a) from public.admin_audit_log a where id = ${bd.audit_id}`));
pass('delete is allowed with a manual comp and an expired paid row', !!bd.audit_id);
pass('delete before: 2 events with names and dates, rsvp 2, files 3, 1 feedback id',
  bdRow.before.counts.events === 2 && bdRow.before.counts.rsvp === 2 && bdRow.before.counts.files === 3 && bdRow.before.feedback_count === 1 &&
  bdRow.before.events.every(e => e.id && e.name && 'date' in e), JSON.stringify(bdRow.before).slice(0, 300));
pass('no guest data in the snapshot', !/אורח|דוד|רות|שירה/.test(JSON.stringify(bdRow.before)), JSON.stringify(bdRow.before).slice(0, 200));
// What the edge function does: the files first (through the Storage API), then auth.admin.deleteUser.
q(`delete from storage.objects where bucket_id in ('event-site', 'event-album', 'vendor-files') and (storage.foldername(name))[1] in ('${EB1}', '${EB2}')`);
q(`delete from auth.users where id = '${B}'`);
J(sh(`select public.admin_user_action_finish(${bd.audit_id}, true, '{"files_removed": 3}')`, 'service'));
const left = JSON.parse(q(`select json_build_object(
  'profiles', (select count(*) from public.profiles where id = '${B}'),
  'events', (select count(*) from public.events where user_id = '${B}' or id in ('${EB1}', '${EB2}')),
  'rsvp', (select count(*) from public.rsvp_responses where event_id in ('${EB1}', '${EB2}')),
  'gifts', (select count(*) from public.gifts where event_id in ('${EB1}', '${EB2}')),
  'gs', (select count(*) from public.guest_submissions where event_id in ('${EB1}', '${EB2}')),
  'cg', (select count(*) from public.collab_guests where event_id in ('${EB1}', '${EB2}')),
  'subs', (select count(*) from public.subscriptions where user_id is null and plan = 'pro' and event_id is null),
  'errors_null', (select count(*) from public.error_reports where user_id is null and message = 'TypeError x'),
  'feedback_b', (select count(*) from public.feedback where message = 'משוב של דנה'),
  'feedback_c', (select count(*) from public.feedback where user_id = '${C}'),
  'notes_b', (select count(*) from public.admin_notes where target_id in ('${B}', '${EB2}')),
  'notes_c', (select count(*) from public.admin_notes where target_id = '${C}'),
  'bonus_b', (select count(*) from public.ai_event_bonus where event_id = '${EB1}'),
  'bonus_c', (select count(*) from public.ai_event_bonus where event_id = '${EC}'),
  'thr_b', (select count(*) from public.guest_write_throttle where event_id = '${EB1}'),
  'thr_c', (select count(*) from public.guest_write_throttle where event_id = '${EC}'),
  'audit', (select count(*) from public.admin_audit_log where target_id = '${B}'))`));
pass('profiles, events and every guest table: gone', left.profiles === 0 && left.events === 0 && left.rsvp === 0 && left.gifts === 0 && left.gs === 0 && left.cg === 0, JSON.stringify(left));
pass('purchases stay with NULL links; error_reports stay with NULL user_id', left.subs === 2 && left.errors_null === 1, JSON.stringify(left));
pass('his feedback is deleted; another customer\'s is not', left.feedback_b === 0 && left.feedback_c === 1, JSON.stringify(left));
pass('admin_notes, ai_event_bonus, guest_write_throttle for him: gone; for others: kept',
  left.notes_b === 0 && left.notes_c === 1 && left.bonus_b === 0 && left.bonus_c === 1 && left.thr_b === 0 && left.thr_c === 1, JSON.stringify(left));
pass('the audit rows remain (begin + done)', left.audit === 2, String(left.audit));
// A forged "ok" for an account that still exists cleans nothing.
const bp = callJ(A, 'admin_user_action_begin', `'delete', '${P}', 'plain@x.test', null`);
q(`insert into public.admin_notes (target_type, target_id, body) values ('user', '${P}', 'keep') on conflict do nothing`);
J(sh(`select public.admin_user_action_finish(${bp.audit_id}, true, null)`, 'service'));
pass('finish ok for an account that still exists deletes none of its rows', +q(`select count(*) from public.admin_notes where target_id = '${P}'`) === 1);

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 7. the site notice');
const resetNotice = () => q(`update public.site_notice set active = false, kind = 'info', message = '', link_url = null, link_label = null, starts_at = null, ends_at = null where id = 1`);
resetNotice();
const anonNotice = () => J(sh(`select public.site_notice()`, 'anon'));
pass('anon: NULL while inactive', anonNotice() === null);
q(`update public.site_notice set active = true, message = '   ' where id = 1`);
pass('anon: NULL when the message is blank', anonNotice() === null);
q(`update public.site_notice set message = 'עבודות תחזוקה הלילה', starts_at = now() + interval '1 hour' where id = 1`);
pass('anon: NULL before starts_at', anonNotice() === null);
q(`update public.site_notice set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = 1`);
pass('anon: NULL after ends_at', anonNotice() === null);
q(`update public.site_notice set ends_at = now() + interval '1 hour', updated_by = '${A}' where id = 1`);
const shown = anonNotice();
pass('anon: inside the window, exactly the public keys', JSON.stringify(Object.keys(shown || {}).sort()) === JSON.stringify(['ends_at', 'kind', 'link_label', 'link_url', 'message', 'version']), JSON.stringify(shown));
pass('— never updated_by (nor the admin id anywhere)', shown && !('updated_by' in shown) && !JSON.stringify(shown).includes(A), JSON.stringify(shown));
pass('authenticated customers read the same', JSON.stringify(J(sh(`select public.site_notice()`, P))) === JSON.stringify(shown));
resetNotice();
const n0 = callJ(A, 'admin_site_notice');
pass('admin_site_notice: the full row + shown_now', 'version' in n0 && 'updated_by' in n0 && n0.shown_now === false, JSON.stringify(n0));
const notice = (p, v) => sqlState(A, `public.admin_set_site_notice(${lit(JSON.stringify(p))}::jsonb, ${v})`);
const bad = [
  ['an unknown key', notice({ message: 'x', html: '<b>' }, n0.version), /לא מוכר/],
  ['241 characters', notice({ message: 'א'.repeat(241) }, n0.version), /240/],
  ['a link off the site', notice({ link_url: 'https://evil.example/' }, n0.version), /קישור/],
  ['a look-alike domain', notice({ link_url: 'https://plan.unica-events.co.il.evil.com/' }, n0.version), /קישור/],
  ['end before start', notice({ starts_at: '2027-01-02T10:00:00+02:00', ends_at: '2027-01-02T09:00:00+02:00' }, n0.version), /אחרי/],
  ['end equal to start', notice({ starts_at: '2027-01-02T10:00:00+02:00', ends_at: '2027-01-02T10:00:00+02:00' }, n0.version), /אחרי/],
  ['a bad date', notice({ starts_at: 'מחר' }, n0.version), /תאריך/],
  ['a bad kind', notice({ kind: 'alert' }, n0.version), /סוג/],
  ['active with no text', notice({ active: true, message: ' ' }, n0.version), /טקסט/],
];
for (const [name, r, re] of bad) pass(`admin_set_site_notice refuses ${name} (22023)`, !r.ok && r.state === '22023' && re.test(r.err), r.ok ? 'ALLOWED' : `${r.state} ${r.err}`);
const auditBefore = +q(`select count(*) from public.admin_audit_log where action = 'notice.set'`);
const saved = callJ(A, 'admin_set_site_notice', `'{"active": true, "kind": "maintenance", "message": "  עבודות הלילה  ", "link_url": "mailto:plansupport@unica-events.co.il", "link_label": "תמיכה"}', ${n0.version}`);
pass('a save: trimmed, the version bumps, updated_by = the admin, shown_now', saved.conflict === false && saved.notice.message === 'עבודות הלילה' && saved.notice.version === n0.version + 1 && saved.notice.updated_by === A && saved.notice.shown_now === true, JSON.stringify(saved).slice(0, 300));
pass('one notice.set audit row with before and after', +q(`select count(*) from public.admin_audit_log where action = 'notice.set'`) === auditBefore + 1 &&
  q(`select (before ->> 'active') || '|' || (after ->> 'active') || '|' || (after ->> 'kind') from public.admin_audit_log where id = ${saved.audit_id}`) === 'false|true|maintenance');
const stale2 = callJ(A, 'admin_set_site_notice', `'{"active": false}', ${n0.version}`);
pass('a stale version → {conflict: true}, nothing written', stale2.conflict === true && callJ(A, 'admin_site_notice').active === true, JSON.stringify(stale2));
const undo = callJ(A, 'admin_set_site_notice', `${lit(JSON.stringify({ active: false, kind: 'info', message: '', link_url: null, link_label: null, starts_at: null, ends_at: null }))}, ${saved.notice.version}`);
pass('undo = re-saving the before snapshot with the new version', undo.conflict === false && undo.notice.active === false && anonNotice() === null, JSON.stringify(undo).slice(0, 200));
const labelNoUrl = callJ(A, 'admin_set_site_notice', `'{"link_label": "x"}', ${undo.notice.version}`);
pass('a label without a link is dropped', labelNoUrl.notice.link_label === null);
const direct = [['site_notice', 'anon'], ['site_notice', A], ['site_notice', P], ['system_heartbeat', 'anon'], ['system_heartbeat', A], ['system_heartbeat', P]]
  .map(([t, who]) => [t, who, sh(`select count(*) from public.${t}`, who)]);
pass('direct select on site_notice / system_heartbeat: denied to anon, customers and the admin', direct.every(([, , r]) => !r.ok && /permission denied/.test(r.err)), direct.filter(([, , r]) => r.ok).map(([t, w]) => `${t}/${w}`).join(', '));
const svcHb = sh(`insert into public.system_heartbeat (key, ok, detail) values ('probe', true, '{}') on conflict (key) do update set ok = excluded.ok, at = now() returning key`, 'service');
pass('the service role can upsert a heartbeat (what purge-event-photos does)', svcHb.ok && svcHb.out === 'probe', svcHb.err);
q(`delete from public.system_heartbeat where key = 'probe'`);

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 8. admin_health');
const h0 = callJ(A, 'admin_health');
pass('no heartbeat, no pg_cron, no pg_net: every key present, those values null, no error',
  ['purge', 'storage', 'orphans', 'db_bytes', 'accounts', 'notice', 'generated_at'].every(k => k in h0) &&
  h0.purge.heartbeat === null && h0.purge.cron_last === null && h0.purge.http === null, JSON.stringify(h0.purge));
pass('storage per bucket (the three + other) and the orphans line', Array.isArray(h0.storage) && h0.storage.find(s => s.bucket === 'event-site')?.objects >= 4 &&
  h0.orphans.objects === 3 && h0.orphans.folders === 2 && h0.orphans.bytes === 1050, JSON.stringify({ s: h0.storage, o: h0.orphans }));
pass('db_bytes is a number; accounts counts unconfirmed > 48 h among customers only', h0.db_bytes > 0 && h0.accounts.unconfirmed_48h === 2 && !!h0.accounts.last_customer_sign_in, JSON.stringify(h0.accounts));
pass('notice: not active', h0.notice.active_now === false, JSON.stringify(h0.notice));
q(`create schema if not exists cron; create table if not exists cron.job (jobid bigint primary key, jobname text);
   create table if not exists cron.job_run_details (runid bigint, jobid bigint, start_time timestamptz, status text);
   insert into cron.job values (1, 'purge-event-photos'), (2, 'other') on conflict do nothing;
   insert into cron.job_run_details values (1, 1, now() - interval '25 hours', 'succeeded'), (2, 1, now() - interval '1 hour', 'succeeded'), (3, 2, now() - interval '3 hours', 'succeeded');
   create schema if not exists net;
   create table if not exists net._http_response (id bigint, status_code integer, content_type text, headers jsonb, content text, timed_out boolean, error_msg text, created timestamptz not null default now());
   insert into net._http_response (id, status_code, created, timed_out, error_msg) values
     (1, 200, now() - interval '25 hours' + interval '30 seconds', false, null),
     (2, 500, now() - interval '1 hour' + interval '20 seconds', false, null),
     (3, 200, now() - interval '3 hours' + interval '5 seconds', false, null),
     (4, null, now() - interval '1 hour' + interval '15 minutes', true, null)`);
q(`insert into public.system_heartbeat (key, ok, at, detail) values ('photo_purge', true, now() - interval '25 hours', '{"files_removed": 4}')`);
const h1 = callJ(A, 'admin_health');
pass('with a heartbeat: {ok, at, detail}', h1.purge.heartbeat?.ok === true && h1.purge.heartbeat.detail.files_removed === 4, JSON.stringify(h1.purge.heartbeat));
pass('cron_last is the purge job\'s last run, not another job\'s', h1.purge.cron_last?.status === 'succeeded' && new Date(h1.purge.cron_last.at) > new Date(Date.now() - 2 * 3600e3), JSON.stringify(h1.purge.cron_last));
pass('http: only answers within 10 minutes after a purge run, newest first',
  JSON.stringify(h1.purge.http.map(x => x.status_code)) === JSON.stringify([500, 200]), JSON.stringify(h1.purge.http));
q(`drop schema cron cascade; drop schema net cascade`);
const h2 = callJ(A, 'admin_health');
pass('— and degrades back to null once they are gone', h2.purge.cron_last === null && h2.purge.http === null && h2.purge.heartbeat?.ok === true);

// ═════════════════════════════════════════════════════════════════════════════
console.log('\n— 9. templates');
const tCount0 = +q(`select count(*) from public.admin_audit_log where action like 'template.%'`);
const t1 = callJ(A, 'admin_save_template', `'{"name": "  חתונה בגן ", "type": "חתונה", "icon": "💍", "description": "x", "sort_order": 2, "is_active": true}', null`);
pass('save inserts: trimmed, returns the row and an audit id', t1.conflict === false && t1.template.name === 'חתונה בגן' && t1.template.sort_order === 2 && t1.audit_id, JSON.stringify(t1).slice(0, 200));
const t2 = callJ(A, 'admin_save_template', `'{"id": "${t1.template.id}", "is_active": false}', ${lit(t1.template.updated_at)}`);
pass('save updates only the keys given (the toggle)', t2.conflict === false && t2.template.is_active === false && t2.template.name === 'חתונה בגן' && t2.template.updated_at !== t1.template.updated_at, JSON.stringify(t2).slice(0, 200));
const t3 = callJ(A, 'admin_save_template', `'{"id": "${t1.template.id}", "name": "x"}', ${lit(t1.template.updated_at)}`);
pass('a stale updated_at → {conflict: true}, nothing written', t3.conflict === true && callJ(A, 'admin_list_templates')[0].name === 'חתונה בגן', JSON.stringify(t3));
const tBad = [
  ['an empty name', `'{"name": "  "}'`], ['an 81-character name', `'{"name": "${'א'.repeat(81)}"}'`],
  ['a 301-character description', `'{"name": "a", "description": "${'א'.repeat(301)}"}'`],
  ['sort_order 10000', `'{"name": "a", "sort_order": 10000}'`], ['sort_order -1', `'{"name": "a", "sort_order": -1}'`],
  ['sort_order 1.5', `'{"name": "a", "sort_order": 1.5}'`], ['a 5-character icon', `'{"name": "a", "icon": "abcde"}'`],
  ['an unknown key (payload)', `'{"name": "a", "payload": {}}'`], ['an update without updated_at', `'{"id": "${t1.template.id}", "name": "b"}'`],
];
for (const [name, p] of tBad) { const r = sqlState(A, `public.admin_save_template(${p}::jsonb, null)`); pass(`save refuses ${name} (22023)`, !r.ok && r.state === '22023', r.ok ? 'ALLOWED' : `${r.state} ${r.err}`); }
const tMissing = sqlState(A, `public.admin_save_template('{"id": "${NOBODY}", "name": "a"}'::jsonb, now())`);
pass('save of a missing id → P0002', !tMissing.ok && tMissing.state === 'P0002', `${tMissing.state} ${tMissing.err}`);
const list = callJ(A, 'admin_list_templates');
pass('list: every row, inactive included, the screen\'s columns and no payload', list.length === 1 && list[0].is_active === false &&
  JSON.stringify(Object.keys(list[0]).sort()) === JSON.stringify(['created_at', 'description', 'icon', 'id', 'is_active', 'name', 'sort_order', 'type', 'updated_at']), JSON.stringify(list[0]));
const del = callJ(A, 'admin_delete_template', `'${t1.template.id}'`);
pass('delete removes the row', del.audit_id && callJ(A, 'admin_list_templates').length === 0);
const delRow = JSON.parse(q(`select row_to_json(a) from public.admin_audit_log a where id = ${del.audit_id}`));
pass('— with the row as `before`', delRow.action === 'template.delete' && delRow.before.name === 'חתונה בגן' && delRow.target_type === 'template', JSON.stringify(delRow).slice(0, 200));
pass('one audit row per template write (save, save, delete)', +q(`select count(*) from public.admin_audit_log where action like 'template.%'`) === tCount0 + 3);
const delMissing = sqlState(A, `public.admin_delete_template('${NOBODY}')`);
pass('delete of a missing id → P0002', !delMissing.ok && delMissing.state === 'P0002', `${delMissing.state} ${delMissing.err}`);

// ═════════════════════════════════════════════════════════════════════════════
if (allMigs().includes('20261214200200_advisor_hygiene.sql')) {
  console.log('\n— 12. 20261214200200_advisor_hygiene (applied above with everything after admin_ops_2)');
  const cfg = JSON.parse(q(`select json_object_agg(p.oid::regprocedure::text, coalesce(array_to_string(p.proconfig, ','), '-'))
     from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('collab_is_active', 'hostess_writes_active', 'photo_retention_days', 'photo_retention_today')`));
  pass('the 4 helpers have search_path = public, pg_temp', Object.keys(cfg).length === 4 && Object.values(cfg).every(v => v === 'search_path=public, pg_temp'), JSON.stringify(cfg));
  const hnu = JSON.parse(q(`select json_build_object('anon', has_function_privilege('anon', 'public.handle_new_user()', 'execute'),
     'auth', has_function_privilege('authenticated', 'public.handle_new_user()', 'execute'),
     'pub', exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where p.oid = 'public.handle_new_user()'::regprocedure and x.grantee = 0))`));
  pass('handle_new_user(): no EXECUTE for PUBLIC, anon or authenticated', !hnu.anon && !hnu.auth && !hnu.pub, JSON.stringify(hnu));
  const newUser = 'abababab-0000-4000-8000-0000000000ab';
  q(`insert into auth.users (id, email) values ('${newUser}', 'signup@x.test')`);
  pass('— and a signup still creates the profile (a trigger needs no EXECUTE)', q(`select email from public.profiles where id = '${newUser}'`) === 'signup@x.test');
  const ret = sh(`select public.photo_retention_days(), public.photo_retention_today() is not null`, P);
  pass('the helpers still answer for a signed-in caller', ret.ok, ret.err);
}

// ═════════════════════════════════════════════════════════════════════════════
const failed2 = checks.filter(c => !c).length;
console.log(`\n${failed2 ? `${failed2} FAILED` : 'ALL PASSED'} of ${checks.length}`);
process.exit(failed2 ? 1 : 0);
