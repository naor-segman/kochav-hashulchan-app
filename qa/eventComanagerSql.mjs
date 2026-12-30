/* 195.7c — a second manager for an event (20261222100300_event_comanager) on
 * a real PostgreSQL 16: every migration replayed in order, then this one and
 * everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/n3cm-pg QA_PG_PORT=7263 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/n3cm-pg QA_PG_PORT=7263 node qa/eventComanagerSql.mjs
 *   QA_PG_DIR=/tmp/n3cm-pg QA_PG_PORT=7263 node qa/eventComanagerSql.mjs --prove-fail
 *
 * Acts the way PostgREST does: `set local role authenticated` (or anon) with
 * `request.jwt.claims`. --prove-fail edits the migration ON DISK from bytes
 * held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261222100300_event_comanager.sql';
const DB = 'eventcomanager';
const SELF = fileURLToPath(import.meta.url);
const arg = (k) => process.argv.find(a => a.startsWith(`--${k}`));

// ── prove-fail ───────────────────────────────────────────────────────────────
if (arg('prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: 'no limit of one co-manager per event',
      from: 'create unique index if not exists event_managers_one_per_event on public.event_managers (event_id);', to: '' },
    { name: 'the co-manager read policy ignores the bin',
      from: `create policy "events: co-managers read" on public.events\n  for select to authenticated\n  using (deleted_at is null\n         and id in`,
      to: `create policy "events: co-managers read" on public.events\n  for select to authenticated\n  using (true\n         and id in` },
    { name: 'the co-manager read policy lets everyone in',
      from: `create policy "events: co-managers read" on public.events\n  for select to authenticated\n  using (deleted_at is null\n         and id in (select m.event_id from public.event_managers m where m.user_id = (select auth.uid())));`,
      to: `create policy "events: co-managers read" on public.events\n  for select to authenticated\n  using (deleted_at is null);` },
    { name: 'a customer may change an event\'s owner (the trigger as 20261230100300 redefines it)',
      file: '20261230100300_comanager_simple.sql',
      from: "      raise exception 'an event''s owner cannot be changed here' using errcode = '42501';", to: '      null;' },
    { name: 'my_event_ids ignores memberships',
      from: `  union all\n  select e.id from public.event_managers m join public.events e on e.id = m.event_id\n   where m.user_id = auth.uid() and e.deleted_at is null\n$$;`, to: '$$;' },
    { name: 'my_event_ids returns every event',
      from: `  select e.id from public.events e\n   where e.user_id = auth.uid() and e.deleted_at is null\n  union all`, to: `  select e.id from public.events e\n  union all` },
    { name: 'accept does not check the address',
      from: "  if me <> i.email then raise exception 'invite_email_mismatch' using errcode = 'P0001'; end if;", to: '' },
    { name: 'accept does not require a confirmed address',
      from: "  if me is null then raise exception 'invite_unconfirmed' using errcode = 'P0001'; end if;\n  if me <> i.email",
      to: "  if me <> i.email" },
    { name: 'a used invitation can be used again',
      from: "  if i.accepted_at is not null or i.revoked_at is not null then\n    raise exception 'invite_used' using errcode = 'P0001';\n  end if;", to: '' },
    { name: 'an expired invitation still works',
      from: "  if i.expires_at <= now() then raise exception 'invite_expired' using errcode = 'P0001'; end if;", to: '' },
    { name: 'the co-manager may invite',
      from: "  select * into e from public.events where id = p_event and user_id = uid and deleted_at is null for update;\n  if not found then raise exception 'not found' using errcode = 'P0002'; end if;\n  if char_length(mail)",
      to: "  select * into e from public.events where id = p_event and public.i_manage_event(id) for update;\n  if not found then raise exception 'not found' using errcode = 'P0002'; end if;\n  if char_length(mail)" },
    { name: 'the raw token is stored',
      from: "values (e.id, mail, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), uid)", to: 'values (e.id, mail, tok, uid)' },
    { name: 'removing the co-manager leaves the membership',
      from: "  delete from public.event_managers m where m.event_id = p_event;\n  get diagnostics nm = row_count;\n  update public.event_manager_invites i set revoked_at = now()\n   where i.event_id = p_event and i.accepted_at is null and i.revoked_at is null;\n  get diagnostics ni = row_count;\n  return jsonb_build_object('removed', nm, 'invites_cancelled', ni);",
      to: "  nm := 0;\n  update public.event_manager_invites i set revoked_at = now()\n   where i.event_id = p_event and i.accepted_at is null and i.revoked_at is null;\n  get diagnostics ni = row_count;\n  return jsonb_build_object('removed', nm, 'invites_cancelled', ni);" },
    { name: 'RSVP answers stay owner-only',
      from: "alter policy rsvp_owner_select on public.rsvp_responses to authenticated\n  using (event_id in (select public.my_event_ids()));", to: '' },
    { name: 'storage stays owner-only',
      from: "alter policy event_site_objects_select on storage.objects\n  using (bucket_id = 'event-site' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));", to: '' },
    { name: 'restore_event_version stays owner-only',
      from: "                  where v.id = p_version and public.i_manage_event(v.event_id)) then",
      to: "                  join public.events e on e.id = v.event_id where v.id = p_version and e.user_id = auth.uid() and e.deleted_at is null) then" },
    { name: 'the admin remove without admin_assert',
      from: /(create or replace function public\.admin_remove_event_manager[\s\S]*?)perform public\.admin_assert\('write'\);/, to: '$1' },
    { name: 'the admin remove is not logged',
      from: "  v_audit := public.admin_log('event.remove_manager', 'event', p_event::text, before_,\n                              jsonb_build_object('removed', nm, 'invites_cancelled', ni), p_note);",
      to: '  v_audit := null;' },
    { name: 'anon may call the invite peek',
      from: 'revoke all on function public.event_manager_invite_peek(text) from public, anon;', to: 'grant execute on function public.event_manager_invite_peek(text) to anon;' },
    { name: 'no cap on shared events per account',
      from: '  if n >= 20 then raise exception', to: '  if n >= 2000 then raise exception' },
    { name: 'a transfer keeps the second manager (the trigger as 20261230100300 redefines it)',
      file: '20261230100300_comanager_simple.sql',
      from: "    else\n      -- To anyone else: the new owner did not choose the second manager.\n      delete from public.event_managers m where m.event_id = new.id;\n",
      to: "    else\n      null;\n" },
    { name: 'event_records stays owner-only (195.8 as it was)',
      file: '20261222100410_event_comanager_records.sql',
      from: "       or public.i_manage_event(p_event)) then", to: "       ) then" },
  ];
  const others = new Map();
  let allRed = true;
  try {
    for (const m of mutants) {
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
const roleOf = (who) => who === 'anon' ? `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`
  : `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated' })}';`;
function sh(sql, who) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${who ? roleOf(who) : ''} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1], err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr };
}
const J = (r) => { if (!r.ok) throw new Error(r.err); return JSON.parse(r.out || 'null'); };
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
const count = (sql, who) => { const r = sh(`select count(*) from (${sql}) x`, who); return r.ok ? Number(r.out) : `ERR ${r.state}`; };

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';    // the owner
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';    // the partner (co-manager)
const S = 'eeeeeeee-0000-4000-8000-00000000000e';    // a stranger
const T = 'dddddddd-0000-4000-8000-00000000000d';    // a would-be third manager
const U = 'ffffffff-0000-4000-8000-00000000000f';    // b's address, never confirmed
const ADM = 'adadadad-0000-4000-8000-0000000000ad';  // admin
const EA = '11111111-1111-4111-8111-111111111111';   // the shared event
const EA2 = '11111111-1111-4111-8111-111111111112';  // A's other event, not shared
const EB = '22222222-2222-4222-8222-222222222222';   // B's own event

const guests = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `g${i + 1}`, name: `אורח ${i + 1}`, count: 1 })));
const tables = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, name: `שולחן ${i + 1}`, capacity: 10 })));
const payload = (g, extra = {}) => `jsonb_build_object('localId', 'loc-a', 'guests', ${lit(guests(g))}::jsonb, 'tables', ${lit(tables(3))}::jsonb, 'seating', '{}'::jsonb) || ${lit(JSON.stringify(extra))}::jsonb`;
const invite = (who, email, ev = EA) => sh(`select public.invite_event_manager('${ev}', ${lit(email)})`, who);
const accept = (who, token) => sh(`select public.accept_event_manager_invite(p_token => ${lit(token)})`, who);
const canRead = (who, ev = EA) => count(`select 1 from public.events where id = '${ev}'`, who);
const members = (ev = EA) => Number(q(`select count(*) from public.event_managers where event_id = '${ev}'`));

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
   ('${A}', 'a@x.test', now(), now()), ('${B}', 'b@x.test', now(), now()), ('${S}', 's@x.test', now(), now()),
   ('${T}', 't@x.test', now(), now()), ('${U}', 'u@x.test', now(), null), ('${ADM}', 'admin@x.test', now(), now())`);
q(`update public.profiles set role = 'admin' where id = '${ADM}'`);
q(`insert into public.events (id, user_id, name, type, date, rsvp_token, payload) values
   ('${EA}', '${A}', 'החתונה של דנה', 'חתונה', '2027-03-01', 'rsvp-token-A-0001', ${payload(20)}),
   ('${EA2}', '${A}', 'חינה', 'חינה', null, null, jsonb_build_object('localId', 'loc-a2')),
   ('${EB}', '${B}', 'בר מצווה', 'בר מצווה', null, null, jsonb_build_object('localId', 'loc-b'))`);
q(`insert into public.rsvp_responses (event_id, guest_name, attending) values ('${EA}', 'אורח', true), ('${EA2}', 'אורחת', true)`);
q(`insert into public.gifts (event_id, donor_name, amount) values ('${EA}', 'דוד', 30000)`);
q(`insert into storage.buckets (id, name) values ('event-site', 'event-site'), ('vendor-files', 'vendor-files'), ('event-album', 'event-album') on conflict do nothing`);
q(`insert into storage.objects (bucket_id, name) values ('event-site', '${EA}/a.jpg'), ('event-site', '${EA2}/b.jpg')`);

// ── 1. grants ────────────────────────────────────────────────────────────────
{
  for (const fn of [`invite_event_manager('${EA}', 'x@y.test')`, `event_managers_of('${EA}')`, `event_manager_invite_peek('${'0'.repeat(64)}')`,
    'my_manager_invites()', `accept_event_manager_invite('${'0'.repeat(64)}')`, `decline_event_manager_invite('${EA}')`,
    `remove_event_manager('${EA}')`, `leave_managed_event('${EA}')`, 'my_event_ids()', `i_manage_event('${EA}')`, 'shared_event_plans()',
    `admin_event_managers('${EA}')`, `admin_remove_event_manager('${EA}')`]) {
    const r = sh(`select public.${fn}`, 'anon');
    // "permission denied", not the function's own not_signed_in (also 42501):
    // anon must not reach the body at all.
    pass(`anon cannot execute ${fn.split('(')[0]}`, !r.ok && r.state === '42501' && /permission denied for function/.test(r.err), r.state + ' ' + (r.err || '').slice(0, 80));
  }
  for (const fn of ['my_confirmed_email()', `mask_email('a@b.c')`]) {
    const r = sh(`select public.${fn}`, A);
    pass(`a host cannot execute the internal ${fn.split('(')[0]}`, !r.ok && r.state === '42501', r.state);
  }
  const anonM = sh(`select count(*) from public.event_managers`, 'anon');
  pass('anon cannot read event_managers', !anonM.ok && anonM.state === '42501', anonM.state);
  const inv = sh(`select count(*) from public.event_manager_invites`, A);
  pass('a host cannot read the invitations table', !inv.ok && inv.state === '42501', inv.state);
  const ins = sh(`insert into public.event_managers (event_id, user_id) values ('${EA}', '${S}')`, S);
  pass('nobody adds themselves as a manager directly', !ins.ok && ins.state === '42501', ins.state);
  const insA = sh(`insert into public.event_managers (event_id, user_id) values ('${EA}', '${B}')`, A);
  pass('not even the owner writes the table directly', !insA.ok && insA.state === '42501', insA.state);
  for (const t of ['events', 'rsvp_responses', 'gifts', 'collab_guests', 'guest_submissions']) {
    const r = sh(`select count(*) from public.${t}`, 'anon');
    pass(`anon reads no ${t}`, (r.ok && r.out === '0') || (!r.ok && r.state === '42501'), r.ok ? r.out : r.state);
  }
}

// ── 2. inviting ──────────────────────────────────────────────────────────────
let tokB;
{
  const bad = invite(A, 'not-an-email');
  pass('a malformed address is refused', !bad.ok && bad.state === '22023', bad.state);
  const self = invite(A, ' A@X.test ');
  pass('the owner cannot invite their own address', !self.ok && /invite_self/.test(bad.ok ? '' : self.err), self.err);
  const byStranger = invite(S, 'b@x.test');
  pass('a stranger cannot invite to the event', !byStranger.ok && byStranger.state === 'P0002', byStranger.state);
  // The answer for an address with an account and one without is the same shape.
  const r1 = J(invite(A, 'nobody-here@x.test'));
  const r2 = J(invite(A, 'B@x.test'));
  pass('inviting does not tell whether an address has an account',
    JSON.stringify(Object.keys(r1).sort()) === JSON.stringify(Object.keys(r2).sort()) && r2.email === 'b@x.test', JSON.stringify(Object.keys(r2)));
  tokB = r2.token;
  pass('the token is 64 hex characters', /^[0-9a-f]{64}$/.test(tokB), tokB);
  pass('only its hash is stored', q(`select count(*) from public.event_manager_invites where token_hash = ${lit(tokB)}`) === '0'
    && q(`select count(*) from public.event_manager_invites where token_hash = encode(sha256(convert_to(${lit(tokB)}, 'UTF8')), 'hex')`) === '1');
  pass('a new invitation replaces the open one', q(`select count(*) from public.event_manager_invites where event_id = '${EA}' and accepted_at is null and revoked_at is null`) === '1');
  const old = accept(B, r1.token);
  pass('the replaced invitation no longer works', !old.ok && /invite_used/.test(old.err), old.err);
  pass('before accepting, the partner cannot read the event', canRead(B) === 0);
  const view = J(sh(`select public.event_managers_of('${EA}')`, A));
  pass('the owner sees the open invitation', view.invite?.email === 'b@x.test' && view.i_am_owner === true && view.managers.length === 1, JSON.stringify(view));
}

// ── 3. accepting ─────────────────────────────────────────────────────────────
{
  const peekS = J(sh(`select public.event_manager_invite_peek(${lit(tokB)})`, S));
  pass('the link holder sees the event and a masked address', peekS.event_name === 'החתונה של דנה' && peekS.email_hint === 'b***@x.test' && peekS.email_matches === false, JSON.stringify(peekS));
  const wrong = accept(S, tokB);
  pass('another account cannot use the link', !wrong.ok && /invite_email_mismatch/.test(wrong.err), wrong.err);
  q(`update auth.users set email = 'b@x.test' where id = '${U}'`); // same address, unconfirmed
  const unconf = accept(U, tokB);
  pass('an unconfirmed address cannot accept', !unconf.ok && /invite_unconfirmed/.test(unconf.err), unconf.err);
  pass('my_manager_invites is empty for an unconfirmed address', J(sh(`select public.my_manager_invites()`, U)).length === 0);
  q(`update auth.users set email = 'u@x.test' where id = '${U}'`);
  const pending = J(sh(`select public.my_manager_invites()`, B));
  pass('the partner sees the invitation in the app', pending.length === 1 && pending[0].event_name === 'החתונה של דנה' && pending[0].owner_email === 'a@x.test', JSON.stringify(pending));
  pass('a stranger sees no invitation', J(sh(`select public.my_manager_invites()`, S)).length === 0);
  const byIdS = sh(`select public.accept_event_manager_invite(p_invite => '${pending[0].id}')`, S);
  pass('accepting by id needs the invited address', !byIdS.ok && byIdS.state === 'P0002', byIdS.state);
  const ok = J(accept(B, tokB));
  pass('the partner accepts', ok.event_id === EA && ok.local_id === 'loc-a' && ok.already === false, JSON.stringify(ok));
  pass('the partner is the second manager', members() === 1);
  const again = J(accept(B, tokB));
  pass('opening the link again is harmless', again.already === true && members() === 1);
  const reuse = accept(T, tokB);
  pass('the used link does nothing for anyone else', !reuse.ok && /invite_used|invite_email_mismatch/.test(reuse.err), reuse.err);
  const view = J(sh(`select public.event_managers_of('${EA}')`, B));
  pass('the co-manager sees who manages the event', view.i_am_owner === false && view.managers.map(m => m.role + ':' + m.email + ':' + m.is_me).join(',') === 'owner:a@x.test:false,manager:b@x.test:true' && view.invite == null, JSON.stringify(view));
}

// ── 4. what the co-manager can and cannot do ─────────────────────────────────
{
  pass('the co-manager reads the event', canRead(B) === 1);
  pass('…but not the owner\'s other event', canRead(B, EA2) === 0);
  pass('a stranger reads nothing', canRead(S) === 0 && count(`select 1 from public.rsvp_responses`, S) === 0);
  const up = sh(`update public.events set payload = ${payload(21, { by: 'b' })} where id = '${EA}' returning version`, B);
  pass('the co-manager updates the event', up.ok && up.out !== '', up.ok ? up.out : up.err);
  const upS = sh(`update public.events set name = 'x' where id = '${EA}' returning id`, S);
  pass('a stranger\'s update matches nothing', upS.ok && upS.out === '' && q(`select name from public.events where id = '${EA}'`) === 'החתונה של דנה', upS.out);
  const steal = sh(`update public.events set user_id = '${B}' where id = '${EA}'`, B);
  pass('the co-manager cannot take the event over', !steal.ok && steal.state === '42501' && /owner cannot be changed/.test(steal.err)
    && q(`select user_id from public.events where id = '${EA}'`) === A, steal.err);
  const keepOwner = sh(`update public.events set user_id = '${A}', name = name where id = '${EA}' returning id`, B);
  pass('a full-row save that carries the owner\'s id is fine', keepOwner.ok && keepOwner.out === EA, keepOwner.err);
  const del = sh(`delete from public.events where id = '${EA}' returning id`, B);
  pass('the co-manager cannot delete the event (or bin it)', del.ok && del.out === '' && q(`select deleted_at is null from public.events where id = '${EA}'`) === 't', del.ok ? del.out : del.err);
  const inv = invite(B, 't@x.test');
  pass('the co-manager cannot invite', !inv.ok && inv.state === 'P0002', inv.state);
  const rm = sh(`select public.remove_event_manager('${EA}')`, B);
  pass('the co-manager cannot remove (only leave)', !rm.ok && rm.state === 'P0002' && members() === 1, rm.state);
  pass('the co-manager reads the RSVP answers', count(`select 1 from public.rsvp_responses where event_id = '${EA}'`, B) === 1);
  pass('…but not those of the owner\'s other event', count(`select 1 from public.rsvp_responses where event_id = '${EA2}'`, B) === 0);
  pass('the co-manager reads the gifts', count(`select 1 from public.gifts where event_id = '${EA}'`, B) === 1);
  pass('the co-manager reads the event\'s files', count(`select 1 from storage.objects where bucket_id = 'event-site'`, B) === 1);
  const up2 = sh(`insert into storage.objects (bucket_id, name) values ('event-site', '${EA}/b-upload.jpg')`, B);
  pass('the co-manager uploads a site photo', up2.ok, up2.err);
  const upS2 = sh(`insert into storage.objects (bucket_id, name) values ('event-site', '${EA}/s.jpg')`, S);
  pass('a stranger cannot', !upS2.ok && upS2.state === '42501', upS2.state);
  pass('the owner still reads their files', count(`select 1 from storage.objects where bucket_id = 'event-site'`, A) === 3);
  const versions = count(`select 1 from public.event_versions where event_id = '${EA}'`, B);
  pass('the co-manager reads the versions', versions >= 1 && versions === count(`select 1 from public.event_versions where event_id = '${EA}'`, A), versions);
  pass('a stranger reads no versions', count(`select 1 from public.event_versions`, S) === 0);
  const vid = q(`select id from public.event_versions where event_id = '${EA}' order by id limit 1`);
  const rs = sh(`select public.restore_event_version(${vid})`, S);
  pass('a stranger cannot restore a version', !rs.ok && rs.state === 'P0002', rs.state);
  const rb = sh(`select public.restore_event_version(${vid})`, B);
  pass('the co-manager restores a version', rb.ok, rb.err);
  const ai = sh(`select public.claim_ai_event_call('import', '${EA}')`, B);
  pass('the co-manager may use the event\'s AI allowance', ai.ok, ai.err);
  const aiS = sh(`select public.claim_ai_event_call('import', '${EA}')`, S);
  pass('a stranger may not', !aiS.ok && aiS.state === 'P0002', aiS.state);
  q(`insert into public.subscriptions (user_id, event_id, plan, status, stripe_customer_id) values ('${A}', '${EA}', 'pro', 'active', 'cus_secret')`);
  const plans = J(sh(`select coalesce(jsonb_agg(to_jsonb(p)), '[]') from public.shared_event_plans() p`, B));
  pass('the co-manager sees the event\'s package — and not the owner\'s payment ids', plans.length === 1 && plans[0].plan === 'pro' && !('stripe_customer_id' in plans[0]), JSON.stringify(plans));
  pass('a stranger sees no package', J(sh(`select coalesce(jsonb_agg(to_jsonb(p)), '[]') from public.shared_event_plans() p`, S)).length === 0);
  pass('the subscriptions table itself stays the owner\'s', count(`select 1 from public.subscriptions`, B) === 0);
  const rec = sh(`select public.event_records('${EA}') is not null`, B);
  pass('the co-manager reads the event\'s records allowance (195.8)', rec.ok && rec.out === 't', rec.ok ? rec.out : rec.err);
  const recS = sh(`select public.event_records('${EA}') is null`, S);
  pass('a stranger gets nothing for it', recS.ok && recS.out === 't', recS.ok ? recS.out : recS.err);
  const recA = sh(`select public.event_records('${EA}') is not null`, A);
  pass('the owner still does', recA.ok && recA.out === 't');
  const feats = sh(`select public.event_features('${EA}') is not null`, B);
  pass('the co-manager reads the event\'s switches', feats.ok && feats.out === 't', feats.out);
}

// ── 5. two managers editing at once — the existing conflict path ─────────────
{
  const v = Number(q(`select version from public.events where id = '${EA}'`));
  const a = sh(`update public.events set payload = ${payload(22, { by: 'a' })}, version = ${v + 1} where id = '${EA}' and user_id = '${A}' and version = ${v} returning version`, A);
  const b = sh(`update public.events set payload = ${payload(23, { by: 'b' })}, version = ${v + 1} where id = '${EA}' and user_id = '${A}' and version = ${v} returning version`, B);
  pass('the first save from the shared base lands', a.ok && Number(a.out) === v + 1, a.out);
  pass('the second save from the same base matches nothing (→ CloudConflictError, re-read)', b.ok && b.out === '', b.ok ? b.out : b.err);
  pass('nothing was overwritten silently', q(`select payload->>'by' from public.events where id = '${EA}'`) === 'a');
}

// ── 6. limits ────────────────────────────────────────────────────────────────
{
  const third = invite(A, 't@x.test');
  pass('a third manager cannot be invited', !third.ok && /manager_limit/.test(third.err), third.err);
  const direct = sh(`insert into public.event_managers (event_id, user_id) values ('${EA}', '${T}')`);
  pass('a second co-manager row is refused by the table itself', !direct.ok && direct.state === '23505', direct.state);
  // A shared event is the owner's: it does not count against the co-manager's cap.
  q(`insert into public.app_settings (id, max_events_per_user) values ('00000000-0000-0000-0000-000000000001', 1)
     on conflict (id) do update set max_events_per_user = 1`);
  q(`delete from public.events where id = '${EB}'`);
  const own = sh(`insert into public.events (user_id, name, type, payload) values ('${B}', 'שלי', 'חינה', '{}'::jsonb) returning id`, B);
  pass('the shared event does not count against the co-manager\'s event cap', own.ok, own.err);
  q(`update public.app_settings set max_events_per_user = 500 where id = '00000000-0000-0000-0000-000000000001'`);
  // 195 review #13: the OWNER's storage ceiling holds for the co-manager's
  // saves. A's other event is big; the ceiling sits just above what A holds.
  q(`update public.events set payload = jsonb_build_object('localId', 'loc-a2', 'blob', (select string_agg(md5(g::text), '') from generate_series(1, 4000) g)) where id = '${EA2}'`);
  const held = Number(q(`select sum(pg_column_size(payload)) from public.events where user_id = '${A}' and deleted_at is null`));
  q(`update public.app_settings set max_user_payload_bytes = ${held + 2000} where id = '00000000-0000-0000-0000-000000000001'`);
  const grow = `payload = payload || jsonb_build_object('note', (select string_agg(md5((g * 7)::text), '') from generate_series(1, 400) g))`;
  const byB = sh(`update public.events set ${grow} where id = '${EA}'`, B);
  // The hint, read back the only way psql hands it over here: re-raised as the message.
  const hint = sh(`do $$ declare h text; begin update public.events set ${grow.replace(/\$/g, '$')} where id = '${EA}';
    exception when others then get stacked diagnostics h = pg_exception_hint; raise exception 'HINT=%', h; end $$`, B);
  pass('the owner\'s storage ceiling holds for the co-manager\'s save, said as the owner\'s', !byB.ok && /event_quota:total/.test(byB.err)
    && /HINT=.*של מי שיצר את האירוע/.test(hint.err || ''), `${byB.err} | ${hint.err}`);
  const byA = sh(`update public.events set ${grow} where id = '${EA}'`, A);
  pass('…exactly as for the owner\'s own save', !byA.ok && /event_quota:total/.test(byA.err), byA.err);
  const small = sh(`update public.events set payload = payload || '{"n":1}'::jsonb where id = '${EA}'`, B);
  pass('…and a save within it goes through', small.ok, small.err);
  const peek = sh(`select public.event_owner_live_bytes('${A}', '${EA2}')`, S);
  pass('the helper tells nobody about an account they have no event of (0)', peek.ok && peek.out === '0', peek.out ?? peek.state);
  q(`update public.app_settings set max_user_payload_bytes = 100000000 where id = '00000000-0000-0000-0000-000000000001'`);
  q(`update public.events set payload = jsonb_build_object('localId', 'loc-a2') where id = '${EA2}'`);
  // At most 20 shared events per account.
  const many = Array.from({ length: 20 }, (_, i) => `'${(i + 100).toString(16).padStart(8, '0')}-3333-4333-8333-333333333333'`);
  q(`insert into public.events (id, user_id, name, type, payload) select x::uuid, '${S}', 'e', 'חינה', '{}'::jsonb from unnest(array[${many.join(',')}]) x`);
  q(`insert into public.event_managers (event_id, user_id) select x::uuid, '${T}' from unnest(array[${many.join(',')}]) x`);
  const capped = J(invite(A, 't@x.test', EA2));
  const over = accept(T, capped.token);
  pass('an account manages at most 20 events of others', !over.ok && /manager_cap/.test(over.err), over.err);
  q(`delete from public.events where user_id = '${S}'`);
  // Ten invitations a day per event.
  const s2 = sh(`select public.remove_event_manager('${EA2}')`, A);
  let lastErr = '';
  for (let i = 0; i < 12; i++) { const r = invite(A, `p${i}@x.test`, EA2); if (!r.ok) { lastErr = r.err; break; } }
  pass('at most ten invitations a day per event', s2.ok && /invite_rate/.test(lastErr), lastErr);
}

// ── 7. leaving, removing, expiry ─────────────────────────────────────────────
{
  const r = J(sh(`select public.remove_event_manager('${EA}')`, A));
  pass('the owner removes the co-manager', r.removed === 1 && members() === 0, JSON.stringify(r));
  pass('a removed co-manager loses the event at once', canRead(B) === 0
    && count(`select 1 from public.rsvp_responses where event_id = '${EA}'`, B) === 0
    && count(`select 1 from public.event_versions where event_id = '${EA}'`, B) === 0
    && count(`select 1 from storage.objects where bucket_id = 'event-site'`, B) === 0);
  const upAfter = sh(`update public.events set name = 'x' where id = '${EA}' returning id`, B);
  pass('…and can no longer write it', upAfter.ok && upAfter.out === '');
  // Back in, from the app this time (no link).
  J(invite(A, 'b@x.test'));
  const pending = J(sh(`select public.my_manager_invites()`, B));
  const viaApp = sh(`select public.accept_event_manager_invite(p_invite => '${pending[0]?.id}')`, B);
  pass('accepting from the app after signing in', viaApp.ok && members() === 1, viaApp.err);
  const leave = sh(`select public.leave_managed_event('${EA}')`, B);
  pass('the co-manager leaves', leave.ok && members() === 0 && canRead(B) === 0 && canRead(A) === 1, leave.err);
  const leaveS = sh(`select public.leave_managed_event('${EA}')`, S);
  pass('leaving an event one does not manage is not found', !leaveS.ok && leaveS.state === 'P0002');
  // Declined, expired.
  J(invite(A, 'b@x.test'));
  const p2 = J(sh(`select public.my_manager_invites()`, B));
  const dS = sh(`select public.decline_event_manager_invite('${p2[0].id}')`, S);
  pass('only the invited address can decline', !dS.ok && dS.state === 'P0002');
  const d = sh(`select public.decline_event_manager_invite('${p2[0].id}')`, B);
  pass('the partner declines', d.ok && J(sh(`select public.my_manager_invites()`, B)).length === 0);
  const e = J(invite(A, 'b@x.test'));
  q(`update public.event_manager_invites set expires_at = now() - interval '1 minute' where event_id = '${EA}' and accepted_at is null and revoked_at is null`);
  const exp = accept(B, e.token);
  pass('an expired invitation does not work', !exp.ok && /invite_expired/.test(exp.err), exp.err);
  pass('…and is not offered in the app', J(sh(`select public.my_manager_invites()`, B)).length === 0);
}

// ── 8. the bin, and deleted accounts ─────────────────────────────────────────
{
  J(accept(B, J(invite(A, 'b@x.test')).token));
  pass('back in for the bin checks', canRead(B) === 1);
  // EA has a live package (section 6): since 20261230100100 the customer
  // cannot bin it (13b). Refunded first — then it is free and goes to the bin.
  const locked = sh(`delete from public.events where id = '${EA}'`, A);
  pass('a paid event is not binned by its owner', !locked.ok && /^paid_event_locked/.test(locked.err || '')
    && q(`select deleted_at is null from public.events where id = '${EA}'`) === 't', locked.err);
  q(`update public.subscriptions set expires_at = now() where event_id = '${EA}'`);
  sh(`delete from public.events where id = '${EA}'`, A);
  pass('the owner bins the event', q(`select deleted_at is not null from public.events where id = '${EA}'`) === 't');
  pass('a binned event is invisible to the co-manager', canRead(B) === 0
    && count(`select 1 from public.rsvp_responses where event_id = '${EA}'`, B) === 0
    && count(`select 1 from public.event_versions where event_id = '${EA}'`, B) === 0);
  const peek = sh(`select public.event_managers_of('${EA}')`, B);
  pass('…and its managers are not listed to them', !peek.ok && peek.state === 'P0002');
  pass('the binned event is not in the co-manager\'s bin', J(sh(`select public.my_deleted_events()`, B)).length === 0);
  const upBin = sh(`update public.events set name = 'x' where id = '${EA}' returning id`, B);
  pass('…and cannot be written', upBin.ok && upBin.out === '');
  sh(`select public.restore_deleted_event('${EA}')`, A);
  pass('restored from the bin, the co-manager has it again', canRead(B) === 1);
  // The co-manager's account goes: only the membership goes with it.
  q(`delete from auth.users where id = '${B}'`);
  pass('the co-manager\'s account deleted → only the membership goes', members() === 0
    && q(`select count(*) from public.events where id = '${EA}' and deleted_at is null`) === '1');
  q(`insert into auth.users (id, email, created_at, email_confirmed_at) values ('${B}', 'b@x.test', now(), now())`);
  J(accept(B, J(invite(A, 'b@x.test')).token));
  q(`delete from auth.users where id = '${A}'`);
  pass('the owner\'s account deleted → the event, its membership and invitations go', members() === 0
    && q(`select count(*) from public.events where id = '${EA}'`) === '0'
    && q(`select count(*) from public.event_manager_invites where event_id = '${EA}'`) === '0');
}

// ── 9. the admin panel ───────────────────────────────────────────────────────
{
  q(`insert into auth.users (id, email, created_at, email_confirmed_at) values ('${A}', 'a@x.test', now(), now())`);
  q(`insert into public.events (id, user_id, name, type, payload) values ('${EA}', '${A}', 'שוב', 'חתונה', '{}'::jsonb)`);
  J(accept(B, J(invite(A, 'b@x.test')).token));
  const notAdmin = sh(`select public.admin_event_managers('${EA}')`, A);
  pass('a host cannot use the admin view', !notAdmin.ok && notAdmin.state === '42501');
  const notAdmin2 = sh(`select public.admin_remove_event_manager('${EA}')`, B);
  pass('a host cannot use the admin remove', !notAdmin2.ok && notAdmin2.state === '42501' && members() === 1);
  const v = J(sh(`select public.admin_event_managers('${EA}')`, ADM));
  pass('the admin sees owner and co-manager', v.owner?.email === 'a@x.test' && v.managers.length === 1 && v.managers[0].email === 'b@x.test', JSON.stringify(v));
  const r = J(sh(`select public.admin_remove_event_manager('${EA}', 'בקשת הלקוח')`, ADM));
  pass('the admin removes the co-manager', r.removed === 1 && members() === 0 && canRead(B) === 0);
  pass('…and it is in the audit log', q(`select count(*) from public.admin_audit_log where action = 'event.remove_manager' and target_id = '${EA}' and note = 'בקשת הלקוח'`) === '1');
  // The admin moves the event (195.7b, admin_transfer_event) to another
  // account: the second manager and an open invitation go with the old owner.
  J(accept(B, J(invite(A, 'b@x.test')).token));
  const tr = sh(`select public.admin_transfer_event('${EA}', 't@x.test', 'בקשת הלקוח')`, ADM);
  pass('moved to another account: the second manager loses it', tr.ok && members() === 0 && canRead(B) === 0 && canRead(T) === 1 && canRead(A) === 0, tr.ok ? '' : tr.err);
  // Back to A; moved to the co-manager themself.
  q(`update public.events set user_id = '${A}' where id = '${EA}'`);
  J(accept(B, J(invite(A, 'b@x.test')).token));
  const tr2 = sh(`select public.admin_transfer_event('${EA}', 'b@x.test')`, ADM);
  // Since 30.12 (owner's decision 19, 20261230100300_comanager_simple): the
  // roles swap — B owns it, A stays on as its second manager. Pinned in
  // detail by qa/comanagerSimpleSql.mjs.
  pass('moved to its co-manager: they own it, and the old owner becomes the second manager', tr2.ok && members() === 1 && canRead(B) === 1 && canRead(A) === 1, tr2.ok ? '' : tr2.err);
  // An open invitation does not survive a move either.
  J(sh(`select public.remove_event_manager('${EA}')`, B));
  J(invite(B, 'u@x.test'));
  const tr3 = sh(`select public.admin_transfer_event('${EA}', 'a@x.test')`, ADM);
  pass('an open invitation does not survive a move', tr3.ok && q(`select count(*) from public.event_manager_invites where event_id = '${EA}' and accepted_at is null and revoked_at is null`) === '0', tr3.ok ? '' : tr3.err);
}

const bad = checks.filter(x => !x).length;
console.log(`\n${checks.length - bad}/${checks.length} checks passed`);
process.exit(bad ? 1 : 0);
