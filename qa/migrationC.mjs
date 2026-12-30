/* Migration C — 20261214200300_admin_policies_c (WORKPLAN 176, spec night2
 * §3.2, §8.3) — proven customer-safe on a real PostgreSQL 16.
 *
 *   bash qa/migrationFlight/pgstart.sh
 *   node qa/migrationC.mjs                # before/after capture and the assertions
 *   node qa/migrationC.mjs --prove-fail   # (a)–(d): four mutations, each must go red
 *
 * Every migration before C is replayed, customers A and B, admin M and anon
 * are seeded, and every customer query shape (cloudSync, usePlan, templates,
 * profiles, the owner's reads/writes on every guest table, the token RPCs,
 * report_error / submit_feedback, event_features, A reaching for B's rows) is
 * run as each of them inside a transaction that is rolled back. Then C is
 * applied (twice) and the same shapes are run again.
 *
 *   A, B and anon: byte-identical before and after.
 *   M: direct-table reads return only his own rows after C (everyone's before);
 *      every admin_* read RPC answers him identically; template RPCs work.
 *   pg_policies: no is_admin( reachable by anon/PUBLIC, no bare auth.uid() in a
 *      public-schema policy; EXPLAIN shows the InitPlan; signup still works.
 *
 * QA_PG_DIR / QA_PG_PORT pick the cluster (qa/migrationFlight/lib.mjs).
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const C_FILE = '20261214200300_admin_policies_c.sql';
const DB = 'migc';
const SELF = fileURLToPath(import.meta.url);
const arg = (k) => process.argv.find(a => a.startsWith(`--${k}`));

// ── prove-fail ───────────────────────────────────────────────────────────────
if (arg('prove-fail')) {
  const file = `${MIGDIR}/${C_FILE}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: '(a) one ALTER POLICY changes meaning (events read own … or true)',
      edits: [['alter policy "events: users read own" on public.events\n  using (user_id = (select auth.uid()));',
               'alter policy "events: users read own" on public.events\n  using (user_id = (select auth.uid()) or true);']] },
    { name: '(b) "events: users read own" dropped instead of "events: admins read all"',
      edits: [['drop policy if exists "events: admins read all"        on public.events;', 'drop policy if exists "events: users read own" on public.events;'],
              ['alter policy "events: users read own" on public.events\n  using (user_id = (select auth.uid()));\n', '']] },
    { name: '(c) one admin policy kept (events: admins read all)',
      edits: [['drop policy if exists "events: admins read all"        on public.events;\n', '']] },
    { name: '(d) "profiles: users read own" wrapped in a select too (the 42P17 recursion)',
      edits: [['alter policy rsvp_owner_delete on public.rsvp_responses', 'alter policy "profiles: users read own" on public.profiles\n  using (id = (select auth.uid()));\nalter policy rsvp_owner_delete on public.rsvp_responses']] },
  ];
  let allRed = true;
  try {
    for (const m of mutants) {
      let mutated = text;
      for (const [from, to] of m.edits) mutated = mutated.split(from).join(to);
      if (mutated === text || m.edits.some(([from]) => !text.includes(from))) { console.log(`✗ mutation "${m.name}" did not apply`); allRed = false; continue; }
      writeFileSync(file, mutated);
      const r = spawnSync('node', [SELF], { encoding: 'utf8', maxBuffer: 1 << 26, env: process.env });
      writeFileSync(file, orig);
      const red = r.status !== 0;
      allRed &&= red;
      const why = (r.stdout.split('\n').filter(l => l.startsWith('✗')).slice(0, 3).join(' | ')) || r.stderr.slice(0, 200);
      console.log(`${red ? '✓' : '✗'} mutant "${m.name}" → ${red ? 'RED' : 'still green'}  — ${why.slice(0, 500)}`);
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
const pass = (name, good, detail = '') => { checks.push(!!good); console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + String(detail).slice(0, 400) : ''}`); };
const q = (sql) => psql(DB, sql);
const roleOf = (who) => who === 'anon'
  ? `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`
  : `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated', aal: 'aal1' })}';`;
// One statement as `who`, always rolled back. Returns its output, or the error.
function run(who, sql) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${roleOf(who)} ${sql}; rollback;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status === 0) return r.stdout.trim();
  const m = r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):\s*([^\n]*)/);
  return `ERR ${m ? `${m[1]} ${m[2]}` : r.stderr.trim().split('\n')[0]}`;
}
const jrows = (from, where = 'true', cols = 'to_jsonb(t)') => `select coalesce(json_agg(${cols} order by t.id), '[]') from ${from} t where ${where}`;

const A = 'aaaaaaaa-0000-4000-8000-0000000000a1';
const B = 'bbbbbbbb-0000-4000-8000-0000000000b1';
const M = 'eeeeeeee-0000-4000-8000-0000000000e1';
const EA1 = 'a1a1a1a1-0000-4000-8000-000000000001';
const EA2 = 'a1a1a1a1-0000-4000-8000-000000000002';
const EB1 = 'b1b1b1b1-0000-4000-8000-000000000001';
const EB2 = 'b1b1b1b1-0000-4000-8000-000000000002';
const EM = 'e1e1e1e1-0000-4000-8000-000000000001';
const OWN = { [A]: EA1, [B]: EB1, [M]: EM, anon: EA1 };
const OTHER = { [A]: EB1, [B]: EA1, [M]: EA1, anon: EB1 };
const NEWID = 'cccccccc-0000-4000-8000-0000000000c1';

// ── build: everything before C ───────────────────────────────────────────────
newDb(DB);
const before = allMigs().filter(f => f < C_FILE);
const base = applyAll(DB, before, { log: false });
if (base.some(r => !r.ok)) { console.log(base.filter(r => !r.ok).map(r => r.f + ' ' + r.err.slice(0, 300))); process.exit(1); }
console.log(q('select version()').split(' ').slice(0, 2).join(' '), `(local) · ${before.length} migrations before C`);

q(`insert into auth.users (id, email, created_at) values ('${A}', 'a@x.test', '2026-01-01'), ('${B}', 'b@x.test', '2026-01-02'), ('${M}', 'm@x.test', '2026-01-03')`);
q(`update public.profiles set role = 'admin' where id = '${M}'`);
q(`update public.profiles set full_name = 'דנה', stripe_customer_id = 'cus_a' where id = '${A}'`);
q(`insert into public.events (id, user_id, name, type, date, payload, created_at, updated_at) values
   ('${EA1}', '${A}', 'החתונה של A', 'חתונה', '2027-05-01', '{"albumToken":"alb-a","guests":[{"id":"g1","name":"אורח א"}]}', '2026-02-01', '2026-02-01'),
   ('${EA2}', '${A}', 'חינה של A', 'חינה', null, '{}', '2026-02-02', '2026-02-02'),
   ('${EB1}', '${B}', 'בר מצווה של B', 'בר מצווה', '2027-06-01', '{"albumToken":"alb-b"}', '2026-02-03', '2026-02-03'),
   ('${EB2}', '${B}', 'ברית של B', 'ברית', null, '{}', '2026-02-04', '2026-02-04'),
   ('${EM}', '${M}', 'האירוע של M', 'אחר', null, '{}', '2026-02-05', '2026-02-05')`);
q(`update public.events set rsvp_token = 'rsvp-' || id, invite_token = 'inv-' || id, gift_token = 'gift-' || id, collab_token = 'col-' || id`);
const perEvent = (e, n) => `
  insert into public.rsvp_responses (id, event_id, guest_name, attending, created_at) values ('${e.slice(0, 8)}-1111-4000-8000-00000000000${n}', '${e}', 'אורח ${n}', true, '2026-03-01');
  insert into public.gifts (id, event_id, donor_name, amount, created_at) values ('${e.slice(0, 8)}-2222-4000-8000-00000000000${n}', '${e}', 'נותן ${n}', 10000, '2026-03-01');
  insert into public.guest_submissions (id, event_id, name, created_at) values ('${e.slice(0, 8)}-3333-4000-8000-00000000000${n}', '${e}', 'מוזמן ${n}', '2026-03-01');
  insert into public.collab_guests (id, event_id, name, updated_at) values ('${e.slice(0, 8)}-4444-4000-8000-00000000000${n}', '${e}', 'שותף ${n}', '2026-03-01');
  insert into public.album_photos (id, event_id, album_token, storage_path, created_at) values ('${e.slice(0, 8)}-5555-4000-8000-00000000000${n}', '${e}', 'alb', '${e}/alb/p${n}.jpg', '2026-03-01');
  insert into public.guest_link_views (event_id, guest_id, first_viewed_at, last_viewed_at) values ('${e}', 'g${n}', '2026-03-01', '2026-03-01');`;
q(perEvent(EA1, 1) + perEvent(EA2, 2) + perEvent(EB1, 3) + perEvent(EB2, 4) + perEvent(EM, 5));
q(`insert into public.ai_usage (id, user_id, kind, event_id, created_at) values
   ('a5a50000-0000-4000-8000-000000000001', '${A}', 'floor_plan', '${EA1}', '2026-03-02'), ('a5a50000-0000-4000-8000-000000000002', '${B}', 'floor_plan', '${EB1}', '2026-03-02'), ('a5a50000-0000-4000-8000-000000000003', '${M}', 'floor_plan', '${EM}', '2026-03-02')`);
q(`insert into public.subscriptions (id, user_id, event_id, plan, status, is_manually_managed, created_at, updated_at, started_at) values
   ('5ab50000-0000-4000-8000-0000000000a1', '${A}', '${EA1}', 'pro', 'active', false, '2026-03-03', '2026-03-03', '2026-03-03'),
   ('5ab50000-0000-4000-8000-0000000000b1', '${B}', '${EB1}', 'enterprise', 'active', true, '2026-03-03', '2026-03-03', '2026-03-03'),
   ('5ab50000-0000-4000-8000-0000000000e1', '${M}', null, 'pro', 'active', true, '2026-03-03', '2026-03-03', '2026-03-03')`);
q(`insert into public.templates (id, name, type, is_active, sort_order, created_at, updated_at) values
   ('7e000000-0000-4000-8000-000000000001', 'פעילה', 'חתונה', true, 1, '2026-01-01', '2026-01-01'),
   ('7e000000-0000-4000-8000-000000000002', 'כבויה', 'חתונה', false, 2, '2026-01-01', '2026-01-01')`);
q(`insert into public.error_reports (id, user_id, message, created_at) values ('e0000000-0000-4000-8000-000000000001', '${A}', 'TypeError', '2026-03-04')`);
q(`insert into public.feedback (id, user_id, message, created_at) values ('f0000000-0000-4000-8000-000000000001', '${B}', 'משוב', '2026-03-04')`);
q(`insert into public.ai_event_bonus (event_id, extra, note, created_at) values ('${EA1}', 3, 'x', '2026-03-05')`);

// ── the customer query shapes ────────────────────────────────────────────────
function shapes(who) {
  const own = OWN[who], other = OTHER[who], uid = who === 'anon' ? null : who;
  const S = {
    // cloudSync.js / useEvents
    'events: visible': jrows('public.events', 'true', `jsonb_build_object('id', t.id, 'user_id', t.user_id, 'name', t.name)`),
    'events: fetch own (cloudSync)': uid ? jrows('public.events', `t.user_id = '${uid}'`, `jsonb_build_object('id', t.id, 'name', t.name, 'payload', t.payload, 'version', t.version)`) : null,
    'events: fetchCloudEventGuests own': `select coalesce((select payload::text from public.events where id = '${own}'), 'none')`,
    'events: fetchCloudEventGuests other': `select coalesce((select payload::text from public.events where id = '${other}'), 'none')`,
    'events: insert own': uid ? `insert into public.events (id, user_id, name, payload) values ('${NEWID}', '${uid}', 'חדש', '{}') returning id, user_id` : null,
    'events: insert for another user': `insert into public.events (id, user_id, name, payload) values ('${NEWID}', '${other === EA1 ? A : B}', 'זר', '{}') returning id`,
    'events: update own': `update public.events set name = 'שונה' where id = '${own}' returning id, name`,
    'events: update other': `update public.events set name = 'שונה' where id = '${other}' returning id`,
    'events: delete own': `delete from public.events where id = '${own}' returning id`,
    'events: delete other': `delete from public.events where id = '${other}' returning id`,
    // usePlan / useSubscription
    'subscriptions: visible': jrows('public.subscriptions', 'true', `jsonb_build_object('id', t.id, 'user_id', t.user_id, 'plan', t.plan)`),
    'subscriptions: own (usePlan)': uid ? jrows('public.subscriptions', `t.user_id = '${uid}'`, `jsonb_build_object('id', t.id, 'plan', t.plan, 'status', t.status)`) : null,
    'subscriptions: write': `update public.subscriptions set plan = 'enterprise' returning id`,
    // templateHelpers.js
    'templates: active (templateHelpers)': jrows('public.templates', 't.is_active = true', `jsonb_build_object('id', t.id, 'name', t.name)`),
    'templates: visible': jrows('public.templates', 'true', `jsonb_build_object('id', t.id, 'is_active', t.is_active)`),
    'templates: insert': `insert into public.templates (name) values ('x') returning id`,
    // profiles
    'profiles: visible': jrows('public.profiles', 'true', `jsonb_build_object('id', t.id, 'email', t.email, 'role', t.role)`),
    'profiles: update own full_name': uid ? `update public.profiles set full_name = 'שם חדש' where id = '${uid}' returning id, full_name` : null,
    'profiles: update own role → admin': uid ? `update public.profiles set role = 'admin' where id = '${uid}' returning id, role` : null,
    'profiles: update own stripe_customer_id': uid ? `update public.profiles set stripe_customer_id = 'cus_evil' where id = '${uid}' returning id` : null,
    'profiles: update own email': uid ? `update public.profiles set email = 'x@evil.test' where id = '${uid}' returning id` : null,
    'profiles: update other': `update public.profiles set full_name = 'x' where id = '${other === EA1 ? A : B}' returning id`,
    // the side tables an admin used to read directly
    'error_reports: visible': jrows('public.error_reports', 'true', 't.id'),
    'feedback: visible': jrows('public.feedback', 'true', 't.id'),
    'app_settings: visible': `select count(*) from public.app_settings`,
    'ai_event_bonus: visible': jrows('public.ai_event_bonus', 'true', 't.event_id', ).replace('order by t.id', 'order by t.event_id'),
    'ai_usage: visible': jrows('public.ai_usage', 'true', 't.id'),
    // the token RPCs, as anyone holding the link
    'rpc public_event_by_token rsvp': `select public.public_event_by_token('rsvp', 'rsvp-${EA1}')::text`,
    'rpc public_event_by_token invite': `select public.public_event_by_token('invite', 'inv-${EB1}')::text`,
    'rpc album_list_by_token': `select public.album_list_by_token('alb-a')::text`,
    'rpc gift_wall_by_token': `select public.gift_wall_by_token('gift-${EA1}')::text`,
    'rpc collab_list_by_token': `select public.collab_list_by_token('col-${EB1}')::text`,
    'rpc report_error': `select public.report_error('boom', null, '/x', 'ua', 'render') is not distinct from public.report_error('boom2', null, '/x', 'ua', 'render')`,
    'rpc submit_feedback': `select pg_typeof(public.submit_feedback('idea', 'הצעה', null, '/x', 'ua'))::text`,
    'rpc event_features own': uid ? `select coalesce(public.event_features('${own}')::text, 'NULL')` : null,
    'rpc event_features other': `select coalesce(public.event_features('${other}')::text, 'NULL')`,
    'storage.objects: visible': `select count(*) from storage.objects`,
  };
  // The owner's reads and writes on every guest table, and the same on the other's event.
  const guest = [
    ['rsvp_responses', null], ['gifts', 'hidden = not hidden'], ['guest_submissions', 'imported = not coalesce(imported, false)'],
    ['collab_guests', `name = name || '!'`], ['album_photos', 'hidden = not hidden'], ['guest_link_views', 'views = coalesce(views, 0) + 1'],
  ];
  for (const [t, set] of guest) {
    const idcol = t === 'guest_link_views' ? `t.event_id::text || t.guest_id` : 't.id';
    S[`${t}: visible`] = `select coalesce(json_agg(${idcol} order by ${idcol}), '[]') from public.${t} t`;
    if (set) {
      S[`${t}: update own`] = `with u as (update public.${t} set ${set} where event_id = '${own}' returning 1) select count(*) from u`;
      S[`${t}: update other`] = `with u as (update public.${t} set ${set} where event_id = '${other}' returning 1) select count(*) from u`;
    }
    S[`${t}: delete own`] = `with d as (delete from public.${t} where event_id = '${own}' returning 1) select count(*) from d`;
    S[`${t}: delete other`] = `with d as (delete from public.${t} where event_id = '${other}' returning 1) select count(*) from d`;
  }
  S['collab_guests: insert own'] = `insert into public.collab_guests (id, event_id, name) values (gen_random_uuid(), '${own}', 'חדש') returning event_id`;
  S['collab_guests: insert other'] = `insert into public.collab_guests (id, event_id, name) values (gen_random_uuid(), '${other}', 'זר') returning event_id`;
  return Object.fromEntries(Object.entries(S).filter(([, v]) => v));
}
const capture = (who) => Object.fromEntries(Object.entries(shapes(who)).map(([k, sql]) => [k, run(who, sql)]));

// The admin RPC reads, as M. Keys that measure the moment (generated_at) or
// the database itself (db_bytes) are dropped before comparing.
const ADMIN_READS = [
  ['admin_whoami', ''], ['admin_overview', ''], ['admin_list_users', ''], ['admin_user_detail', `'${A}'`],
  ['admin_list_events', ''], ['admin_event_detail', `'${EA1}'`], ['admin_list_purchases', ''], ['admin_caps', ''],
  ['admin_list_overrides', ''], ['admin_error_groups', 'null'], ['admin_list_feedback', 'null'], ['admin_ai_usage', ''],
  ['admin_list_audit', ''], ['admin_list_admins', ''], ['admin_search', `'של'`], ['admin_site_notice', ''],
  ['admin_health', ''], ['admin_list_templates', ''],
];
const strip = (v) => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'generated_at' && k !== 'db_bytes').map(([k, x]) => [k, strip(x)])) : v;
const adminReads = () => Object.fromEntries(ADMIN_READS.map(([fn, a]) => {
  const out = run(M, `select public.${fn}(${a})::text`);
  return [fn, out.startsWith('ERR') ? out : JSON.stringify(strip(JSON.parse(out)))];
}));
const explainOwner = () => run(A, `explain (costs off) select id from public.events`);

const ACTORS = [['A', A], ['B', B], ['anon', 'anon'], ['M', M]];
const pre = Object.fromEntries(ACTORS.map(([n, w]) => [n, capture(w)]));
const preAdmin = adminReads();
const preExplain = explainOwner();

// ── the premise: before C ────────────────────────────────────────────────────
console.log('\n— before C (the premise)');
pass('M (admin) reads every customer\'s events directly before C', JSON.parse(pre.M['events: visible']).length === 5, pre.M['events: visible'].slice(0, 120));
pass('A reads only her own events before C', JSON.parse(pre.A['events: visible']).every(e => e.user_id === A), pre.A['events: visible'].slice(0, 120));
pass('the owner query plan has no InitPlan before C', !/InitPlan/.test(preExplain), preExplain.replace(/\n/g, ' ').slice(0, 200));
pass(`${Object.keys(pre.A).length} shapes for A, ${Object.keys(pre.anon).length} for anon, ${ADMIN_READS.length} admin reads captured`,
  Object.keys(pre.A).length > 40 && Object.keys(pre.anon).length > 30);

// ── apply C, twice ───────────────────────────────────────────────────────────
console.log('\n— apply C');
for (let i = 0; i < 2; i++) {
  for (const f of allMigs().filter(f => f >= C_FILE)) {
    const r = runScript(DB, mig(f));
    pass(`${f} applies (run ${i + 1})`, r.ok, r.ok ? '' : r.err.split('\n').filter(l => /ERROR/.test(l)).join(' '));
  }
}
const post = Object.fromEntries(ACTORS.map(([n, w]) => [n, capture(w)]));
const postAdmin = adminReads();
const postExplain = explainOwner();

// ── A, B and anon: byte for byte ─────────────────────────────────────────────
console.log('\n— customers and anon: identical before and after');
for (const n of ['A', 'B', 'anon']) {
  // 195.7a (20261222100100): a customer's DELETE on events is turned into a soft
  // delete by a BEFORE trigger, so `delete … returning id` returns nothing by design.
  // It is checked on its own below, not waved through.
  const BY_DESIGN = new Set(['events: delete own']);
  const diffs = Object.keys(pre[n]).filter(k => !BY_DESIGN.has(k) && pre[n][k] !== post[n][k]);
  pass(`${n}: all ${Object.keys(pre[n]).length} shapes byte-identical`, diffs.length === 0,
    diffs.slice(0, 4).map(k => `${k}: ${pre[n][k].slice(0, 80)} → ${post[n][k].slice(0, 80)}`).join(' ‖ '));
}
// A's and B's fixture events carry a live package, so since 20261230100100
// (195.13b) the customer's DELETE is refused outright (P0001 paid_event_locked);
// an unpaid one goes to the bin (195.7a) and returns nothing. Either way the
// row stays — what C must not do is let the delete through as a hard delete.
for (const n of ['A', 'B']) pass(`${n}: deleting her own event no longer hard-deletes it (195.7a bin / 195.13b paid lock)`,
  pre[n]['events: delete own'] !== '' && (post[n]['events: delete own'] === '' || post[n]['events: delete own'].startsWith('ERR P0001 paid_event_locked')),
  `${pre[n]['events: delete own']} → ${post[n]['events: delete own']}`);
pass('the escalations stay refused after C (role → admin, stripe_customer_id, email)',
  ['profiles: update own role → admin', 'profiles: update own stripe_customer_id', 'profiles: update own email'].every(k => post.A[k].startsWith('ERR 42501')),
  ['profiles: update own role → admin', 'profiles: update own stripe_customer_id', 'profiles: update own email'].map(k => post.A[k]).join(' | '));
pass('A cannot read, update or delete B\'s event after C', post.A['events: fetchCloudEventGuests other'] === 'none' && post.A['events: update other'] === '' && post.A['events: delete other'] === '',
  [post.A['events: fetchCloudEventGuests other'], post.A['events: update other'], post.A['events: delete other']].join(' | '));
pass('the owner still reads, updates and deletes her own guest rows', post.A['gifts: update own'] === '1' && post.A['rsvp_responses: delete own'] === '1' && post.A['collab_guests: delete own'] === '1',
  ['gifts: update own', 'rsvp_responses: delete own', 'collab_guests: delete own'].map(k => post.A[k]).join(' | '));
pass('anon still reads active templates only', post.anon['templates: visible'] === '[{"id": "7e000000-0000-4000-8000-000000000001", "is_active": true}]', post.anon['templates: visible']);

// ── M: own rows only on direct tables; the RPCs unchanged ────────────────────
console.log('\n— the admin: direct tables show his own rows only; the RPCs are unchanged');
const ids = (s) => JSON.parse(s);
const mOnly = [
  ['events', ids(post.M['events: visible']).every(e => e.user_id === M) && ids(post.M['events: visible']).length === 1],
  ['profiles', ids(post.M['profiles: visible']).length === 1 && ids(post.M['profiles: visible'])[0].id === M],
  ['subscriptions', ids(post.M['subscriptions: visible']).every(s => s.user_id === M)],
  ['templates (active only)', ids(post.M['templates: visible']).every(t => t.is_active)],
  ['error_reports (none)', post.M['error_reports: visible'] === '[]'],
  ['feedback (none)', post.M['feedback: visible'] === '[]'],
  ['app_settings (none)', post.M['app_settings: visible'] === '0'],
  ['ai_event_bonus (none)', post.M['ai_event_bonus: visible'] === '[]'],
];
pass('after C, M\'s direct reads return only his own rows', mOnly.every(([, ok]) => ok), mOnly.filter(([, ok]) => !ok).map(([t]) => `${t}: ${post.M[`${t.split(' ')[0]}: visible`]?.slice(0, 100)}`).join(' ‖ '));
pass('before C they returned everyone\'s (the change is real)', ids(pre.M['profiles: visible']).length === 3 && ids(pre.M['feedback: visible']).length === 1 && pre.M['app_settings: visible'] !== '0',
  [pre.M['profiles: visible'].slice(0, 60), pre.M['feedback: visible'], pre.M['app_settings: visible']].join(' | '));
// 195 review #4 (20261222100500): admin_list_events rows and admin_search
// events carry deleted_at — a key added by design, null for every live event.
// Taken out of the "after" answer only for those two, so anything else that
// changed still shows.
// Review of 30.12 (20261230100500): a purchase row says `scope` ("event" /
// "account", any value — the backfill sets it) and `event_deleted_at` (null
// while the event lives) in the two readers that list purchases.
// Round 3 (20261230100600): the customer screen says who may use the support
// assistant — `support_bot` { access, granted, granted_at }, any value.
const NEW_KEYS = { admin_list_events: ['deleted_at'], admin_search: ['deleted_at'],
  admin_user_detail: ['event_deleted_at', 'scope', 'support_bot'], admin_list_purchases: ['event_deleted_at', 'scope'] };
const ANY_VALUE = ['scope', 'support_bot'];
const withoutNewKeys = (k, v) => {
  const keys = NEW_KEYS[k];
  if (!keys || v.startsWith('ERR')) return v;
  const walk = (x) => Array.isArray(x) ? x.map(walk) : x && typeof x === 'object'
    ? Object.fromEntries(Object.entries(x).filter(([kk, vv]) => !(keys.includes(kk) && (vv === null || ANY_VALUE.includes(kk)))).map(([kk, vv]) => [kk, walk(vv)])) : x;
  return JSON.stringify(walk(JSON.parse(v)));
};
const admDiff = Object.keys(preAdmin).filter(k => preAdmin[k] !== withoutNewKeys(k, postAdmin[k]));
pass(`every admin_* read RPC (${ADMIN_READS.length}) answers M identically`, admDiff.length === 0,
  admDiff.map(k => `${k}: ${preAdmin[k].slice(0, 100)} → ${postAdmin[k].slice(0, 100)}`).join(' ‖ '));
pass('— and none of them errored', Object.values(postAdmin).every(v => !v.startsWith('ERR')), Object.entries(postAdmin).filter(([, v]) => v.startsWith('ERR')).map(([k, v]) => `${k}: ${v}`).join(' | '));
const tplSave = run(M, `select (public.admin_save_template('{"name": "חדשה", "is_active": false}', null) ->> 'conflict')
  || ',' || jsonb_array_length(public.admin_list_templates())`);
pass('the template RPCs work after C (save an inactive one, list sees all three)', tplSave === 'false,3', tplSave);
const directWrite = run(M, `update public.templates set name = 'x' returning id`);
pass('— and the direct template write the old screen used no longer reaches any row', directWrite === '', directWrite);

// ── pg_policies, the plan, signup ────────────────────────────────────────────
console.log('\n— pg_policies, the plan, signup');
const pol = JSON.parse(q(`select json_agg(json_build_object('s', schemaname, 't', tablename, 'p', policyname, 'roles', roles, 'qual', qual, 'wc', with_check))
   from pg_policies where schemaname in ('public', 'storage')`));
const anonReach = pol.filter(p => p.roles.some(r => r === 'public' || r === 'anon') && /is_admin\(/.test(`${p.qual ?? ''} ${p.wc ?? ''}`));
pass('no policy reachable by anon / PUBLIC mentions is_admin(', anonReach.length === 0, anonReach.map(p => `${p.t}.${p.p}`).join(', '));
const anyAdmin = pol.filter(p => /is_admin\(|role = 'admin'/.test(`${p.qual ?? ''} ${p.wc ?? ''}`));
pass('no policy at all grants by admin role (the 12 are gone)', anyAdmin.length === 0, anyAdmin.map(p => `${p.t}.${p.p}`).join(', '));
// One deliberate exception: "profiles: users read own" stays bare. Wrapping
// it makes the subqueries in "users update own"'s WITH CHECK recurse (42P17)
// — this harness caught that on the first run (see the migration, step 4).
const BARE_OK = new Set(['profiles.profiles: users read own']);
const bare = pol.filter(p => p.s === 'public' && !BARE_OK.has(`${p.t}.${p.p}`) && /auth\.uid\(\)/.test(`${p.qual ?? ''} ${p.wc ?? ''}`.split('( SELECT auth.uid() AS uid)').join('')));
pass('no public-schema policy calls a bare auth.uid() (all wrapped in a select), but the one documented exception', bare.length === 0, bare.map(p => `${p.t}.${p.p}`).join(', '));
const readOwn = pol.find(p => p.t === 'profiles' && p.p === 'profiles: users read own');
pass('— the exception: "profiles: users read own" holds no sublink (else profile updates recurse)', readOwn && !/SELECT/i.test(readOwn.qual), readOwn?.qual);
// +1 since 14.12: push_subscriptions_owner_select (166), an owner policy in C's wrapped form.
// Later migrations add their own owner policies: summary_prefs (20261214300200) and
// event_versions (20261222100100, 195.7a) — +2 on top of C's 22. And 195.7c
// (20261222100300): event_managers_self_select, "events: co-managers read",
// "events: co-managers update" — +3 (none grants by admin role, checked above).
pass('public has 28 policies (35 − 12 admin − 2 merged into 1 − 1 duplicate + 1 push_subscriptions + summary_prefs + event_versions + 3 co-manager + event_sync_pings)', pol.filter(p => p.s === 'public').length === 28, String(pol.filter(p => p.s === 'public').length));
pass('storage.objects policies untouched (10)', pol.filter(p => p.s === 'storage').length === 10);
const isAdm = JSON.parse(q(`select json_build_object('anon', has_function_privilege('anon', 'public.is_admin()', 'execute'),
   'auth', has_function_privilege('authenticated', 'public.is_admin()', 'execute'))`));
pass('is_admin(): anon no, authenticated yes (event_features, events_enforce_caps)', !isAdm.anon && isAdm.auth, JSON.stringify(isAdm));
pass('EXPLAIN of an owner read now shows the InitPlan for auth.uid()', /InitPlan/.test(postExplain), postExplain.replace(/\n/g, ' ').slice(0, 200));
const sid = 'dededede-0000-4000-8000-0000000000de';
q(`insert into auth.users (id, email) values ('${sid}', 'new@x.test')`);
pass('a signup still creates the profile (handle_new_user after the hygiene revoke and C)', q(`select role || ',' || email from public.profiles where id = '${sid}'`) === 'user,new@x.test');
const capsAdmin = run(M, `insert into public.events (id, user_id, name, payload) values ('${NEWID}', '${M}', 'x', '{}') returning id`);
pass('the admin can still create his own event (events_enforce_caps calls is_admin as authenticated)', capsAdmin === NEWID, capsAdmin);

const failed = checks.filter(c => !c).length;
console.log(`\n${failed ? `${failed} FAILED` : 'ALL PASSED'} of ${checks.length}`);
process.exit(failed ? 1 : 0);
