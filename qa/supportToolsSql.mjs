/* Support tools — 20261222100200_support_tools (WORKPLAN 195.7b) — on a real
 * PostgreSQL 16: every earlier migration replayed, a few feedback rows put in
 * the OLD shape, then this migration (and everything after it) applied TWICE.
 *
 *   QA_PG_DIR=/tmp/n3support-pg QA_PG_PORT=7231 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/n3support-pg QA_PG_PORT=7231 node qa/supportToolsSql.mjs
 *   … node qa/supportToolsSql.mjs --prove-fail   # each mutation must go red
 *
 * Acts the way PostgREST does: `set local role authenticated|anon|service_role`
 * with `request.jwt.claims`. --prove-fail edits the migration ON DISK from
 * bytes held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';
import { FIXTURES, makeAdminState, IDS } from './fixtures/adminRpc.js';

const NEW = '20261222100200_support_tools.sql';
const DB = 'supporttools';
const SELF = fileURLToPath(import.meta.url);

if (process.argv.includes('--prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: 'admin_rotate_event_link without admin_assert',
      from: /(create or replace function public\.admin_rotate_event_link[\s\S]*?)perform public\.admin_assert\('write'\);/, to: '$1' },
    { name: 'the seen ⇔ status trigger body does nothing',
      from: "  if new.status is distinct from old.status then\n    new.seen := (new.status = 'done');", to: "  if false then\n    new.seen := (new.status = 'done');" },
    { name: 'no per-user ceiling on problem reports',
      from: 'if v_hour >= 5 or v_day >= 20 then', to: 'if false then' },
    { name: 'a report may name somebody else\'s event',
      from: 'from public.events e where e.id = p_event and e.user_id = v_uid and e.deleted_at is null;', to: 'from public.events e where e.id = p_event and e.deleted_at is null;' },
    { name: 'the transfer leaves the event\'s purchases behind',
      from: 'update public.subscriptions set user_id = v_to where id = any (v_subs);', to: '' },
    { name: 'the rotation does not mark tokenRotations',
      from: "'tokenRotations', v_rot || jsonb_build_object(p_key, v_ms),", to: "'tokenRotations', v_rot," },
    { name: 'existing seen rows are not migrated to done',
      from: "update public.feedback set status = 'done', status_at = coalesce(status_at, created_at)\n where seen and status = 'open';", to: '' },
    { name: 'a binned event can be transferred',
      from: "  if e.deleted_at is not null then\n    raise exception 'האירוע בסל המחזור של הלקוח", to: "  if false then\n    raise exception 'האירוע בסל המחזור של הלקוח" },
    { name: 'a binned event\'s link can be replaced',
      from: "  if e.deleted_at is not null then\n    raise exception 'האירוע בסל המחזור, והקישורים", to: "  if false then\n    raise exception 'האירוע בסל המחזור, והקישורים" },
    { name: 'the transfer ignores the recipient\'s event ceiling',
      from: '  if v_n >= c.max_events then\n    raise exception \'בחשבון של הנמען', to: '  if false then\n    raise exception \'בחשבון של הנמען' },
    { name: 'self-delete without the typed word',
      file: '20261230100500_followup_fixes.sql',   // account_delete_begin / event_purchased_records live there since the review of 30.12
      from: "if p_confirm is null or btrim(p_confirm) <> 'מחיקה' then", to: 'if false then' },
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
function roleSql(who) {
  if (who === 'anon') return `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`;
  if (who === 'service') return `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';`;
  return `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated' })}';`;
}
function sh(sql, who) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${roleSql(who)} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1], err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr };
}
const J = (r) => { if (!r.ok) throw new Error(`${r.state} ${r.err}`); return JSON.parse(r.out || 'null'); };
const call = (who, fn, args = '') => sh(`select public.${fn}(${args})`, who);
const callJ = (who, fn, args = '') => J(call(who, fn, args));
const lit = (v) => v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';   // admin
const A2 = 'aaaaaaaa-0000-4000-8000-0000000000a2';  // second admin
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';   // customer (reports, transfer source)
const C = 'cccccccc-0000-4000-8000-00000000000c';   // customer, PAID purchase
const D = 'dddddddd-0000-4000-8000-00000000000d';   // customer, unconfirmed email
const R = 'eeeeeeee-0000-4000-8000-00000000000e';   // transfer recipient
const S = '12121212-0000-4000-8000-000000000012';   // deletes their own account
const EB = '11111111-1111-4111-8111-111111111111';
const EB2 = '11111111-1111-4111-8111-111111111112';
const EC = '33333333-3333-4333-8333-333333333333';
const ES = '55555555-5555-4555-8555-555555555555';
const SUB = '77777777-7777-4777-8777-777777777777';
const EBIN = '88888888-8888-4888-8888-888888888888';   // B's event in the recycle bin (195.7a)
const ES2 = '55555555-5555-4555-8555-555555555556';   // S's second event: S bins it, then deletes the account
const NEWFN = ['submit_problem_report(text,text,text,text,text,text,uuid)', 'problem_report_mail_result(uuid,text,text,text)',
  'admin_list_reports(text,jsonb,integer)', 'admin_set_report_status(uuid[],text,text)',
  'admin_user_action_begin(text,uuid,text,text,text)', 'account_delete_begin(text)', 'admin_user_action_finish(bigint,boolean,jsonb)',
  'admin_rotate_event_link(uuid,text,text)', 'admin_transfer_event(uuid,text,text)', 'admin_event_sync_status(uuid)',
  'admin_event_guests_export(uuid,text)', 'feedback_status_sync()'];

// ── build: the old shape first, then this migration twice ────────────────────
newDb(DB);
const base = applyAll(DB, allMigs().filter(f => f < NEW), { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok).map(r => r.f + ' ' + r.err.slice(0, 300))); process.exit(1); }

q(`insert into auth.users (id, email, created_at, email_confirmed_at) values
   ('${A}', 'admin@x.test', now() - interval '90 days', now()),
   ('${A2}', 'admin2@x.test', now() - interval '80 days', now()),
   ('${B}', 'host@x.test', now() - interval '30 days', now()),
   ('${C}', 'paid@x.test', now() - interval '20 days', now()),
   ('${D}', 'unconfirmed@x.test', now() - interval '3 days', null),
   ('${R}', 'Partner@X.test', now() - interval '2 days', now()),
   ('${S}', 'leaver@x.test', now() - interval '9 days', now())`);
q(`update public.profiles set role = 'admin' where id in ('${A}', '${A2}')`);
q(`insert into public.events (id, user_id, name, type, date, rsvp_token, invite_token, hostess_token, collab_token, payload) values
   ('${EB}', '${B}', 'החתונה של דנה', 'חתונה', '2027-03-01', 'rsvp-old', 'invite-old', 'hostess-old', null,
    jsonb_build_object('localId', 'loc-1', 'updatedAt', 1766400000000, 'albumToken', 'album-old',
      'tokens', jsonb_build_object('rsvp', 'rsvp-old', 'invite', 'invite-old', 'album', 'album-old', 'hostess', 'hostess-old'),
      'guests', jsonb_build_array(jsonb_build_object('id', 'g1', 'name', 'משה', 'count', 2, 'rsvp', 'confirmed', 'phone', '0501234567'),
                                  jsonb_build_object('id', 'g2', 'name', 'רות', 'rsvp', 'pending')),
      'tables', jsonb_build_array(jsonb_build_object('id', 't1', 'name', 'שולחן 1', 'capacity', 10)),
      'seating', jsonb_build_object('g1', 't1'))),
   ('${EB2}', '${B}', 'חינה', 'חינה', null, null, null, null, null, '{}'::jsonb),
   ('${EC}', '${C}', 'בר מצווה', 'בר מצווה', null, null, null, null, null, '{}'::jsonb),
   ('${ES}', '${S}', 'ברית', 'ברית', null, null, null, null, null, '{}'::jsonb),
   ('${ES2}', '${S}', 'שבע ברכות', 'אחר', null, 'rsvp-s2', null, null, null, '{}'::jsonb),
   ('${EBIN}', '${B}', 'אירוע שנמחק', 'חתונה', null, null, null, null, null,
    jsonb_build_object('guests', jsonb_build_array(jsonb_build_object('id', 'x1', 'name', 'אורח מהסל'))))`);
// Binned the way 195.7a bins: deleted_at set, the links moved aside.
q(`update public.events set deleted_at = now() - interval '2 days', deleted_tokens = '{"rsvp": "rsvp-binned"}'::jsonb where id = '${EBIN}'`);
q(`insert into public.subscriptions (id, user_id, event_id, plan, status, is_manually_managed) values
   ('${SUB}', '${B}', '${EB}', 'pro', 'active', false),
   (gen_random_uuid(), '${C}', '${EC}', 'pro', 'active', false)`);
const r1 = q(`insert into public.rsvp_responses (event_id, guest_name, attending) values ('${EB}', 'משה', true) returning id`);
q(`insert into public.rsvp_responses (event_id, guest_name, attending) values ('${EB}', 'דוד', false)`);
q(`update public.events set payload = payload || jsonb_build_object('rsvpApplied', jsonb_build_array('${r1}')) where id = '${EB}'`);
// Old-shape feedback: one handled, one not.
q(`insert into public.feedback (id, user_id, message, seen, created_at) values
   ('f0000000-0000-4000-8000-000000000001', '${B}', 'ישן שטופל', true, now() - interval '40 days'),
   ('f0000000-0000-4000-8000-000000000002', '${B}', 'ישן פתוח', false, now() - interval '39 days')`);
q(`insert into public.admin_notes (target_type, target_id, body) values ('user', '${S}', 'הערה')`);

for (let i = 0; i < 2; i++) {
  for (const f of allMigs().filter(x => x >= NEW)) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n').filter(l => /ERROR/.test(l)).join(' '));
  }
}

// ── 1. the old rows ─────────────────────────────────────────────────────────
const old = q(`select string_agg(message || '=' || status || '/' || seen, ',' order by message) from public.feedback`);
pass('existing rows: seen → done, unseen → open (and seen stays in step)', old === 'ישן פתוח=open/false,ישן שטופל=done/true', old);

// ── 2. grants ───────────────────────────────────────────────────────────────
for (const fn of NEWFN) {
  const anon = q(`select has_function_privilege('anon', 'public.${fn}', 'execute')`);
  pass(`anon cannot execute ${fn.split('(')[0]}`, anon === 'f', anon);
}
const authOnly = ['submit_problem_report(text,text,text,text,text,text,uuid)', 'account_delete_begin(text)'];
for (const fn of ['problem_report_mail_result(uuid,text,text,text)', 'admin_user_action_finish(bigint,boolean,jsonb)', 'feedback_status_sync()']) {
  pass(`authenticated cannot execute ${fn.split('(')[0]}`, q(`select has_function_privilege('authenticated', 'public.${fn}', 'execute')`) === 'f');
}
for (const fn of authOnly) {
  pass(`service_role is not the caller of ${fn.split('(')[0]}`, fn.startsWith('submit') || q(`select has_function_privilege('service_role', 'public.${fn}', 'execute')`) === 'f');
}
pass('one admin_user_action_begin only (no ambiguous overload)', q(`select count(*) from pg_proc where proname = 'admin_user_action_begin'`) === '1');
const adminFns = [
  ['admin_list_reports', `'all', null, 50`], ['admin_set_report_status', `array['f0000000-0000-4000-8000-000000000002'::uuid], 'done'`],
  ['admin_user_action_begin', `'confirm_email', '${D}', 'unconfirmed@x.test'`],
  ['admin_rotate_event_link', `'${EB}', 'rsvp'`], ['admin_transfer_event', `'${EB}', 'partner@x.test'`],
  ['admin_event_sync_status', `'${EB}'`], ['admin_event_guests_export', `'${EB}'`],
];
for (const [fn, args] of adminFns) {
  const r = call(B, fn, args);
  pass(`a customer calling ${fn} is refused (admin_assert)`, !r.ok && r.state === '42501', r.state + ' ' + r.err);
}
pass('anon cannot submit a problem report', call('anon', 'submit_problem_report', `'bug', 'x'`).state === '42501');
pass('nothing changed by the refused calls', q(`select rsvp_token || '/' || user_id from public.events where id = '${EB}'`) === `rsvp-old/${B}`);

// ── 3. submit_problem_report ───────────────────────────────────────────────
const rep = callJ(B, 'submit_problem_report', `'bug', '  השולחנות נעלמו  ', '050-1', '/event/x/seating', 'UA', '390×844', '${EB}'`);
pass('a report is stored, fresh, with the caller\'s own event', rep.ok && rep.fresh && rep.event_name === 'החתונה של דנה' && rep.message === 'השולחנות נעלמו' && rep.reply_ok === true, JSON.stringify(rep));
const row = q(`select status || '/' || seen || '/' || coalesce(device, '') || '/' || event_id from public.feedback where id = '${rep.id}'`);
pass('stored open, unseen, with the device and the event', row === `open/false/390×844/${EB}`, row);
const again = callJ(B, 'submit_problem_report', `'bug', 'השולחנות נעלמו', null, null, null, null, '${EB}'`);
pass('the same text within 10 minutes is a double tap: same row, not fresh', again.ok && again.fresh === false && again.id === rep.id, JSON.stringify(again));
const foreign = callJ(B, 'submit_problem_report', `'bug', 'על אירוע של מישהו אחר', null, null, null, null, '${EC}'`);

pass('somebody else\'s event is dropped, the report kept', foreign.ok && foreign.event_name === null && q(`select event_id is null from public.feedback where id = '${foreign.id}'`) === 't');
// One call, two checks (the per-user ceiling below counts every stored report).
const kinds = callJ(B, 'submit_problem_report', `'hack', 'על אירוע מהסל', null, null, null, null, '${EBIN}'`);
pass('an unknown kind becomes other', kinds.kind === 'other');
pass('an event in the bin is dropped from a report too', kinds.ok && kinds.event_name === null);
pass('empty is refused softly', callJ(B, 'submit_problem_report', `'bug', '   '`).reason === 'empty');
const r4 = callJ(B, 'submit_problem_report', `'bug', 'רביעי'`);
pass('the 4th report of the day still stores, but no auto-reply', r4.ok && r4.reply_ok === false, JSON.stringify(r4));
const r5 = callJ(B, 'submit_problem_report', `'bug', 'חמישי'`);
const r6 = callJ(B, 'submit_problem_report', `'bug', 'שישי'`);
pass('the 6th report in an hour is refused (per user)', r5.ok && r6.ok === false && r6.reason === 'throttled', JSON.stringify(r6));
pass('another customer is not throttled by it', callJ(C, 'submit_problem_report', `'idea', 'רעיון'`).ok === true);

// ── 4. the mail result: service role, once ─────────────────────────────────
pass('a customer cannot write the mail result', call(B, 'problem_report_mail_result', `'${rep.id}', 'sent', 'sent'`).state === '42501');
pass('the service role records it', q(`select 1`) && call('service', 'problem_report_mail_result', `'${rep.id}', 'skipped', 'skipped', 'no_key'`).out === 't');
pass('…once only', call('service', 'problem_report_mail_result', `'${rep.id}', 'sent', 'sent'`).out === 'f');
pass('the mail field says skipped / no_key', q(`select mail->>'support' || '/' || (mail->>'reason') from public.feedback where id = '${rep.id}'`) === 'skipped/no_key');
pass('a bad value is refused', call('service', 'problem_report_mail_result', `'${r4.id}', 'maybe', 'sent'`).state === '22023');

// ── 5. the admin screen ────────────────────────────────────────────────────
const act = callJ(A, 'admin_list_reports', `'active', null, 50`);
pass('active = open + in progress, with the counts in summary', act.rows.every(r => r.status !== 'done') && act.summary.open >= 5 && act.summary.done === 1, JSON.stringify(act.summary));
pass('a row carries the event, the device, the mail and the email', (() => { const x = act.rows.find(r => r.id === rep.id); return x && x.event_name && x.device === '390×844' && x.mail?.support === 'skipped' && x.user_email === 'host@x.test'; })());
const st = callJ(A, 'admin_set_report_status', `array['${rep.id}'::uuid, '${r4.id}'::uuid], 'in_progress', 'התקשרתי'`);
pass('status → in progress, two rows, audited', st.count === 2 && st.audit_id > 0);
const audit = JSON.parse(q(`select to_jsonb(a) from public.admin_audit_log a where id = ${st.audit_id}`));
pass('the audit row keeps each row\'s previous status', audit.action === 'feedback.status' && audit.before.status[rep.id] === 'open' && audit.after.status === 'in_progress' && audit.note === 'התקשרתי', JSON.stringify(audit.before));
pass('in progress is still unseen (the overview counts it as open)', q(`select seen from public.feedback where id = '${rep.id}'`) === 'f');
const ov = callJ(A, 'admin_overview');
const openNow = Number(q(`select count(*) from public.feedback where status <> 'done'`));
pass('admin_overview\'s feedback_unseen = open + in progress', ov.queue.feedback_unseen === openNow, `${ov.queue.feedback_unseen} vs ${openNow}`);
callJ(A, 'admin_set_report_status', `array['${rep.id}'::uuid], 'done'`);
pass('done → seen', q(`select seen || '/' || (status_at is not null) from public.feedback where id = '${rep.id}'`) === 'true/true');
pass('setting the same status again changes nothing', callJ(A, 'admin_set_report_status', `array['${rep.id}'::uuid], 'done'`).count === 0);
callJ(A, 'admin_mark_feedback', `array['${r4.id}'::uuid], true`);
pass('the old "mark seen" RPC still works and lands on done', q(`select status from public.feedback where id = '${r4.id}'`) === 'done');
const mk = callJ(A, 'admin_mark_feedback', `array['${r4.id}'::uuid], false`);
pass('…and reopening lands on open', q(`select status from public.feedback where id = '${r4.id}'`) === 'open' && mk.count === 1);
// 195 review #11: "mark as handled" on a report IN PROGRESS, then undo — it
// goes back to in progress, not to open (seen has two states, status three).
callJ(A, 'admin_set_report_status', `array['${r5.id}'::uuid], 'in_progress'`);
const mk2 = callJ(A, 'admin_mark_feedback', `array['${r5.id}'::uuid], true`);
const und = callJ(A, 'admin_undo', `${mk2.audit_id}`);
pass('undoing "mark as handled" puts an in-progress report back IN PROGRESS', und.conflict === false
  && q(`select status || '/' || seen from public.feedback where id = '${r5.id}'`) === 'in_progress/false',
  q(`select status || '/' || seen from public.feedback where id = '${r5.id}'`));
const mk3 = callJ(A, 'admin_mark_feedback', `array['${r4.id}'::uuid], true`);
callJ(A, 'admin_undo', `${mk3.audit_id}`);
pass('…and an open one back to open', q(`select status from public.feedback where id = '${r4.id}'`) === 'open');
// 195 review #11: a report about an event now in the bin says so.
q(`update public.feedback set event_id = '${EBIN}' where id = '${r5.id}'`);
const withBin = callJ(A, 'admin_list_reports', `'all', null, 50`).rows;
const rb = withBin.find(r => r.id === r5.id), rl = withBin.find(r => r.id === rep.id);
pass('a report about a binned event: event_exists false, event_in_bin true; a live one the other way round',
  rb && rb.event_exists === false && rb.event_in_bin === true && rl && rl.event_exists === true && rl.event_in_bin === false, JSON.stringify({ rb: rb && [rb.event_exists, rb.event_in_bin], rl: rl && [rl.event_exists, rl.event_in_bin] }));
pass('an unknown status is refused', call(A, 'admin_set_report_status', `array['${rep.id}'::uuid], 'closed'`).state === '22023');
pass('an unknown list filter is refused', call(A, 'admin_list_reports', `'x', null, 50`).state === '22023');
const page = callJ(A, 'admin_list_reports', `'all', null, 2`);
const page2 = callJ(A, 'admin_list_reports', `'all', ${lit(JSON.stringify(page.next_cursor))}::jsonb, 2`);
pass('pages do not overlap', page.rows.length === 2 && page2.rows.length >= 1 && !page2.rows.some(r => page.rows.some(p => p.id === r.id)));
pass('anonymous feedback still goes in through submit_feedback, open', sh(`select public.submit_feedback('other', 'מאורח')`, 'anon').out === 't'
  && q(`select status || '/' || seen from public.feedback where message = 'מאורח'`) === 'open/false');

// ── 6. confirm / change email ──────────────────────────────────────────────
const cb = callJ(A, 'admin_user_action_begin', `'confirm_email', '${D}', 'unconfirmed@x.test'`);
pass('confirm_email begins for an unconfirmed account', cb.audit_id > 0 && cb.email === 'unconfirmed@x.test');
pass('…and is refused for a confirmed one', call(A, 'admin_user_action_begin', `'confirm_email', '${B}', 'host@x.test'`).err?.includes('כבר מאושר'));
q(`update auth.users set email_confirmed_at = now() where id = '${D}'`);   // what the function's Auth call does
pass('finish records .done', J(call('service', 'admin_user_action_finish', `${cb.audit_id}, true`)).conflict === false
  && q(`select count(*) from public.admin_audit_log where action = 'user.confirm_email.done'`) === '1');
const bad1 = call(A, 'admin_user_action_begin', `'change_email', '${B}', 'host@x.test', null, 'partner@x.test'`);
pass('change_email to an address another account holds is refused', !bad1.ok && bad1.err.includes('כבר יש חשבון'), bad1.err);
pass('change_email to garbage is refused', call(A, 'admin_user_action_begin', `'change_email', '${B}', 'host@x.test', null, 'not an email'`).state === '22023');
pass('change_email needs the CURRENT address typed', call(A, 'admin_user_action_begin', `'change_email', '${B}', 'wrong@x.test', null, 'new@x.test'`).err?.includes('לא תואם'));
pass('change_email on an admin is refused', call(A, 'admin_user_action_begin', `'change_email', '${A2}', 'admin2@x.test', null, 'n@x.test'`).state === '22023');
pass('confirm_email on an admin is allowed to begin (refused only because confirmed)', call(A, 'admin_user_action_begin', `'confirm_email', '${A2}', 'admin2@x.test'`).err?.includes('כבר מאושר'));
const ce = callJ(A, 'admin_user_action_begin', `'change_email', '${B}', 'HOST@x.test', 'הלקוח התקשר', '  New.Host@X.test '`);
pass('change_email begins, normalised', ce.new_email === 'new.host@x.test', JSON.stringify(ce));
J(call('service', 'admin_user_action_finish', `${ce.audit_id}, false, '{"error":"auth: boom"}'::jsonb`));
pass('a FAILED change leaves profiles.email alone', q(`select email from public.profiles where id = '${B}'`) === 'host@x.test');
const ce2 = callJ(A, 'admin_user_action_begin', `'change_email', '${B}', 'host@x.test', null, 'new.host@x.test'`);
J(call('service', 'admin_user_action_finish', `${ce2.audit_id}, true`));
pass('finish without Auth holding the new address leaves profiles alone', q(`select email from public.profiles where id = '${B}'`) === 'host@x.test');
const ce3 = callJ(A, 'admin_user_action_begin', `'change_email', '${B}', 'host@x.test', null, 'new.host@x.test'`);
q(`update auth.users set email = 'new.host@x.test' where id = '${B}'`);
J(call('service', 'admin_user_action_finish', `${ce3.audit_id}, true`));
pass('a done change copies the address into profiles', q(`select email from public.profiles where id = '${B}'`) === 'new.host@x.test');
pass('the old ban path still works (four named arguments)', J(sh(`select public.admin_user_action_begin(p_action => 'ban', p_user => '${C}', p_confirm_email => 'paid@x.test', p_note => null)`, A)).audit_id > 0);

// ── 7. the customer deletes their own account ───────────────────────────────
pass('the wrong word is refused', call(S, 'account_delete_begin', `'delete'`).err?.includes('מחיקה'));
pass('an admin cannot delete themselves this way', call(A, 'account_delete_begin', `'מחיקה'`).state === '22023');
pass('an active PAID purchase blocks it', call(C, 'account_delete_begin', `'מחיקה'`).err?.includes('רכישה פעילה'));
pass('anon cannot call it', call('anon', 'account_delete_begin', `'מחיקה'`).state === '42501');
callJ(S, 'submit_problem_report', `'other', 'לפני שאני עוזב'`);
sh(`delete from public.events where id = '${ES2}'`, S);   // the customer's DELETE → the bin (195.7a)
pass('(setup) the customer\'s own delete put the event in the bin, not away', q(`select deleted_at is not null from public.events where id = '${ES2}'`) === 't');
const sd = callJ(S, 'account_delete_begin', `' מחיקה '`);
const sdRow = JSON.parse(q(`select to_jsonb(a) from public.admin_audit_log a where id = ${sd.audit_id}`));
pass('the audit row: the customer is the actor, with a snapshot (the binned event counted)', sdRow.actor === S && sdRow.action === 'user.self_delete' && sdRow.before.counts.events === 2 && sdRow.before.feedback_count === 1, JSON.stringify(sdRow).slice(0, 200));
pass('a second tap while it runs is refused', call(S, 'account_delete_begin', `'מחיקה'`).err?.includes('בתהליך'));
q(`delete from auth.users where id = '${S}'`);   // what deleteUser does (profiles/events cascade)
J(call('service', 'admin_user_action_finish', `${sd.audit_id}, true, '{"files_removed": 0}'::jsonb`));
pass('finish cleans the rows with no FK: feedback and notes', q(`select count(*) from public.feedback where message = 'לפני שאני עוזב'`) === '0'
  && q(`select count(*) from public.admin_notes where target_id = '${S}'`) === '0' && q(`select count(*) from public.events where id = '${ES}'`) === '0');
pass('the account deletion HARD-deletes the binned event too (no row left in the bin)', q(`select count(*) from public.events where id = '${ES2}'`) === '0');
pass('…and the audit trail survives', q(`select count(*) from public.admin_audit_log where target_id = '${S}'`) === '2');

// ── 8. replace a leaked link ───────────────────────────────────────────────
const v0 = Number(q(`select version from public.events where id = '${EB}'`));
pass('the old rsvp link resolves before', q(`select (public.public_event_by_token('rsvp', 'rsvp-old')) is not null`) === 't');
const rot = callJ(A, 'admin_rotate_event_link', `'${EB}', 'rsvp', 'דלף בקבוצה'`);
const ev = JSON.parse(q(`select to_jsonb(e) from public.events e where id = '${EB}'`));
pass('a new rsvp token in the column and in payload.tokens', ev.rsvp_token !== 'rsvp-old' && /^[0-9a-f-]{36}$/.test(ev.rsvp_token) && ev.payload.tokens.rsvp === ev.rsvp_token);
pass('the rotation is marked the way the app marks it (ms)', Number.isFinite(ev.payload.tokenRotations.rsvp) && ev.payload.tokenRotations.rsvp > 1.7e12 && ev.payload.tokensRotatedAt === ev.payload.tokenRotations.rsvp);
pass('the other links are untouched', ev.invite_token === 'invite-old' && ev.payload.tokens.invite === 'invite-old' && ev.payload.albumToken === 'album-old');
pass('the version went up (a device holding the old copy is refused and re-reads)', ev.version > v0 && rot.version === ev.version, `${v0} → ${ev.version}`);
pass('the old rsvp link stops working', q(`select (public.public_event_by_token('rsvp', 'rsvp-old')) is null`) === 't');
pass('the new one works', q(`select (public.public_event_by_token('rsvp', '${ev.rsvp_token}')) is not null`) === 't');
pass('the audit row holds no token', !q(`select (before::text || after::text) from public.admin_audit_log where id = ${rot.audit_id}`).includes(ev.rsvp_token));
callJ(A, 'admin_rotate_event_link', `'${EB}', 'album'`);
const ev2 = JSON.parse(q(`select payload from public.events where id = '${EB}'`));
pass('album: payload.albumToken and tokens.album both replaced', ev2.albumToken !== 'album-old' && ev2.tokens.album === ev2.albumToken && ev2.tokenRotations.rsvp === ev.payload.tokenRotations.rsvp);
pass('a link the event never had is refused', call(A, 'admin_rotate_event_link', `'${EB}', 'collab'`).state === '22023');
pass('an unknown link is refused', call(A, 'admin_rotate_event_link', `'${EB}', 'secret'`).state === '22023');
const binRot = call(A, 'admin_rotate_event_link', `'${EBIN}', 'rsvp'`);
pass('a binned event\'s link is not replaced — the bin keeps its links aside; restore first', !binRot.ok && binRot.err.includes('בסל המחזור')
  && q(`select deleted_tokens->>'rsvp' from public.events where id = '${EBIN}'`) === 'rsvp-binned', binRot.err);

// ── 9. sync status and export ──────────────────────────────────────────────
const ss = callJ(A, 'admin_event_sync_status', `'${EB}'`);
pass('sync status: device time, guests, one RSVP not taken in yet', String(ss.device_updated_at).startsWith('2025-12-22') && ss.guest_rows === 2 && ss.table_rows === 1 && ss.rsvp_not_applied === 1 && ss.payload_bytes > 0, JSON.stringify(ss));
const exBin = callJ(A, 'admin_event_guests_export', `'${EBIN}'`);
pass('a binned event still exports, and says it is in the bin', exBin.guests.length === 1 && !!exBin.deleted_at);
pass('sync status says when an event went to the bin', !!callJ(A, 'admin_event_sync_status', `'${EBIN}'`).deleted_at && callJ(A, 'admin_event_sync_status', `'${EB}'`).deleted_at === null);
const ex = callJ(A, 'admin_event_guests_export', `'${EB}', 'ביקש קובץ'`);
pass('export: rows with table and RSVP, logged as guests.export', ex.guests.length === 2 && ex.guests[0].table === 'שולחן 1' && ex.guests[0].rsvp === 'confirmed' && ex.guests[0].count === 2
  && q(`select action from public.admin_audit_log where id = ${ex.audit_id}`) === 'guests.export');

// ── 10. transfer ───────────────────────────────────────────────────────────
pass('pro before the transfer', q(`select public.event_entitlement_plan('${EB}')`) === 'pro');
pass('an unknown address is refused', call(A, 'admin_transfer_event', `'${EB}', 'nobody@x.test'`).err?.includes('אין חשבון'));
pass('the same owner is refused', call(A, 'admin_transfer_event', `'${EB}', 'new.host@x.test'`).err?.includes('כבר בחשבון'));
pass('an admin target is refused', call(A, 'admin_transfer_event', `'${EB}', 'admin2@x.test'`).state === '22023');
const binTr = call(A, 'admin_transfer_event', `'${EBIN}', 'partner@x.test'`);
pass('a binned event is not transferred — said why', !binTr.ok && binTr.err.includes('בסל המחזור') && q(`select user_id from public.events where id = '${EBIN}'`) === B, binTr.err);
// 195 review #9: a recipient at the account's event ceiling is refused, in
// Hebrew — an account past it reads back a "capped" page forever.
q(`insert into public.app_settings (id, max_events_per_user) values ('00000000-0000-0000-0000-000000000001', 1)
   on conflict (id) do update set max_events_per_user = 1`);
q(`insert into public.events (id, user_id, name) values ('99999999-9999-4999-8999-999999999991', '${R}', 'של הנמען')`);
const full = call(A, 'admin_transfer_event', `'${EB}', 'partner@x.test'`);
pass('a recipient at the event ceiling is refused — said why, nothing moved', !full.ok && full.state === '22023' && full.err.includes('המקסימום')
  && q(`select user_id from public.events where id = '${EB}'`) === B, full.err);
q(`update public.app_settings set max_events_per_user = 500, max_user_payload_bytes = 1 where id = '00000000-0000-0000-0000-000000000001'`);
const noRoom = call(A, 'admin_transfer_event', `'${EB}', 'partner@x.test'`);
pass('a recipient without the storage room is refused — said why', !noRoom.ok && noRoom.state === '22023' && noRoom.err.includes('מקום אחסון'), noRoom.err);
q(`update public.app_settings set max_user_payload_bytes = 100000000 where id = '00000000-0000-0000-0000-000000000001'`);
q(`delete from public.events where id = '99999999-9999-4999-8999-999999999991'`);
const tr = callJ(A, 'admin_transfer_event', `'${EB}', ' partner@x.test ', 'בן הזוג'`);
pass('moved, with its purchase', tr.to_user === R && tr.subscriptions_moved === 1
  && q(`select user_id from public.events where id = '${EB}'`) === R && q(`select user_id from public.subscriptions where id = '${SUB}'`) === R);
pass('the event keeps its package under the new owner', q(`select public.event_entitlement_plan('${EB}')`) === 'pro');
pass('the other event stays with the old owner', q(`select user_id from public.events where id = '${EB2}'`) === B);
const tra = JSON.parse(q(`select to_jsonb(a) from public.admin_audit_log a where id = ${tr.audit_id}`));
pass('audited from → to', tra.action === 'event.transfer' && tra.before.user_id === B && tra.after.user_id === R && tra.before.subscriptions.length === 1);
pass('the new owner reads it under RLS, the old one does not',
  sh(`select count(*) from public.events where id = '${EB}'`, R).out === '1' && sh(`select count(*) from public.events where id = '${EB}'`, B).out === '0');

// ── 11. the browser fixtures have the real shapes ──────────────────────────
// qa/fixtures/adminRpc.js answers the panel in the unit tests and the browser
// harness; a key only one side has is a screen that passes on the mock and
// breaks live. Same rule as qa/adminRpcSql.mjs §8b, for the six new RPCs.
{
  const OPAQUE = new Set(['before', 'after', 'labels', 'mail', 'summary']);
  const shape = (v, d = 0) => Array.isArray(v) ? (v.length && d < 3 ? [shape(v[0], d + 1)] : [])
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, d < 3 && !OPAQUE.has(k) ? shape(v[k], d + 1) : null])) : null;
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
  const fx = makeAdminState();
  const open = q(`select id from public.feedback where status <> 'done' order by created_at desc limit 1`);
  const shapes = [
    ['admin_list_reports', `'all', null, 50`, { p_status: 'all' }],
    ['admin_event_sync_status', `'${EB}'`, { p_id: IDS.E(1) }],
    ['admin_event_guests_export', `'${EB}', null`, { p_id: IDS.E(1) }],
    ['admin_set_report_status', `array['${open}'::uuid], 'in_progress'`, { p_ids: ['f0000000-0000-4000-8000-000000000003'], p_status: 'in_progress' }],
    ['admin_rotate_event_link', `'${EB}', 'invite'`, { p_event: IDS.E(1), p_key: 'invite' }],
    ['admin_transfer_event', `'${EB2}', 'partner@x.test'`, { p_event: IDS.E(2), p_to_email: 'yossi.levi@example.com' }],
  ];
  const drift = [];
  for (const [fn, sqlArgs, fxArgs] of shapes) {
    const real = call(A, fn, sqlArgs);
    if (!real.ok) { drift.push(`${fn}: server error ${real.err}`); continue; }
    drift.push(...diff(shape(FIXTURES[fn](fxArgs, fx)), shape(JSON.parse(real.out || 'null'))).map(d => `${fn}${d}`));
  }
  pass(`${shapes.length} new fixtures have exactly the keys the real functions return`, drift.length === 0, drift.slice(0, 8).join(' | '));
}

const ok = checks.every(Boolean);
console.log(`\n${checks.filter(Boolean).length}/${checks.length} passed`);
process.exit(ok ? 0 : 1);
