/* 195 decisions 13b–13c — a paid event cannot be deleted by the customer
 * (20261230100100_paid_event_lock) on a real PostgreSQL 16: every migration
 * replayed in order, then this one and everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/n4lock-pg QA_PG_PORT=7341 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/n4lock-pg QA_PG_PORT=7341 node qa/paidEventLockSql.mjs
 *   QA_PG_DIR=/tmp/n4lock-pg QA_PG_PORT=7341 node qa/paidEventLockSql.mjs --prove-fail
 *
 * The customer's delete is sent the way PostgREST sends `DELETE /events?id=eq.…`:
 * `set local role authenticated` with `request.jwt.claims`, then a plain
 * DELETE under RLS — the events_soft_delete trigger is what refuses it. No
 * PostgREST binary runs here; the statement and the role are the ones it uses.
 * --prove-fail edits the migration ON DISK from bytes held in memory and writes
 * them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261230100100_paid_event_lock.sql';
const DB = 'paidlock';
const SELF = fileURLToPath(import.meta.url);

// ── prove-fail ───────────────────────────────────────────────────────────────
if (process.argv.includes('--prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: 'the customer delete does not check the package',
      from: /  if exists \(select 1 from public\.events e\n[\s\S]*?  end if;\n  return public\.event_bin_move/, to: '  return public.event_bin_move' },
    { name: 'a refunded (expired) package still locks',
      from: "       and (s.expires_at is null or s.expires_at > now())\n       and s.plan in ('pro', 'enterprise'));",
      to: "       and s.plan in ('pro', 'enterprise'));" },
    { name: 'an account-wide comp locks every event',
      from: 'join public.subscriptions s on s.user_id = e.user_id and s.event_id = e.id',
      to: 'join public.subscriptions s on s.user_id = e.user_id and (s.event_id = e.id or s.event_id is null)' },
    { name: 'the refusal tells another account the event exists',
      from: "              where e.id = p_event and e.user_id = uid and e.deleted_at is null)\n     and public.event_paid_lock",
      to: "              where e.id = p_event)\n     and public.event_paid_lock" },
    { name: 'the refusal carries no Hebrew hint',
      from: /,\n            hint = '[^']*';/, to: ';' },
    { name: 'the admin delete without admin_assert',
      from: "  perform public.admin_assert('write');\n  select * into e from public.events where id = p_event and deleted_at is null for update;",
      to: "  select * into e from public.events where id = p_event and deleted_at is null for update;" },
    { name: 'the admin delete is not logged',
      from: "  v_audit := public.admin_log('event.delete',", to: "  v_audit := public.admin_log('event.other'," },
    { name: 'the rule is callable by a customer',
      from: 'revoke all on function public.event_paid_lock(uuid) from public, anon, authenticated;',
      to: 'revoke all on function public.event_paid_lock(uuid) from public, anon;\ngrant execute on function public.event_paid_lock(uuid) to authenticated;' },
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
      const why = (r.stdout.split('\n').filter(l => l.startsWith('✗')).slice(0, 2).join(' | ')) || r.stderr.slice(0, 200);
      console.log(`${red ? '✓' : '✗'} mutant "${m.name}" → ${red ? 'RED' : 'still green'}  — ${why.slice(0, 300)}`);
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

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';    // host A: a paid event, a granted one, a free one
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';    // host B: an account-wide admin comp
const M = 'eeeeeeee-0000-4000-8000-00000000000e';    // co-manager of A's paid event
const X = 'ffffffff-0000-4000-8000-00000000000f';    // a stranger
const ADM = 'adadadad-0000-4000-8000-0000000000ad';  // admin
const EP = '11111111-1111-4111-8111-111111111111';   // A — bought (provider row)
const EG = '11111111-1111-4111-8111-111111111112';   // A — package given by the admin for this event
const EF = '11111111-1111-4111-8111-111111111113';   // A — free
const EP2 = '11111111-1111-4111-8111-111111111114';  // A — bought, the admin deletes it
const EB = '22222222-2222-4222-8222-222222222222';   // B — free event on an account with a comp

const live = (id) => q(`select deleted_at is null from public.events where id = '${id}'`) === 't';
const HINT = 'לאירוע הזה נרכשה חבילה, ולכן אי אפשר למחוק אותו';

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
console.log(q('select version()').split(' ').slice(0, 2).join(' '), '(local)  ·  production: PostgreSQL 17');

q(`insert into auth.users (id, email, created_at, email_confirmed_at) values
   ('${A}', 'a@x.test', now(), now()), ('${B}', 'b@x.test', now(), now()), ('${M}', 'm@x.test', now(), now()),
   ('${X}', 'x@x.test', now(), now()), ('${ADM}', 'admin@x.test', now(), now())`);
q(`update public.profiles set role = 'admin' where id = '${ADM}'`);
q(`insert into public.events (id, user_id, name, type, rsvp_token, invite_token, payload) values
   ('${EP}', '${A}', 'החתונה', 'חתונה', 'rsvp-token-P-00001', 'invite-token-P-001', jsonb_build_object('localId', 'loc-p')),
   ('${EG}', '${A}', 'בר מצווה', 'בר מצווה', null, null, jsonb_build_object('localId', 'loc-g')),
   ('${EF}', '${A}', 'חינה', 'חינה', 'rsvp-token-F-00001', null, jsonb_build_object('localId', 'loc-f')),
   ('${EP2}', '${A}', 'ברית', 'ברית', 'rsvp-token-Q-00001', null, jsonb_build_object('localId', 'loc-q')),
   ('${EB}', '${B}', 'אירוע של B', 'חתונה', null, null, jsonb_build_object('localId', 'loc-b'))`);
const SUB_P = q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${A}', '${EP}', 'pro', 'active') returning id`);
const SUB_G = q(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed) values ('${A}', '${EG}', 'enterprise', 'active', true) returning id`);
q(`insert into public.subscriptions (user_id, event_id, plan, status) values ('${A}', '${EP2}', 'pro', 'active')`);
q(`insert into public.subscriptions (user_id, event_id, plan, status, is_manually_managed) values ('${B}', null, 'pro', 'active', true)`);
// An old, refunded purchase on the free event — it must not lock it.
q(`insert into public.subscriptions (user_id, event_id, plan, status, expires_at) values ('${A}', '${EF}', 'pro', 'active', now() - interval '1 day')`);
q(`insert into public.event_managers (event_id, user_id, invited_by) values ('${EP}', '${M}', '${A}')`);

// ── 1. grants ────────────────────────────────────────────────────────────────
{
  for (const fn of [`event_soft_delete_apply('${EP}')`, `admin_delete_event('${EP}')`]) {
    const r = sh(`select public.${fn}`, 'anon');
    pass(`anon cannot execute ${fn.split('(')[0]}`, !r.ok && r.state === '42501', r.state);
  }
  for (const fn of [`event_paid_lock('${EP}')`, `event_bin_move('${EF}', '${A}')`]) {
    const r = sh(`select public.${fn}`, A);
    pass(`a host cannot execute ${fn.split('(')[0]}`, !r.ok && r.state === '42501', r.state);
  }
  pass('the rule: bought → locked, given for the event → locked, free (old refund) → not, comp-only → not',
    q(`select string_agg(public.event_paid_lock(id)::text, ',' order by id) from public.events where id in ('${EP}', '${EG}', '${EF}', '${EB}')`) === 'true,true,false,false',
    q(`select string_agg(public.event_paid_lock(id)::text, ',' order by id) from public.events where id in ('${EP}', '${EG}', '${EF}', '${EB}')`));
}

// ── 2. the customer's delete of a paid event is refused ──────────────────────
{
  const r = sh(`delete from public.events where id = '${EP}'`, A);
  pass('DELETE of a bought event (as PostgREST sends it) fails', !r.ok && /^paid_event_locked/.test(r.err || ''), `${r.state} ${r.err}`);
  pass('…with the Hebrew hint the app shows', (r.hint || '').includes(HINT) && r.hint.includes('מדיניות הביטול'), r.hint);
  pass('…and the event is untouched: live, links on', live(EP)
    && q(`select rsvp_token || '|' || invite_token from public.events where id = '${EP}'`) === 'rsvp-token-P-00001|invite-token-P-001');
  const direct = sh(`select public.event_soft_delete_apply('${EP}')`, A);
  pass('calling event_soft_delete_apply directly is refused the same way', !direct.ok && /^paid_event_locked/.test(direct.err || '') && live(EP), direct.err);
  const g = sh(`delete from public.events where id = '${EG}'`, A);
  pass('a package the admin gave for THIS event locks it too', !g.ok && /^paid_event_locked/.test(g.err || '') && live(EG), g.err);
  const edit = sh(`update public.events set name = 'החתונה של דנה' where id = '${EP}'`, A);
  pass('the paid event is still editable', edit.ok && q(`select name from public.events where id = '${EP}'`) === 'החתונה של דנה', edit.err);
}

// ── 3. others ────────────────────────────────────────────────────────────────
{
  const x = sh(`select public.event_soft_delete_apply('${EP}')`, X);
  pass('a stranger gets false, not the refusal (no hint that the event exists)', x.ok && x.out === 'f' && live(EP), x.ok ? x.out : x.err);
  const xd = sh(`delete from public.events where id = '${EP}'`, X);
  pass('a stranger\'s DELETE touches nothing', xd.ok && live(EP), xd.err);
  const m = sh(`delete from public.events where id = '${EP}'`, M);
  const ma = sh(`select public.event_soft_delete_apply('${EP}')`, M);
  pass('the co-manager cannot delete it (DELETE is a no-op, apply says false)', m.ok && ma.ok && ma.out === 'f' && live(EP), `${m.err ?? ''} ${ma.out ?? ma.err}`);
}

// ── 4. free events keep the bin ──────────────────────────────────────────────
{
  const f = sh(`delete from public.events where id = '${EF}'`, A);
  pass('a free event (its only purchase refunded long ago) goes to the bin', f.ok && !live(EF)
    && q(`select rsvp_token is null and deleted_tokens ->> 'rsvp' = 'rsvp-token-F-00001' from public.events where id = '${EF}'`) === 't', f.err);
  const bin = J(sh(`select public.my_deleted_events()`, A));
  pass('…and is listed in "אירועים שנמחקו"', Array.isArray(bin) && bin.some(e => e.id === EF), JSON.stringify(bin).slice(0, 120));
  const b = sh(`delete from public.events where id = '${EB}'`, B);
  pass('an account-wide comp does not lock the account\'s events', b.ok && !live(EB), b.err);
}

// ── 5. after a refund the event is free and deletable ────────────────────────
{
  q(`update public.subscriptions set expires_at = now(), updated_at = now() where id = '${SUB_P}'`);
  const r = sh(`delete from public.events where id = '${EP}'`, A);
  pass('refunded (expires_at = now) → the customer deletes it into the bin', r.ok && !live(EP), r.err);
  const rv = J(sh(`select public.admin_revoke_package('${SUB_G}', 'בדיקה')`, ADM));
  const g = sh(`delete from public.events where id = '${EG}'`, A);
  pass('a given package taken back (admin_revoke_package) → deletable', rv?.id && g.ok && !live(EG), g.err);
}

// ── 6. the admin deletes from the panel ──────────────────────────────────────
{
  const na = sh(`select public.admin_delete_event('${EP2}', null)`, A);
  pass('a customer cannot call admin_delete_event', !na.ok && na.state === '42501' && live(EP2), na.state);
  const before = Number(q(`select count(*) from public.admin_audit_log where action = 'event.delete'`));
  const r = J(sh(`select public.admin_delete_event('${EP2}', 'ביטול עסקה, הוחזר כסף')`, ADM));
  pass('the admin deletes a PAID event into the owner\'s bin', r?.paid === true && !live(EP2)
    && q(`select rsvp_token is null and deleted_tokens ->> 'rsvp' = 'rsvp-token-Q-00001' from public.events where id = '${EP2}'`) === 't', JSON.stringify(r));
  pass('…logged as event.delete, with "paid" and the note',
    Number(q(`select count(*) from public.admin_audit_log where action = 'event.delete'`)) === before + 1
    && q(`select (before ->> 'paid') || '|' || note from public.admin_audit_log where action = 'event.delete' order by id desc limit 1`) === 'true|ביטול עסקה, הוחזר כסף');
  // Review of 30.12: cancel → refund → delete (13c). The delete ends the
  // event's own package (kept as the record; the money is refunded apart),
  // so the event comes back from the bin free (qa/followupFixesSql.mjs).
  pass('…the event\'s package is cancelled with it — the row kept, the refund its own step',
    q(`select status || '|' || (expires_at <= now())::text from public.subscriptions where event_id = '${EP2}'`) === 'cancelled|true'
    && r?.packages_cancelled === 1);
  const again = sh(`select public.admin_delete_event('${EP2}', null)`, ADM);
  pass('deleting it again: not found', !again.ok && again.state === 'P0002', again.state);
  const back = J(sh(`select public.admin_restore_deleted_event('${EP2}', null)`, ADM));
  pass('…and it comes back with admin_restore_deleted_event', back?.event_id === EP2 && live(EP2));
}

// ── 7. real deletes still delete ─────────────────────────────────────────────
{
  const svc = sh(`delete from public.events where id = '${EP2}'`, 'service');
  pass('the service role (account deletion) still deletes a paid event for real', svc.ok
    && q(`select count(*) from public.events where id = '${EP2}'`) === '0', svc.err);
}

const failed = checks.filter(c => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
