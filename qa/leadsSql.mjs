/* Leads + the support assistant's ceiling — 20261230100200_leads (WORKPLAN
 * 195, owner's decisions 16c/16d/17) — on a real PostgreSQL 16: every earlier
 * migration replayed, accounts in every stage put in, then this migration
 * (and everything after it) applied TWICE.
 *
 *   QA_PG_DIR=/tmp/n4leads-pg QA_PG_PORT=7254 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/n4leads-pg QA_PG_PORT=7254 node qa/leadsSql.mjs
 *   … node qa/leadsSql.mjs --prove-fail   # each mutation must go red
 *
 * Acts the way PostgREST does: `set local role authenticated|anon|service_role`
 * with `request.jwt.claims` (and `request.headers` for the address).
 * --prove-fail edits the migration ON DISK from bytes held in memory and
 * writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261230100200_leads.sql';
const DB = 'leads';
const SELF = fileURLToPath(import.meta.url);

if (process.argv.includes('--prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  // leads_sync_stalled's and claim_support_turn's live definitions are
  // 20261230100600_round3's (one day; who may ask): their mutants are aimed there.
  const R3 = '20261230100600_round3.sql';
  const mutants = [
    { name: 'admin_list_leads without admin_assert',
      from: "  perform public.admin_assert('read');\n  v_st := case coalesce(p_status, 'active')\n            when 'active' then array['new', 'in_progress']", to: "  v_st := case coalesce(p_status, 'active')\n            when 'active' then array['new', 'in_progress']" },
    { name: 'admin_set_lead_status writes no audit row',
      from: "  v_audit := public.admin_log('lead.status', 'lead',", to: "  v_audit := null; perform public.admin_assert('write') where false and public.admin_log('lead.status', 'lead'," },
    { name: 'no per-address ceiling on leads',
      from: "    if (select count(*) from public.lead_throttle t where t.k = kip and t.created_at > now() - interval '1 hour') >= cap_h\n       or (select count(*) from public.lead_throttle t where t.k = kip) >= cap_d then",
      to: "    if false then" },
    { name: 'no global daily ceiling on leads',
      from: "and x.created_at >= (d::timestamp at time zone 'Asia/Jerusalem')) >= cap_g then", to: "and false) >= cap_g then" },
    { name: 'the bot may leave a lead without consent',
      from: "if v_source = 'bot' and (not coalesce(p_consent, false) or", to: "if v_source = 'bot' and (false or" },
    { name: 'anon may pick its own address',
      from: "  if v_role = 'service_role' then\n    ip := nullif(btrim(left(coalesce(p_ip, ''), 100)), '');", to: "  if true then\n    ip := nullif(btrim(left(coalesce(p_ip, ''), 100)), '');" },
    { name: 'a buyer is still a "signup" lead',
      from: "    when exists (select 1 from public.subscriptions s where s.user_id = p_user and s.plan <> 'free') then 'done'\n", to: '' },
    { name: 'stalled after 0 days', file: R3,
      from: "     and p.created_at <= now() - make_interval(days => n_days)\n", to: '' },
    { name: 'per-user support-bot ceiling gone', file: R3,   // claim_support_turn lives in round 3 now
      from: "  elsif (select count(*) from public.support_bot_turns t where t.user_id = v_uid and t.created_at >= since) >= cap_u then\n    why := 'user_day';\n", to: '' },
    { name: 'an account that asked not to be contacted is a "signup" lead again', file: R3,
      from: "                      where x.status = 'do_not_contact' and x.contact is not null\n", to: "                      where false and x.contact is not null\n" },
    { name: 'the panel cannot set "do not contact"',
      from: "  if p_status is null or p_status not in ('new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact') then",
      to: "  if p_status is null or p_status not in ('new', 'in_progress', 'closed', 'irrelevant') then" },
    { name: 'the "do not contact" filter lists nothing',
      from: "            when 'do_not_contact' then array['do_not_contact']\n", to: "            when 'do_not_contact' then array['x']\n" },
    { name: 'anon can read the leads table',
      from: 'revoke all on table public.leads from public, anon, authenticated;', to: 'grant select on table public.leads to anon;' },
    { name: 'lead_mail_result open to authenticated',
      from: 'revoke all on function public.lead_mail_result(uuid, text, text) from public, anon, authenticated;', to: 'grant execute on function public.lead_mail_result(uuid, text, text) to authenticated;' },
  ];
  let allRed = true;
  const others = new Map();
  try {
    for (const m of mutants) {
      const target = m.file ? `${MIGDIR}/${m.file}` : file;
      if (m.file && !others.has(target)) others.set(target, readFileSync(target));
      const src = m.file ? others.get(target).toString() : text;
      const mutated = src.split(m.from).join(m.to);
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
function roleSql(who, headers) {
  const h = headers ? ` set local request.headers = '${JSON.stringify(headers)}';` : '';
  if (who === 'anon') return `set local role anon; set local request.jwt.claims = '{"role":"anon"}';${h}`;
  if (who === 'service') return `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';${h}`;
  return `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated' })}';${h}`;
}
function sh(sql, who, headers) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${roleSql(who, headers)} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1], err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr };
}
const J = (r) => { if (!r.ok) throw new Error(`${r.state} ${r.err}`); return JSON.parse(r.out || 'null'); };
const call = (who, fn, args = '', headers) => sh(`select public.${fn}(${args})`, who, headers);
const callJ = (who, fn, args = '', headers) => J(call(who, fn, args, headers));
const IP = (ip) => ({ 'x-forwarded-for': ip });

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';    // admin
const NOEV = 'bbbbbbbb-0000-4000-8000-000000000001';  // 5 days, no event
const NOG = 'bbbbbbbb-0000-4000-8000-000000000002';   // 5 days, an event with no guests
const NOP = 'bbbbbbbb-0000-4000-8000-000000000003';   // 5 days, guests, no purchase
const PAID = 'bbbbbbbb-0000-4000-8000-000000000004';  // 5 days, bought
const NEWU = 'bbbbbbbb-0000-4000-8000-000000000005';  // 12 hours — too early (one day since round 3)
const OLD = 'bbbbbbbb-0000-4000-8000-000000000006';   // 200 days — too late
const BIN = 'bbbbbbbb-0000-4000-8000-000000000007';   // 5 days, only event in the bin
const CO = 'bbbbbbbb-0000-4000-8000-000000000008';    // 5 days, second manager of NOP's event
const ENOG = '11111111-1111-4111-8111-000000000002';
const ENOP = '11111111-1111-4111-8111-000000000003';
const EPAID = '11111111-1111-4111-8111-000000000004';
const EBIN = '11111111-1111-4111-8111-000000000007';

const NEWFN = ['submit_lead(text,text,text,jsonb,boolean,text)', 'lead_mail_result(uuid,text,text)',
  'admin_list_leads(text,text,jsonb,integer)', 'admin_set_lead_status(uuid[],text,text)', 'claim_support_turn()',
  'leads_sync_stalled()', 'lead_signup_stage(uuid)', 'leads_status_stamp()'];

// ── build ────────────────────────────────────────────────────────────────────
newDb(DB);
const base = applyAll(DB, allMigs().filter(f => f < NEW), { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok).map(r => r.f + ' ' + r.err.slice(0, 300))); process.exit(1); }

const users = [[A, 'admin@x.test', 90], [NOEV, 'noevent@x.test', 5], [NOG, 'noguests@x.test', 5], [NOP, 'nopurchase@x.test', 5],
  [PAID, 'paid@x.test', 5], [NEWU, 'new@x.test', 0.5], [OLD, 'old@x.test', 200], [BIN, 'bin@x.test', 5], [CO, 'co@x.test', 5]];
q(`insert into auth.users (id, email, created_at, email_confirmed_at) values ${users.map(([id, e, d]) => `('${id}', '${e}', now() - interval '${d} days', now())`).join(',')}`);
for (const [id, , d] of users) q(`update public.profiles set created_at = now() - interval '${d} days' where id = '${id}'`);
q(`update public.profiles set role = 'admin' where id = '${A}'`);
q(`insert into public.events (id, user_id, name, guest_count) values
   ('${ENOG}', '${NOG}', 'בלי אורחים', 0), ('${ENOP}', '${NOP}', 'עם אורחים', 120),
   ('${EPAID}', '${PAID}', 'שילמו', 200), ('${EBIN}', '${BIN}', 'בסל', 50)`);
q(`update public.events set deleted_at = now() - interval '1 day' where id = '${EBIN}'`);
q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${PAID}', '${EPAID}', 'pro', 'active')`);
q(`insert into public.event_managers (event_id, user_id) values ('${ENOP}', '${CO}')`);

for (let i = 0; i < 2; i++) {
  for (const f of allMigs().filter(x => x >= NEW)) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n').filter(l => /ERROR/.test(l)).join(' '));
  }
}

// ── 1. grants ───────────────────────────────────────────────────────────────
for (const fn of NEWFN.filter(f => !f.startsWith('submit_lead'))) {
  pass(`anon cannot execute ${fn.split('(')[0]}`, q(`select has_function_privilege('anon', 'public.${fn}', 'execute')`) === 'f');
}
pass('anon CAN execute submit_lead (the one way in)', q(`select has_function_privilege('anon', 'public.submit_lead(text,text,text,jsonb,boolean,text)', 'execute')`) === 't');
for (const fn of ['lead_mail_result(uuid,text,text)', 'leads_sync_stalled()', 'lead_signup_stage(uuid)', 'leads_status_stamp()']) {
  pass(`authenticated cannot execute ${fn.split('(')[0]}`, q(`select has_function_privilege('authenticated', 'public.${fn}', 'execute')`) === 'f');
}
pass('service_role can record the mail result', q(`select has_function_privilege('service_role', 'public.lead_mail_result(uuid,text,text)', 'execute')`) === 't');
for (const t of ['leads', 'lead_throttle', 'support_bot_turns', 'support_bot_daily']) {
  for (const r of ['anon', 'authenticated']) {
    pass(`${r} has no privilege on ${t}`, q(`select has_table_privilege('${r}', 'public.${t}', 'select') or has_table_privilege('${r}', 'public.${t}', 'insert')`) === 'f');
  }
  pass(`${t} has RLS on and no policy`, q(`select c.relrowsecurity and not exists (select 1 from pg_policy p where p.polrelid = c.oid) from pg_class c where c.oid = 'public.${t}'::regclass`) === 't');
}
for (const fn of q(`select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
                     and p.proname in ('submit_lead','lead_mail_result','admin_list_leads','admin_set_lead_status','claim_support_turn','leads_sync_stalled','lead_signup_stage')`).split('\n')) {
  const cfg = q(`select array_to_string(proconfig, ',') from pg_proc where oid = '${fn}'::regprocedure`);
  pass(`${fn.split('(')[0]}: search_path = public, pg_temp`, cfg === 'search_path=public, pg_temp', cfg);
}

// ── 2. submit_lead ──────────────────────────────────────────────────────────
const f1 = callJ('anon', 'submit_lead', `'form', ' dana@example.com ', 'רוצים הצעה לחתונה', '{"kind":"idea","route":"/feedback","evil":"x"}'::jsonb`, IP('10.0.0.1'));
pass('a signed-out form with an email: stored, fresh', f1.ok && f1.fresh && f1.contact === 'dana@example.com' && f1.source === 'form', JSON.stringify(f1));
pass('…only the known context keys ride along', JSON.stringify(f1.context) === '{"kind":"idea","route":"/feedback"}', JSON.stringify(f1.context));
const f2 = callJ('anon', 'submit_lead', `'form', 'dana@example.com', 'רוצים הצעה לחתונה'`, IP('10.0.0.1'));
pass('the same words within 10 minutes: the same row, not fresh', f2.ok && f2.fresh === false && f2.id === f1.id, JSON.stringify(f2));
pass('no contact → refused', callJ('anon', 'submit_lead', `'form', '  ', 'שלום'`, IP('10.0.0.2')).reason === 'no_contact');
pass('a contact that is neither an email nor a phone → refused', callJ('anon', 'submit_lead', `'form', 'בבית', 'שלום'`, IP('10.0.0.2')).reason === 'bad_contact');
pass('a form with no words → refused', callJ('anon', 'submit_lead', `'form', '0501234567', '  '`, IP('10.0.0.2')).reason === 'empty');
pass('"signup" cannot be submitted from outside', callJ('anon', 'submit_lead', `'signup', '0501234567', 'x'`, IP('10.0.0.2')).reason === 'bad_source');
pass('the bot without the consent box → refused', callJ('anon', 'submit_lead', `'bot', '050-1234567', 'מה המחיר?', null, false`, IP('10.0.0.3')).reason === 'no_consent');
pass('the bot with an email instead of a phone → refused', callJ('anon', 'submit_lead', `'bot', 'a@b.co', 'x', null, true`, IP('10.0.0.3')).reason === 'no_consent');
const b1 = callJ('anon', 'submit_lead', `'bot', '050-1234567', 'מה המחיר ל-300?', '{"type":"חתונה","records":"300","transcript":"אתם: מה המחיר"}'::jsonb, true`, IP('10.0.0.3'));
pass('the bot with consent and a phone: stored, consent recorded', b1.ok && b1.fresh && q(`select consent from public.leads where id = '${b1.id}'`) === 't', JSON.stringify(b1));
// Per address: 3 an hour (the default).
const burst = [1, 2, 3, 4].map(i => callJ('anon', 'submit_lead', `'form', '05${i}1234567', 'פנייה ${i}'`, IP('10.9.9.9')));
pass('per address: 3 an hour, the 4th refused', burst.slice(0, 3).every(r => r.ok && r.fresh) && burst[3].reason === 'throttled', JSON.stringify(burst.map(r => r.reason ?? 'ok')));
pass('…another address is not affected', callJ('anon', 'submit_lead', `'form', '0581234567', 'אחר'`, IP('10.9.9.8')).ok);
pass('anon cannot choose its address with p_ip (the header counts)', callJ('anon', 'submit_lead', `'form', '0591234567', 'עוקף', null, false, '1.2.3.4'`, IP('10.9.9.9')).reason === 'throttled');
const svc = callJ('service', 'submit_lead', `'form', '0521111111', 'מהפונקציה', null, false, '10.7.7.7'`);
pass('the service role passes the address itself', svc.ok && svc.fresh, JSON.stringify(svc));
pass('the throttle keeps only salted hashes', q(`select count(*) from public.lead_throttle where k like '10.%' or length(k) <> 32`) === '0');
// IPv6 /64.
callJ('anon', 'submit_lead', `'form', '0531111111', 'v6 a'`, IP('2001:db8::1'));
callJ('anon', 'submit_lead', `'form', '0531111112', 'v6 b'`, IP('2001:db8::2'));
callJ('anon', 'submit_lead', `'form', '0531111113', 'v6 c'`, IP('2001:db8::3'));
pass('one IPv6 /64 is one address', callJ('anon', 'submit_lead', `'form', '0531111114', 'v6 d'`, IP('2001:db8::4')).reason === 'throttled');
// Global ceiling.
q(`update public.app_settings set lead_daily_global_cap = (select count(*) from public.leads where source in ('form','bot')) where id = '00000000-0000-0000-0000-000000000001'`);
pass('the global daily ceiling holds for everyone', callJ('anon', 'submit_lead', `'form', '0541111111', 'מעבר לתקרה'`, IP('10.6.6.6')).reason === 'throttled');
q(`update public.app_settings set lead_daily_global_cap = 100 where id = '00000000-0000-0000-0000-000000000001'`);

// mail result
pass('lead_mail_result records once', call('service', 'lead_mail_result', `'${f1.id}', 'skipped', 'no_key'`).out === 't'
  && call('service', 'lead_mail_result', `'${f1.id}', 'sent'`).out === 'f'
  && q(`select mail->>'plan' || '/' || (mail->>'reason') from public.leads where id = '${f1.id}'`) === 'skipped/no_key');
pass('lead_mail_result refuses a made-up value', call('service', 'lead_mail_result', `'${f1.id}', 'maybe'`).state === '22023');
pass('anon cannot read the table directly', sh('select count(*) from public.leads', 'anon').state === '42501');

// ── 3. the panel ────────────────────────────────────────────────────────────
pass('a customer calling admin_list_leads is refused (admin_assert)', call(NOP, 'admin_list_leads', `'all'`).state === '42501');
pass('a customer calling admin_set_lead_status is refused', call(NOP, 'admin_set_lead_status', `array['${f1.id}'::uuid], 'closed'`).state === '42501');
pass('the refused list made no signup rows', q(`select count(*) from public.leads where source = 'signup'`) === '0');
const page = callJ(A, 'admin_list_leads', `'all', 'signup', null, 50`);
const stages = Object.fromEntries(page.rows.map(r => [r.user_email, r.stage]));
pass('signup leads: no event / no guests / no purchase — each with its stage', stages['noevent@x.test'] === 'no_event' && stages['noguests@x.test'] === 'no_guests'
  && stages['nopurchase@x.test'] === 'no_purchase' && stages['bin@x.test'] === 'no_event', JSON.stringify(stages));
pass('not a lead: the buyer, the second manager, the admin, the 12-hour-old, the 200-day-old',
  !['paid@x.test', 'co@x.test', 'admin@x.test', 'new@x.test', 'old@x.test'].some(e => e in stages), Object.keys(stages).join(','));
callJ(A, 'admin_list_leads', `'all', 'all', null, 50`);
pass('listing again makes no duplicates', q(`select count(*) from public.leads where source = 'signup'`) === '4');
// N is a setting (the default is 1 since 20261230100600_round3): at 7 days a
// 6-day-old account is not a lead; back at 1, it is.
const SIX = 'bbbbbbbb-0000-4000-8000-000000000016';
q(`insert into auth.users (id, email, created_at, email_confirmed_at) values ('${SIX}', 'six@x.test', now() - interval '6 days', now())`);
q(`update public.profiles set created_at = now() - interval '6 days' where id = '${SIX}'`);
q(`update public.app_settings set leads_stalled_days = 7 where id = '00000000-0000-0000-0000-000000000001'`);
const p7 = callJ(A, 'admin_list_leads', `'active', 'signup', null, 50`);
pass('N is a setting: at 7 days the 6-day-old account is not a lead', !p7.rows.some(r => r.user_email === 'six@x.test'), p7.rows.map(r => r.user_email).join(','));
q(`update public.app_settings set leads_stalled_days = 1 where id = '00000000-0000-0000-0000-000000000001'`);
const p1 = callJ(A, 'admin_list_leads', `'active', 'signup', null, 50`);
pass('… at 1 day it is', p1.rows.some(r => r.user_email === 'six@x.test'), p1.rows.map(r => r.user_email).join(','));
const all = callJ(A, 'admin_list_leads', `'active', 'all', null, 2`);
pass('pages: 2 rows and a cursor; summary on the first page', all.rows.length === 2 && all.next_cursor && all.summary?.new >= 10, JSON.stringify(all.summary));
const next = callJ(A, 'admin_list_leads', `'active', 'all', '${JSON.stringify(all.next_cursor)}'::jsonb, 2`);
pass('the next page continues, no overlap, no summary', next.rows.length === 2 && !next.rows.some(r => all.rows.some(x => x.id === r.id)) && next.summary === null);
const bot = callJ(A, 'admin_list_leads', `'all', 'bot', null, 50`);
pass('source filter: the bot lead with its chat', bot.rows.length === 1 && bot.rows[0].context.transcript === 'אתם: מה המחיר' && bot.rows[0].consent === true, JSON.stringify(bot.rows[0]));
const set = callJ(A, 'admin_set_lead_status', `array['${f1.id}'::uuid, '${b1.id}'::uuid], 'in_progress', 'מתקשרים'`);
pass('status: two set, one audit row with what each was', set.count === 2
  && q(`select action || '/' || (before->'status'->>'${f1.id}') || '/' || (after->>'status') from public.admin_audit_log where id = ${set.audit_id}`) === 'lead.status/new/in_progress');
pass('status_at follows status', q(`select status_at is not null from public.leads where id = '${f1.id}'`) === 't');
pass('a status that is not one of the four is refused', call(A, 'admin_set_lead_status', `array['${f1.id}'::uuid], 'won'`).state === '22023');
callJ(A, 'admin_set_lead_status', `array['${f1.id}'::uuid], 'irrelevant'`);
const act = callJ(A, 'admin_list_leads', `'active', 'form', null, 50`);
pass('"active" leaves out לא רלוונטי / נסגר', !act.rows.some(r => r.id === f1.id));
pass('a bad filter is refused', call(A, 'admin_list_leads', `'whatever'`).state === '22023');
// The account moves on: its row stays, its stage says so.
q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${NOP}', '${ENOP}', 'pro', 'active')`);
const after = callJ(A, 'admin_list_leads', `'all', 'signup', null, 50`);
pass('an account that bought later: the row stays, stage "done"', after.rows.find(r => r.user_email === 'nopurchase@x.test')?.stage === 'done');
// Deleting the account deletes its signup lead.
q(`delete from auth.users where id = '${NOEV}'`);
pass('a deleted account takes its signup lead with it', q(`select count(*) from public.leads where user_id = '${NOEV}'`) === '0');

// ── 3b. "ביקש/ה לא לפנות" (owner 30.12, Privacy §10) ─────────────────────────
{
  const DN1 = 'bbbbbbbb-0000-4000-8000-000000000011';   // asked through the form, then signed up
  const DN2 = 'bbbbbbbb-0000-4000-8000-000000000012';   // a signup lead that asked
  q(`insert into auth.users (id, email, created_at, email_confirmed_at) values
     ('${DN1}', 'dn1@x.test', now() - interval '5 days', now()), ('${DN2}', 'dn2@x.test', now() - interval '5 days', now())`);
  q(`update public.profiles set created_at = now() - interval '5 days' where id in ('${DN1}', '${DN2}')`);
  const form = q(`insert into public.leads (source, contact, message) values ('form', ' DN1@x.test ', 'שאלה') returning id`);
  const s1 = callJ(A, 'admin_set_lead_status', `array['${form}'::uuid], 'do_not_contact', 'ביקשה בטלפון'`);
  pass('the panel sets "ביקש/ה לא לפנות" (logged)', s1.count === 1
    && q(`select after ->> 'status' from public.admin_audit_log where id = ${s1.audit_id}`) === 'do_not_contact');
  const l1 = callJ(A, 'admin_list_leads', `'all', 'signup', null, 50`);
  const emails = l1.rows.map(r => r.user_email);
  pass('an account whose address asked not to be contacted is not made a "signup" lead', !emails.includes('dn1@x.test') && emails.includes('dn2@x.test'), emails.join(','));
  const dn2 = l1.rows.find(r => r.user_email === 'dn2@x.test');
  callJ(A, 'admin_set_lead_status', `array['${dn2.id}'::uuid], 'do_not_contact'`);
  const act2 = callJ(A, 'admin_list_leads', `'active', 'all', null, 200`);
  pass('"active" leaves out who asked not to be contacted', !act2.rows.some(r => r.id === dn2.id || r.id === form));
  pass('…the summary counts them', act2.summary?.do_not_contact === 2, JSON.stringify(act2.summary));
  const only = callJ(A, 'admin_list_leads', `'do_not_contact', 'all', null, 50`);
  pass('the "ביקשו לא לפנות" filter lists exactly them', only.rows.length === 2 && only.rows.every(r => r.status === 'do_not_contact'), only.rows.map(r => r.id).join(','));
  pass('"all" includes them', callJ(A, 'admin_list_leads', `'all', 'all', null, 200`).rows.some(r => r.id === form));
  // The account's own signup row so marked stays as it is: a re-sync makes
  // no second row for it.
  callJ(A, 'admin_list_leads', `'all', 'all', null, 50`);
  pass('…and a re-sync makes no second row for a signup that asked', q(`select count(*) from public.leads where user_id = '${DN2}'`) === '1'
    && q(`select status from public.leads where user_id = '${DN2}'`) === 'do_not_contact');
  // Lifted: the form lead back to "closed" — the account is a lead again.
  callJ(A, 'admin_set_lead_status', `array['${form}'::uuid], 'closed'`);
  const l2 = callJ(A, 'admin_list_leads', `'all', 'signup', null, 50`);
  pass('moved back to another status, the request is lifted: the account is a lead again', l2.rows.some(r => r.user_email === 'dn1@x.test'));
}

// ── 4. the support assistant's ceiling ──────────────────────────────────────
pass('anon cannot claim a support turn', call('anon', 'claim_support_turn').state === '42501');
q(`update public.app_settings set support_bot_user_daily_cap = 3, support_bot_daily_global_cap = 5 where id = '00000000-0000-0000-0000-000000000001'`);
// Since 20261230100600_round3 the assistant answers paid accounts and those
// the admin opened it for; NOG and BIN are free, so they are opened here (who
// may ask is measured by qa/round3Sql.mjs — this is the ceiling).
q(`insert into public.support_bot_grants (user_id) values ('${NOG}'), ('${BIN}') on conflict do nothing`);
const u = [1, 2, 3, 4].map(() => callJ(NOG, 'claim_support_turn'));
pass('per account per day: 3, then refused', u.slice(0, 3).every(r => r.ok) && u[3].reason === 'user_day', JSON.stringify(u));
const g = [1, 2, 3].map(() => callJ(BIN, 'claim_support_turn'));
pass('the global daily ceiling: turns 4–5 for another account, then refused', g[0].ok && g[1].ok && g[2].reason === 'global', JSON.stringify(g));
pass('the day keeps counts only', q(`select answered || '/' || refused from public.support_bot_daily`) === '5/2');
pass('turns keep the account and the time, nothing written', q(`select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name = 'support_bot_turns'`) === 'created_at,user_id');

const bad = checks.filter(c => !c).length;
console.log(`\n${checks.length - bad}/${checks.length} passed`);
process.exit(bad ? 1 : 0);
