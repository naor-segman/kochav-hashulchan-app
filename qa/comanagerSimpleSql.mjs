/* 195 follow-up (decisions 19, 20, 21) — 20261230100300_comanager_simple on
 * a real PostgreSQL 16: every migration replayed in order, then this one and
 * everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/d4cm-pg QA_PG_PORT=7294 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/d4cm-pg QA_PG_PORT=7294 node qa/comanagerSimpleSql.mjs
 *   QA_PG_DIR=/tmp/d4cm-pg QA_PG_PORT=7294 node qa/comanagerSimpleSql.mjs --prove-fail
 *
 * What it pins: the confirmed address is the invitation (claim), an
 * unconfirmed or other address takes nothing, the 2-manager and 20-shared
 * ceilings hold, the live-sync pings exist for shared events only and only
 * their managers read them, and a move to the second manager swaps the roles.
 * Acts the way PostgREST does: `set local role authenticated` with
 * `request.jwt.claims`. --prove-fail edits the migration ON DISK from bytes
 * held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261230100300_comanager_simple.sql';
const DB = 'comanagersimple';
const SELF = fileURLToPath(import.meta.url);

// ── prove-fail ───────────────────────────────────────────────────────────────
if (process.argv.includes('--prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  // claim_my_manager_invites' live definition is 20261230100600_round3's
  // (the 14-day expiry): its mutants are aimed there.
  const R3 = '20261230100600_round3.sql';
  const mutants = [
    { name: 'claim ignores the confirmed address', file: R3,
      from: "  me      text := public.my_confirmed_email();", to: "  me      text := (select lower(u.email) from auth.users u where u.id = auth.uid());" },
    { name: 'claim takes any open invitation', file: R3,
      from: "       where inv.email = me\n", to: "       where true\n" },
    { name: 'claim takes a cancelled invitation', file: R3,
      from: "         and inv.accepted_at is null and inv.revoked_at is null\n         and e.user_id <> uid", to: "         and inv.accepted_at is null\n         and e.user_id <> uid" },
    { name: 'claim ignores the 20-shared ceiling', file: R3,
      from: "      if n >= 20 then capped := capped + 1; continue; end if;", to: "" },
    { name: 'claim takes a binned event (both guards)', file: R3,
      from: "        join public.events e on e.id = inv.event_id and e.deleted_at is null\n       where inv.email",
      to: "        join public.events e on e.id = inv.event_id\n       where inv.email",
      also: ["      perform 1 from public.events e where e.id = i.event_id and e.deleted_at is null for update;",
             "      perform 1 from public.events e where e.id = i.event_id for update;"] },
    { name: 'claim leaves the invitation open', file: R3,
      from: "      update public.event_manager_invites set accepted_at = now(), accepted_by = uid where id = i.id;\n", to: "" },
    { name: 'anon may claim', file: R3,
      from: "revoke all on function public.claim_my_manager_invites() from public, anon;", to: "grant execute on function public.claim_my_manager_invites() to anon;" },
    { name: 'pings for every event, shared or not',
      from: "  if new.deleted_at is null\n     and exists (select 1 from public.event_managers m where m.event_id = new.id) then",
      to: "  if new.deleted_at is null then" },
    { name: 'everyone reads the pings',
      from: "  using (event_id in (select public.my_event_ids()));", to: "  using (true);" },
    { name: 'the pings are not published',
      from: "    alter publication supabase_realtime add table public.event_sync_pings;", to: "    null;" },
    { name: 'the ping does not say who saved',
      // Since the review of 30.12 (#4) the saver is v_by — the owner or the second manager.
      from: "    values (new.id, new.version, v_by, now())", to: "    values (new.id, new.version, null, now())" },
    { name: 'a move to the second manager drops the old owner',
      from: "        insert into public.event_managers (event_id, user_id, invited_by)\n        values (new.id, old.user_id, new.user_id)\n        on conflict do nothing;", to: "        null;" },
    { name: 'a move to anyone keeps the second manager',
      from: "    else\n      -- To anyone else: the new owner did not choose the second manager.\n      delete from public.event_managers m where m.event_id = new.id;\n",
      to: "    else\n      null;\n" },
    { name: 'a customer may change an event\'s owner',
      from: "      raise exception 'an event''s owner cannot be changed here' using errcode = '42501';", to: "      null;" },
    { name: 'the transfer does not say it swapped',
      from: "'subscriptions_moved', cardinality(v_subs), 'roles_swapped', v_swap,", to: "'subscriptions_moved', cardinality(v_subs)," },
  ];
  let allRed = true;
  const others = new Map();
  try {
    for (const m of mutants) {
      const target = m.file ? `${MIGDIR}/${m.file}` : file;
      if (m.file && !others.has(target)) others.set(target, readFileSync(target));
      const src = m.file ? others.get(target).toString() : text;
      let mutated = src.split(m.from).join(m.to);
      if (m.also) { const before = mutated; mutated = mutated.split(m.also[0]).join(m.also[1]); if (before === mutated) mutated = src; }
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
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';    // the partner
const S = 'eeeeeeee-0000-4000-8000-00000000000e';    // a stranger
const T = 'dddddddd-0000-4000-8000-00000000000d';    // another account
const U = 'ffffffff-0000-4000-8000-00000000000f';    // an address never confirmed
const ADM = 'adadadad-0000-4000-8000-0000000000ad';  // admin
const EA = '11111111-1111-4111-8111-111111111111';   // A's wedding — to be shared with B
const EA2 = '11111111-1111-4111-8111-111111111112';  // A's henna — invited to U (unconfirmed)
const EA3 = '11111111-1111-4111-8111-111111111113';  // A's third — binned, invited to B
const EA4 = '11111111-1111-4111-8111-111111111114';  // A's fourth — for the ceiling

const invite = (who, email, ev) => sh(`select public.invite_event_manager('${ev}', ${lit(email)})`, who);
const claim = (who) => sh('select public.claim_my_manager_invites()', who);
const canRead = (who, ev = EA) => count(`select 1 from public.events where id = '${ev}'`, who);
const members = (ev = EA) => Number(q(`select count(*) from public.event_managers where event_id = '${ev}'`));
const memberIs = (ev, who) => q(`select count(*) from public.event_managers where event_id = '${ev}' and user_id = '${who}'`) === '1';
const ownerOf = (ev) => q(`select user_id from public.events where id = '${ev}'`);
const bump = (ev, who) => sh(`update public.events set version = version + 1, name = name where id = '${ev}'`, who);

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
q(`insert into public.events (id, user_id, name, type, payload) values
   ('${EA}', '${A}', 'החתונה', 'חתונה', jsonb_build_object('localId', 'loc-a')),
   ('${EA2}', '${A}', 'חינה', 'חינה', jsonb_build_object('localId', 'loc-a2')),
   ('${EA3}', '${A}', 'ברית', 'ברית', jsonb_build_object('localId', 'loc-a3')),
   ('${EA4}', '${A}', 'יום הולדת', 'יום הולדת', jsonb_build_object('localId', 'loc-a4'))`);

// ── 1. grants ────────────────────────────────────────────────────────────────
{
  const r = sh('select public.claim_my_manager_invites()', 'anon');
  pass('anon cannot execute claim_my_manager_invites', !r.ok && r.state === '42501' && /permission denied for function/.test(r.err), r.state + ' ' + (r.err || '').slice(0, 80));
  const anonP = sh('select count(*) from public.event_sync_pings', 'anon');
  pass('anon cannot read the pings', !anonP.ok && anonP.state === '42501', anonP.state);
  const insP = sh(`insert into public.event_sync_pings (event_id, version) values ('${EA}', 99)`, A);
  pass('nobody writes the pings directly — not even the owner', !insP.ok && insP.state === '42501', insP.state);
  const fn = sh('select public.events_sync_ping()', A);
  pass('the ping trigger function is not callable', !fn.ok && fn.state === '42501', fn.state);
  pass('the pings are in the realtime publication',
    q(`select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'event_sync_pings'`) === '1');
  pass('the events table itself is NOT published (large rows, every account)',
    q(`select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'events'`) === '0');
}

// ── 2. the address is the invitation ─────────────────────────────────────────
{
  const nothing = J(claim(B));
  pass('nothing invited: nothing claimed', nothing.claimed.length === 0 && nothing.shared.length === 0, JSON.stringify(nothing));

  J(invite(A, 'B@X.test', EA));
  const sOut = J(claim(S));
  pass('another confirmed account takes nothing', sOut.claimed.length === 0 && members() === 0 && canRead(S) === 0, JSON.stringify(sOut));

  const out = J(claim(B));
  pass('the invited CONFIRMED address claims it — no link, no click', out.claimed.length === 1 && out.claimed[0].event_id === EA && out.claimed[0].name === 'החתונה', JSON.stringify(out));
  pass('…B is now its second manager and reads it', memberIs(EA, B) && canRead(B) === 1);
  pass('…the invitation is closed as accepted by B',
    q(`select count(*) from public.event_manager_invites where event_id = '${EA}' and accepted_by = '${B}' and accepted_at is not null`) === '1');
  pass('…B is told the event is shared', out.shared.includes(EA) && out.shared.length === 1, JSON.stringify(out.shared));
  const ownerView = J(claim(A));
  pass('the owner is told which of their events are shared', ownerView.shared.length === 1 && ownerView.shared[0] === EA && ownerView.claimed.length === 0, JSON.stringify(ownerView));
  const again = J(claim(B));
  pass('claiming again changes nothing', again.claimed.length === 0 && members() === 1, JSON.stringify(again));

  // Unconfirmed.
  J(invite(A, 'u@x.test', EA2));
  const uOut = J(claim(U));
  pass('an UNCONFIRMED address takes nothing', uOut.claimed.length === 0 && members(EA2) === 0 && canRead(U, EA2) === 0, JSON.stringify(uOut));
  pass('…and its invitation stays open for when it is confirmed',
    q(`select count(*) from public.event_manager_invites where event_id = '${EA2}' and accepted_at is null and revoked_at is null`) === '1');
  q(`update auth.users set email_confirmed_at = now() where id = '${U}'`);
  // Round 3 (owner 30.12, 20261230100600_round3): the invitation is good for
  // 14 days — it used to be claimed however old. Past them nothing is
  // claimed, until the owner sends it again.
  q(`update public.event_manager_invites set expires_at = now() - interval '1 day' where event_id = '${EA2}' and accepted_at is null`);
  const uLate = J(claim(U));
  pass('once confirmed, an EXPIRED invitation is not claimed (round 3: 14 days)', uLate.claimed.length === 0 && members(EA2) === 0, JSON.stringify(uLate));
  J(invite(A, 'u@x.test', EA2));
  const uLater = J(claim(U));
  pass('…sent again by the owner, it is claimed', uLater.claimed.length === 1 && memberIs(EA2, U), JSON.stringify(uLater));

  // Cancelled by the owner before the partner signed in.
  q(`delete from public.event_managers where event_id = '${EA2}'`);
  J(invite(A, 't@x.test', EA2));
  J(sh(`select public.remove_event_manager('${EA2}')`, A));
  const tOut = J(claim(T));
  pass('a cancelled invitation is not claimed', tOut.claimed.length === 0 && members(EA2) === 0, JSON.stringify(tOut));

  // A binned event.
  J(invite(A, 'b@x.test', EA3));
  q(`update public.events set deleted_at = now() where id = '${EA3}'`);
  const binned = J(claim(B));
  pass('an invitation to a binned event is not claimed', binned.claimed.length === 0 && members(EA3) === 0, JSON.stringify(binned));
  q(`update public.events set deleted_at = null where id = '${EA3}'`);
  q(`update public.event_manager_invites set revoked_at = now() where event_id = '${EA3}' and accepted_at is null`);

  // Two managers at most: an open invitation to an event that already has its
  // second manager (made behind the functions' back) is left alone.
  q(`insert into public.event_manager_invites (event_id, email, token_hash) values ('${EA}', 's@x.test', md5(random()::text))`);
  const third = claim(S);
  pass('never a third manager', third.ok && J(third).claimed.length === 0 && members(EA) === 1 && memberIs(EA, B) && canRead(S) === 0, third.ok ? third.out : third.err);
  q(`update public.event_manager_invites set revoked_at = now() where event_id = '${EA}' and accepted_at is null`);

  // The 20-shared ceiling.
  const fill = Array.from({ length: 20 }, (_, i) => `'99999999-0000-4000-8000-${String(i).padStart(12, '0')}'`);
  q(`insert into public.events (id, user_id, name, payload) select x::uuid, '${S}', 'x', '{}'::jsonb from unnest(array[${fill.join(',')}]) x`);
  q(`insert into public.event_managers (event_id, user_id) select x::uuid, '${T}' from unnest(array[${fill.join(',')}]) x`);
  J(invite(A, 't@x.test', EA4));
  const capped = J(claim(T));
  pass('past 20 shared events nothing more is claimed, and it says so', capped.claimed.length === 0 && capped.capped === 1 && members(EA4) === 0, JSON.stringify({ claimed: capped.claimed, capped: capped.capped }));
  q(`delete from public.event_managers where user_id = '${T}'`);
  q(`delete from public.events where user_id = '${S}'`);
  q(`update public.event_manager_invites set revoked_at = now() where event_id = '${EA4}' and accepted_at is null`);
}

// ── 3. live sync pings ───────────────────────────────────────────────────────
{
  const v0 = Number(q(`select version from public.events where id = '${EA}'`));
  const r1 = bump(EA, A);
  pass('the owner saves the shared event', r1.ok, r1.err);
  const p1 = q(`select version || '|' || coalesce(updated_by::text, '') from public.event_sync_pings where event_id = '${EA}'`);
  pass('…a ping with the new version and who saved', p1 === `${v0 + 1}|${A}`, p1);
  pass('…the second manager reads it', count(`select 1 from public.event_sync_pings where event_id = '${EA}'`, B) === 1);
  pass('…a stranger does not', count(`select 1 from public.event_sync_pings`, S) === 0);
  const r2 = bump(EA, B);
  const p2 = q(`select version || '|' || coalesce(updated_by::text, '') from public.event_sync_pings where event_id = '${EA}'`);
  pass('the second manager saves: one row, updated, says B', r2.ok && p2 === `${v0 + 2}|${B}` && q(`select count(*) from public.event_sync_pings where event_id = '${EA}'`) === '1', r2.ok ? p2 : r2.err);
  q(`delete from public.event_managers where event_id = '${EA2}'`);
  // Since the review of 30.12 (#6) a manager's ARRIVAL pings once, so the
  // row may exist; what must not happen is a save moving it.
  const pv = () => q(`select coalesce((select version || '|' || updated_at from public.event_sync_pings where event_id = '${EA2}'), 'none')`);
  const before2 = pv();
  bump(EA2, A);
  pass('an event with no second manager makes no ping', pv() === before2, `${before2} → ${pv()}`);
  // Every write moves the version (events_version_monotone), so every save of
  // a shared event pings — including one that sends the same version back.
  sh(`update public.events set name = 'שם חדש' where id = '${EA}'`, A);
  pass('a save that sends the old version still pings (the server bumps it)', q(`select version from public.event_sync_pings where event_id = '${EA}'`) === String(v0 + 3));
}

// ── 4. a move to the second manager swaps the roles ──────────────────────────
{
  const tr = J(sh(`select public.admin_transfer_event('${EA}', 'b@x.test', 'בקשת הזוג')`, ADM));
  pass('moved to its second manager: B owns it', ownerOf(EA) === B && tr.roles_swapped === true, JSON.stringify(tr));
  pass('…and A stays on as its second manager', members(EA) === 1 && memberIs(EA, A) && canRead(A) === 1 && canRead(B) === 1);
  pass('…the audit says the roles were swapped',
    q(`select count(*) from public.admin_audit_log where action = 'event.transfer' and target_id = '${EA}' and (after ->> 'roles_swapped')::boolean`) === '1');
  const aView = J(claim(A));
  pass('…both still see it as shared', aView.shared.includes(EA) && J(claim(B)).shared.includes(EA));

  const tr2 = J(sh(`select public.admin_transfer_event('${EA}', 't@x.test')`, ADM));
  pass('moved to anyone else: as before — the second manager goes', ownerOf(EA) === T && tr2.roles_swapped === false && members(EA) === 0 && canRead(A) === 0 && canRead(B) === 0, JSON.stringify(tr2));

  // Swap again from a fresh share, with an open invitation elsewhere irrelevant.
  q(`insert into public.event_managers (event_id, user_id) values ('${EA}', '${S}')`);
  q(`insert into public.event_manager_invites (event_id, email, token_hash) values ('${EA4}', 'b@x.test', md5(random()::text))`);
  const tr3 = J(sh(`select public.admin_transfer_event('${EA}', 's@x.test')`, ADM));
  pass('a second swap works the same way', ownerOf(EA) === S && memberIs(EA, T) && members(EA) === 1 && tr3.roles_swapped === true, JSON.stringify(tr3));
  // The second manager's update policy does not pin user_id; the trigger does
  // (RLS's WITH CHECK would also catch it here, after the swap drops the
  // membership — the message says which refused it).
  const grab = sh(`update public.events set user_id = '${T}' where id = '${EA}'`, T);
  pass('the second manager still cannot take the event for themselves', !grab.ok && grab.state === '42501' && /owner cannot be changed/.test(grab.err) && ownerOf(EA) === S, grab.ok ? 'it went through' : `${grab.state} ${grab.err}`);
}

const bad = checks.filter(x => !x).length;
console.log(`\n${checks.length - bad}/${checks.length} checks passed`);
process.exit(bad ? 1 : 0);
