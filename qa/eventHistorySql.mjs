/* 195.7a — the event's version history and the recycle bin
 * (20261222100100_event_history) on a real PostgreSQL 16: every migration
 * replayed in order, then this one and everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/n3hist-pg QA_PG_PORT=7231 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/n3hist-pg QA_PG_PORT=7231 node qa/eventHistorySql.mjs
 *   QA_PG_DIR=/tmp/n3hist-pg QA_PG_PORT=7231 node qa/eventHistorySql.mjs --prove-fail
 *
 * Acts the way PostgREST does: `set local role authenticated` (or anon, or
 * service_role) with `request.jwt.claims`. --prove-fail edits the migration ON
 * DISK from bytes held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261222100100_event_history.sql';
const DB = 'eventhistory';
const SELF = fileURLToPath(import.meta.url);
const arg = (k) => process.argv.find(a => a.startsWith(`--${k}`));

// ── prove-fail ───────────────────────────────────────────────────────────────
if (arg('prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  // A mutant may name another migration (`file`), one that re-states this one.
  const others = new Map();
  const mutants = [
    { name: 'the soft delete never cancels the delete',
      from: "  perform public.event_soft_delete_apply(old.id);\n  return null;", to: "  return old;" },
    { name: 'the read policy still shows binned rows',
      from: `alter policy "events: users read own" on public.events\n  using (user_id = (select auth.uid()) and deleted_at is null);`,
      to: `alter policy "events: users read own" on public.events\n  using (user_id = (select auth.uid()));` },
    // 20261230100100_paid_event_lock moves the soft delete's body into
    // event_bin_move (shared with the admin's delete), so the body in force is
    // that one's: the two mutants of it are aimed there.
    { name: 'the guest links stay live in the bin',
      file: '20261230100100_paid_event_lock.sql',
      from: "rsvp_token = null, invite_token = null, gift_token = null, hostess_token = null, collab_token = null,", to: "" },
    // event_apply_version's live definition is 20261230100500's since the
    // review of 30.12 (#3, the records cap); the two mutants of its body are
    // aimed there — a mutant of the original can no longer change anything.
    { name: 'a restore brings back the version\'s old links',
      file: '20261230100500_followup_fixes.sql',
      from: "'albumToken',      e.payload -> 'albumToken',", to: "'albumToken',      v.payload -> 'albumToken'," },
    { name: 'no big-change snapshot',
      from: "  if big then\n    perform public.event_version_capture(old, 'big_change', 'system', new.payload);\n  elsif", to: "  if false then\n  elsif" },
    { name: 'no snapshot when a single guest is removed',
      from: "perform public.event_version_capture(old, 'deletion', 'system', new.payload);", to: "null;" },
    { name: 'no snapshot before a restore',
      file: '20261230100500_followup_fixes.sql',
      from: "  perform public.event_version_capture(e, 'before_restore', p_actor, v.payload);\n", to: "" },
    // 195.7c (20261222100300_event_comanager) re-states this policy as "the
    // events I manage", so the policy in force is that one's: a mutant of the
    // original here can no longer change anything, and is aimed there.
    { name: 'versions readable by the stamped user_id (a moved event leaks)',
      file: '20261222100300_event_comanager.sql',
      from: "alter policy event_versions_owner_select on public.event_versions\n  using (event_id in (select public.my_event_ids()));",
      to: "alter policy event_versions_owner_select on public.event_versions\n  using (user_id = (select auth.uid()));" },
    { name: 'restore_deleted_event ignores the account ceilings',
      from: "  perform public.event_undelete_room(uid, e.id);\n", to: "" },
    { name: 'the version cap removed',
      from: "where x.rn > 40 or x.cum > 40000000", to: "where false" },
    { name: 'restored rows stay tombstoned',
      from: "select m.key, m.value from jsonb_each(merged) m where not (m.key = any(v_ids))", to: "select m.key, m.value from jsonb_each(merged) m" },
    { name: 'the bin overflow deletes the rows (and strands their files) again',
      file: '20261230100100_paid_event_lock.sql',
      from: "  update public.events d set deleted_at = now() - interval '30 days 1 minute'\n   where d.id in (",
      to: "  perform set_config('app.event_hard_delete', 'on', true);\n  delete from public.events d\n   where d.id in (" },
    { name: 'the backstop leaves no heartbeat',
      from: "  values ('event_history_sweep', ne = 0,", to: "  values ('some_other_job', ne = 0," },
    { name: 'the purge queue does not rotate (failing rows starve the rest)',
      from: "order by t.tried_at asc nulls first, e.deleted_at, e.id", to: "order by e.deleted_at, e.id" },
    { name: 'version history outside the account ceiling',
      from: "                   where x.cum > v_max and x.id <> v_id);", to: "                   where false);" },
    { name: 'the admin restore without admin_assert',
      from: /(create or replace function public\.admin_restore_event_version[\s\S]*?)perform public\.admin_assert\('write'\);/, to: '$1' },
  ];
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
const roleOf = (who, aal) => who === 'anon' ? `set local role anon; set local request.jwt.claims = '{"role":"anon"}';`
  : who === 'service' ? `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';`
  : `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated', ...(aal ? { aal } : {}) })}';`;
function sh(sql, who, { aal = null } = {}) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${who ? roleOf(who, aal) : ''} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1], err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr };
}
const J = (r) => { if (!r.ok) throw new Error(r.err); return JSON.parse(r.out || 'null'); };
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';    // host A
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';    // host B (another account)
const ADM = 'adadadad-0000-4000-8000-0000000000ad';  // admin
const C = 'cccccccc-0000-4000-8000-00000000000c';    // host C, whose account is deleted
const EA = '11111111-1111-4111-8111-111111111111';
const EA2 = '11111111-1111-4111-8111-111111111112';
const EB = '22222222-2222-4222-8222-222222222222';
const EC = '33333333-3333-4333-8333-333333333333';

const guests = (n, pre = 'g') => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `${pre}${i + 1}`, name: `אורח ${i + 1}`, count: 1 })));
const tables = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, name: `שולחן ${i + 1}`, capacity: 10 })));
const payload = (g, t = 3, extra = {}) => `jsonb_build_object('localId', 'loc-a', 'guests', ${lit(guests(g))}::jsonb, 'tables', ${lit(tables(t))}::jsonb, 'seating', '{}'::jsonb, 'tokens', jsonb_build_object('rsvp', 'rsvp-token-A-0001'), 'albumToken', 'album-token-A-0001') || ${lit(JSON.stringify(extra))}::jsonb`;
// An edit as the host makes it: PostgREST update under RLS.
const hostUpdate = (who, id, set) => sh(`update public.events set ${set} where id = '${id}'`, who);
const versions = (id) => Number(q(`select count(*) from public.event_versions where event_id = '${id}'`));
const ageVersions = (id, iv) => q(`update public.event_versions set created_at = created_at - interval '${iv}' where event_id = '${id}'`);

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
   ('${A}', 'a@x.test', now(), now()), ('${B}', 'b@x.test', now(), now()),
   ('${ADM}', 'admin@x.test', now(), now()), ('${C}', 'c@x.test', now(), now())`);
q(`update public.profiles set role = 'admin' where id = '${ADM}'`);
q(`insert into public.events (id, user_id, name, type, date, rsvp_token, invite_token, payload) values
   ('${EA}', '${A}', 'החתונה של דנה', 'חתונה', '2027-03-01', 'rsvp-token-A-0001', 'invite-token-A-001', ${payload(20)}),
   ('${EA2}', '${A}', 'חינה', 'חינה', null, null, null, jsonb_build_object('localId', 'loc-a2')),
   ('${EB}', '${B}', 'בר מצווה', 'בר מצווה', null, 'rsvp-token-B-0001', null, jsonb_build_object('localId', 'loc-b', 'guests', ${lit(guests(8))}::jsonb)),
   ('${EC}', '${C}', 'ברית', 'ברית', null, null, null, jsonb_build_object('localId', 'loc-c', 'guests', ${lit(guests(3))}::jsonb))`);
q(`insert into public.rsvp_responses (event_id, guest_name, attending) values ('${EA}', 'אורח', true)`);

// ── 1. grants ────────────────────────────────────────────────────────────────
{
  const anonSel = sh(`select count(*) from public.event_versions`, 'anon');
  pass('anon cannot read event_versions', !anonSel.ok && anonSel.state === '42501', anonSel.state);
  for (const fn of ['restore_event_version(1)', `restore_deleted_event('${EA}')`, 'my_deleted_events()', `forget_deleted_event('${EA}')`,
    `admin_event_versions('${EA}')`, 'admin_restore_event_version(1)', `admin_deleted_events('${A}')`, `admin_restore_deleted_event('${EA}')`]) {
    const r = sh(`select public.${fn}`, 'anon');
    pass(`anon cannot execute ${fn.split('(')[0]}`, !r.ok && r.state === '42501', r.state + ' ' + (r.err || '').slice(0, 80));
  }
  for (const fn of ['event_bin_purge_due(10)', `event_bin_purge_finalize('${EA}')`, 'event_history_sweep()',
    `event_apply_version(1, 'owner')`, `event_undelete('${EA}')`]) {
    const r = sh(`select public.${fn}`, A);
    pass(`a host cannot execute ${fn.split('(')[0]}`, !r.ok && r.state === '42501', r.state);
  }
  const ins = sh(`insert into public.event_versions (event_id, user_id, reason, payload) values ('${EA}', '${A}', 'auto', '{}')`, A);
  pass('a host cannot write a version directly', !ins.ok && ins.state === '42501', ins.state);
  const svc = sh(`select count(*) from public.event_bin_purge_due(10)`, 'service');
  pass('the service role runs the purge listing', svc.ok, svc.err);
}

// ── 2. capture ───────────────────────────────────────────────────────────────
{
  pass('a new event has no versions', versions(EA) === 0);
  let r = hostUpdate(A, EA, `payload = ${payload(20, 3, { note: 1 })}`);
  pass('the first edit of a filled event keeps the row before it (auto)', r.ok && versions(EA) === 1
    && q(`select reason || ':' || guest_rows || ':' || table_count from public.event_versions where event_id = '${EA}'`) === 'auto:20:3', r.err);
  hostUpdate(A, EA, `payload = ${payload(19, 3, { note: 2 })}`);
  pass('a second edit minutes later adds nothing', versions(EA) === 1);
  ageVersions(EA, '3 minutes');
  hostUpdate(A, EA, `payload = ${payload(19, 3, { note: 3 })}`);
  pass('a small edit within 6 hours adds nothing', versions(EA) === 1);
  hostUpdate(A, EA, `payload = ${payload(18, 3, { note: 3.5 })}`);
  pass('removing one guest 3 minutes after the last copy adds nothing', versions(EA) === 1);
  ageVersions(EA, '31 minutes');
  hostUpdate(A, EA, `payload = ${payload(19, 3, { note: 3.6 })}`);
  hostUpdate(A, EA, `payload = ${payload(18, 3, { note: 3.7 })}`);
  pass('removing one guest half an hour after the last copy keeps a deletion snapshot',
    versions(EA) === 2 && q(`select reason || ':' || guest_rows from public.event_versions where event_id = '${EA}' order by id desc limit 1`) === 'deletion:19');
  ageVersions(EA, '3 minutes');
  hostUpdate(A, EA, `payload = ${payload(8, 3, { note: 4 })}`);
  pass('removing 10 of 18 guests keeps a big_change snapshot of the 18',
    versions(EA) === 3 && q(`select reason || ':' || guest_rows from public.event_versions where event_id = '${EA}' order by id desc limit 1`) === 'big_change:18');
  ageVersions(EA, '3 minutes');
  // One at a time: each step is small against the row before it; against the
  // last snapshot (8 guests) it is not.
  for (const g of [7, 6, 5, 4, 3]) hostUpdate(A, EA, `payload = ${payload(g, 3, { step: g })}`);
  pass('a list deleted one row at a time is caught against the last snapshot',
    versions(EA) === 4 && q(`select reason || ':' || guest_rows from public.event_versions where event_id = '${EA}' order by id desc limit 1`) === 'big_change:4',
    q(`select string_agg(reason || ':' || guest_rows, ',' order by id) from public.event_versions where event_id = '${EA}'`));
  ageVersions(EA, '7 hours');
  hostUpdate(A, EA, `payload = ${payload(20, 3, { back: 1 })}`);
  pass('after 6 hours the next edit keeps an auto snapshot', versions(EA) === 5);
  ageVersions(EA, '3 minutes');
  hostUpdate(A, EA, `payload = ${payload(20, 0, { tablesGone: 1 })}`);
  pass('removing all three tables is a big change', q(`select reason || ':' || table_count from public.event_versions where event_id = '${EA}' order by id desc limit 1`) === 'big_change:3');
  const empty = hostUpdate(A, EA2, `payload = jsonb_build_object('localId', 'loc-a2', 'guests', ${lit(guests(2))}::jsonb)`);
  pass('an empty event is not snapshotted on its first fill', empty.ok && versions(EA2) === 0);
  hostUpdate(A, EA, `name = 'החתונה של דנה ויוסי', payload = ${payload(20, 3, { ok: 1 })}`);
}

// ── 3. RLS on versions ───────────────────────────────────────────────────────
{
  const mine = sh(`select count(*) from public.event_versions where event_id = '${EA}'`, A);
  pass('the owner reads their event\'s versions', mine.ok && Number(mine.out) === versions(EA), mine.out);
  const other = sh(`select count(*) from public.event_versions`, B);
  pass('another account reads none of them', other.ok && other.out === '0', other.out);
  // Moved to B (admin transfer): A no longer reads its history, B does.
  q(`update public.events set user_id = '${B}' where id = '${EA}'`);
  const aAfter = sh(`select count(*) from public.event_versions where event_id = '${EA}'`, A);
  const bAfter = sh(`select count(*) from public.event_versions where event_id = '${EA}'`, B);
  pass('a moved event\'s history goes with it', aAfter.out === '0' && Number(bAfter.out) > 0, `${aAfter.out}/${bAfter.out}`);
  q(`update public.events set user_id = '${A}' where id = '${EA}'`);
}

// ── 4. restore + undo ────────────────────────────────────────────────────────
{
  const target = q(`select id from public.event_versions where event_id = '${EA}' and guest_rows = 18 order by id limit 1`);
  // The links were replaced after that version (a leak): the restore keeps the new ones.
  q(`update public.events set rsvp_token = 'rsvp-token-A-NEW1', payload = payload || jsonb_build_object('tokens', jsonb_build_object('rsvp', 'rsvp-token-A-NEW1'), 'albumToken', 'album-token-A-NEW1', 'deletedRows', jsonb_build_object('guests', jsonb_build_object('g12', 1700000000000))) where id = '${EA}'`);
  const before = J(sh(`select jsonb_build_object('v', version, 'n', jsonb_array_length(payload->'guests'), 'name', name) from public.events where id = '${EA}'`));
  const vBefore = versions(EA);
  const notMine = sh(`select public.restore_event_version(${target})`, B);
  pass('another account cannot restore it', !notMine.ok && notMine.state === 'P0002', notMine.state);
  const r = sh(`select public.restore_event_version(${target})`, A);
  pass('the owner restores a version', r.ok, r.err);
  const after = J(sh(`select jsonb_build_object('v', version, 'n', jsonb_array_length(payload->'guests'), 'name', name,
      'rsvp', rsvp_token, 'ptok', payload->'tokens'->>'rsvp', 'album', payload->>'albumToken', 'local', payload->>'localId',
      'restoredAt', payload->'restoredAt', 'updatedAt', payload->'updatedAt', 'pv', payload->'version',
      'tomb12', payload->'deletedRows'->'guests'->'g12', 'tomb20', payload->'deletedRows'->'guests'->'g20') from public.events where id = '${EA}'`));
  pass('the guests are the version\'s (18 of them)', after.n === 18, JSON.stringify(after));
  pass('the version is one past the row it replaced', after.v === before.v + 1 && after.pv === after.v, `${before.v} → ${after.v} (payload ${after.pv})`);
  pass('the CURRENT links are kept', after.rsvp === 'rsvp-token-A-NEW1' && after.ptok === 'rsvp-token-A-NEW1' && after.album === 'album-token-A-NEW1', JSON.stringify(after));
  pass('the local id is kept', after.local === 'loc-a');
  pass('restoredAt and updatedAt are stamped', Number.isFinite(after.restoredAt) && after.restoredAt === after.updatedAt && after.restoredAt > Date.now() - 600000);
  pass('a restored guest is not tombstoned; a guest only the current copy held is', after.tomb12 === null && Number.isFinite(after.tomb20),
    `g12=${after.tomb12} g20=${after.tomb20}`);
  pass('the row before the restore was kept (before_restore, by the owner)', versions(EA) === vBefore + 1
    && q(`select reason || ':' || actor || ':' || guest_rows from public.event_versions where event_id = '${EA}' order by id desc limit 1`) === 'before_restore:owner:20');
  // Undo = restore the before_restore snapshot.
  const undoId = q(`select id from public.event_versions where event_id = '${EA}' and reason = 'before_restore' order by id desc limit 1`);
  const u = sh(`select public.restore_event_version(${undoId})`, A);
  const back = J(sh(`select jsonb_build_object('n', jsonb_array_length(payload->'guests'), 'name', name) from public.events where id = '${EA}'`));
  pass('restoring the before_restore snapshot undoes the restore', u.ok && back.n === 20 && back.name === before.name, JSON.stringify(back));
  const nf = sh(`select public.restore_event_version(999999)`, A);
  pass('an unknown version is not found', !nf.ok && nf.state === 'P0002');
}

// ── 5. admin ─────────────────────────────────────────────────────────────────
{
  const anyV = q(`select id from public.event_versions where event_id = '${EA}' and reason = 'auto' order by id limit 1`);
  const notAdmin = sh(`select public.admin_restore_event_version(${anyV}, 'x')`, A);
  pass('a host cannot use the admin restore', !notAdmin.ok && notAdmin.state === '42501', notAdmin.state);
  const list = J(sh(`select public.admin_event_versions('${EA}')`, ADM));
  pass('the admin lists the versions (no payload in the list)', Array.isArray(list.versions) && list.versions.length === versions(EA)
    && !('payload' in list.versions[0]) && list.deleted_at === null, JSON.stringify(list).slice(0, 200));
  const r = sh(`select public.admin_restore_event_version(${anyV}, 'הלקוח התקשר')`, ADM);
  const res = r.ok ? JSON.parse(r.out) : {};
  pass('the admin restores a version', r.ok && res.audit_id > 0, r.err);
  pass('…and it is in the audit log with the note',
    q(`select action || '|' || target_id || '|' || note from public.admin_audit_log where id = ${res.audit_id || 0}`) === `event.restore_version|${EA}|הלקוח התקשר`);
  pass('…and the snapshot before it says admin', q(`select actor from public.event_versions where event_id = '${EA}' and reason = 'before_restore' order by id desc limit 1`) === 'admin');
}

// ── 6. the bin ───────────────────────────────────────────────────────────────
{
  const del = sh(`delete from public.events where id = '${EA}'`, A);
  const row = J(sh(`select jsonb_build_object('d', deleted_at is not null, 'rsvp', rsvp_token, 'inv', invite_token, 'dt', deleted_tokens, 'album', payload->'albumToken') from public.events where id = '${EA}'`));
  pass('a host\'s DELETE keeps the row, marked deleted', del.ok && row?.d === true, JSON.stringify(row));
  pass('the links are moved aside', row.rsvp === null && row.inv === null && row.album === null
    && row.dt?.rsvp === 'rsvp-token-A-NEW1' && row.dt?.album === 'album-token-A-NEW1', JSON.stringify(row.dt));
  const seen = sh(`select count(*) from public.events where id = '${EA}'`, A);
  pass('the owner no longer sees it in the events table', seen.out === '0');
  const pub = sh(`select public.public_event_by_token('rsvp', 'rsvp-token-A-NEW1')`, 'anon');
  pass('the guest page finds nothing', pub.ok && (pub.out === '' || pub.out === 'null'), pub.out?.slice(0, 80));
  const album = sh(`select public.album_event_id('album-token-A-NEW1')`);
  pass('the album link finds nothing', album.ok && album.out === '', album.out || album.err);
  pass('the guests\' answers stay with it', q(`select count(*) from public.rsvp_responses where event_id = '${EA}'`) === '1');
  const upd = sh(`update public.events set name = 'x' where id = '${EA}' returning id`, A);
  pass('a stale device\'s update matches nothing', upd.ok && upd.out === '', upd.out);
  const bin = J(sh(`select public.my_deleted_events()`, A));
  pass('it is in the owner\'s bin with its date of purge', bin.length === 1 && bin[0].id === EA && bin[0].local_id === 'loc-a' && bin[0].purge_at, JSON.stringify(bin).slice(0, 160));
  pass('another account\'s bin is empty', J(sh(`select public.my_deleted_events()`, B)).length === 0);
  const vRead = sh(`select count(*) from public.event_versions where event_id = '${EA}'`, A);
  pass('a binned event\'s versions are hidden', vRead.out === '0');
  const vRestore = sh(`select public.restore_event_version(${q(`select id from public.event_versions where event_id = '${EA}' order by id limit 1`)})`, A);
  pass('…and cannot be restored while it is in the bin', !vRestore.ok && vRestore.state === 'P0002');
  const notMine = sh(`select public.restore_deleted_event('${EA}')`, B);
  pass('another account cannot take it out', !notMine.ok && notMine.state === 'P0002');
  const r = sh(`select public.restore_deleted_event('${EA}')`, A);
  const back = J(sh(`select jsonb_build_object('d', deleted_at, 'rsvp', rsvp_token, 'inv', invite_token, 'album', payload->>'albumToken', 'dt', deleted_tokens) from public.events where id = '${EA}'`));
  pass('the owner takes it out of the bin, links and all', r.ok && back.d === null && back.rsvp === 'rsvp-token-A-NEW1'
    && back.inv === 'invite-token-A-001' && back.album === 'album-token-A-NEW1' && back.dt === null, r.err || JSON.stringify(back));
  const pub2 = sh(`select public.public_event_by_token('rsvp', 'rsvp-token-A-NEW1') is not null`, 'anon');
  pass('the guest page works again', pub2.out === 't');
  pass('versions are readable again', Number(sh(`select count(*) from public.event_versions where event_id = '${EA}'`, A).out) > 0);
  // The admin's side.
  sh(`delete from public.events where id = '${EA}'`, A);
  const adm = J(sh(`select public.admin_deleted_events('${A}')`, ADM));
  pass('the admin sees the customer\'s bin', adm.length === 1 && adm[0].restorable === true);
  const notAdmin = sh(`select public.admin_restore_deleted_event('${EA}', null)`, A);
  pass('a host cannot use the admin undelete', !notAdmin.ok && notAdmin.state === '42501');
  const ar = J(sh(`select public.admin_restore_deleted_event('${EA}', 'בקשה בטלפון')`, ADM));
  pass('the admin takes it out, logged', ar.audit_id > 0 && q(`select action from public.admin_audit_log where id = ${ar.audit_id}`) === 'event.undelete'
    && q(`select deleted_at is null from public.events where id = '${EA}'`) === 't');
  // A client cannot write the bin's columns.
  sh(`update public.events set deleted_at = now(), deleted_tokens = '{"rsvp":"zz"}' where id = '${EA}'`, A);
  pass('a host cannot set deleted_at / deleted_tokens', q(`select (deleted_at is null and deleted_tokens is null)::text from public.events where id = '${EA}'`) === 'true');
  const hidden = sh(`insert into public.events (user_id, name, deleted_at) values ('${A}', 'נסתר', now()) returning deleted_at`, A);
  pass('a host cannot insert a row already "deleted"', hidden.ok && hidden.out === '', hidden.err || hidden.out);
  q(`delete from public.events where name = 'נסתר'`);
}

// ── 7. ceilings ──────────────────────────────────────────────────────────────
{
  q(`insert into public.app_settings (id, max_events_per_user) values ('00000000-0000-0000-0000-000000000001', 2) on conflict (id) do update set max_events_per_user = 2`);
  const third = sh(`insert into public.events (user_id, name) values ('${A}', 'שלישי')`, A);
  pass('at the ceiling a third event is refused', !third.ok && /event_quota:count/.test(third.err), third.err?.slice(0, 80));
  sh(`delete from public.events where id = '${EA2}'`, A);
  const after = sh(`insert into public.events (user_id, name) values ('${A}', 'שלישי') returning id`, A);
  pass('an event in the bin does not count toward the ceiling', after.ok, after.err);
  const back = sh(`select public.restore_deleted_event('${EA2}')`, A);
  pass('…so taking it out at the ceiling is refused with event_quota:count', !back.ok && /event_quota:count/.test(back.err), back.err?.slice(0, 80));
  q(`update public.app_settings set max_events_per_user = 500 where id = '00000000-0000-0000-0000-000000000001'`);
  const ok = sh(`select public.restore_deleted_event('${EA2}')`, A);
  pass('with room it comes back', ok.ok, ok.err);
  q(`delete from public.events where name = 'שלישי'`);
}

// ── 8. retention ─────────────────────────────────────────────────────────────
{
  q(`insert into public.event_versions (event_id, user_id, reason, guest_rows, size, payload, created_at)
     select '${EB}', '${B}', 'auto', 8, 100, '{}'::jsonb, now() - (g || ' hours')::interval from generate_series(10, 54) g`);
  q(`insert into public.event_versions (event_id, user_id, reason, size, payload, created_at) values ('${EB}', '${B}', 'auto', 100, '{}', now() - interval '31 days')`);
  hostUpdate(B, EB, `payload = jsonb_build_object('localId', 'loc-b', 'guests', ${lit(guests(8))}::jsonb, 'n', 1)`);
  pass('at most 40 versions per event, the newest kept', versions(EB) === 40
    && q(`select (min(created_at) > now() - interval '30 days')::text from public.event_versions where event_id = '${EB}'`) === 'true', versions(EB));
  q(`insert into public.event_versions (event_id, user_id, reason, size, payload, created_at) values ('${EB}', '${B}', 'auto', 100, '{}', now() - interval '31 days')`);
  const sw = J(sh(`select public.event_history_sweep()`));
  pass('the nightly sweep removes versions past 30 days', sw.versions >= 1 && q(`select count(*) from public.event_versions where created_at < now() - interval '30 days'`) === '0', JSON.stringify(sw));
  // Bytes: two big versions beyond 40 MB → the older goes.
  q(`delete from public.event_versions where event_id = '${EB}'`);
  q(`insert into public.event_versions (event_id, user_id, reason, size, payload, created_at) values
     ('${EB}', '${B}', 'auto', 25000000, '{}', now() - interval '8 hours'), ('${EB}', '${B}', 'auto', 25000000, '{}', now() - interval '7 hours')`);
  hostUpdate(B, EB, `payload = jsonb_build_object('localId', 'loc-b', 'guests', ${lit(guests(8))}::jsonb, 'n', 2)`);
  pass('at most 40 MB of versions per event', q(`select count(*) from public.event_versions where event_id = '${EB}' and size = 25000000`) === '1');

  // 195 review #5: the account's storage ceiling holds for the history too —
  // across events, the account's oldest versions go first. 1 MB: the new
  // copy of EB2 + b-new + b2-mid fit (≈800 kB); b-old (another event, the
  // oldest) is over it and goes — the per-event 40 MB alone would keep it.
  const EB2 = '22222222-2222-4222-8222-222222222223';
  q(`insert into public.events (id, user_id, name, payload) values ('${EB2}', '${B}', 'שני', jsonb_build_object('localId', 'loc-b2', 'guests', ${lit(guests(8))}::jsonb))`);
  q(`delete from public.event_versions where event_id in ('${EB}', '${EB2}')`);
  q(`insert into public.event_versions (event_id, user_id, reason, size, payload, created_at) values
     ('${EB}',  '${B}', 'auto', 400000, '{"tag":"b-old"}', now() - interval '9 hours'),
     ('${EB2}', '${B}', 'auto', 400000, '{"tag":"b2-mid"}', now() - interval '8 hours'),
     ('${EB}',  '${B}', 'auto', 400000, '{"tag":"b-new"}', now() - interval '7 hours'),
     ('${EA}',  '${A}', 'auto', 400000, '{"tag":"a-other-account"}', now() - interval '10 hours')`);
  q(`insert into public.app_settings (id, max_user_payload_bytes) values ('00000000-0000-0000-0000-000000000001', 1000000)
     on conflict (id) do update set max_user_payload_bytes = 1000000`);
  hostUpdate(B, EB2, `payload = jsonb_build_object('localId', 'loc-b2', 'guests', ${lit(guests(8))}::jsonb, 'n', 9)`);
  const tags = J(sh(`select coalesce(jsonb_agg(payload ->> 'tag' order by created_at), '[]') from public.event_versions where user_id = '${B}' and payload ? 'tag'`));
  const newest = q(`select count(*) from public.event_versions where event_id = '${EB2}' and not (payload ? 'tag')`);
  pass('the account\'s storage ceiling holds for version history: its oldest versions go first, across events',
    JSON.stringify(tags) === '["b2-mid","b-new"]' && newest === '1', JSON.stringify({ tags, newest }));
  pass('…and another account\'s history is untouched', q(`select count(*) from public.event_versions where payload ->> 'tag' = 'a-other-account'`) === '1');
  q(`update public.app_settings set max_user_payload_bytes = 100000000 where id = '00000000-0000-0000-0000-000000000001'`);
  q(`delete from public.event_versions where payload ? 'tag'`);
  q(`delete from public.events where id = '${EB2}'`);
}

// ── 9. the purge ─────────────────────────────────────────────────────────────
{
  q(`insert into storage.buckets (id, name, public) values ('event-site', 'event-site', true), ('event-album', 'event-album', true), ('vendor-files', 'vendor-files', false) on conflict do nothing`);
  q(`insert into storage.objects (bucket_id, name) values ('event-site', '${EB}/cover.jpg'), ('vendor-files', '${EB}/v1/quote.pdf'), ('event-site', '${EA}/x.jpg')`);
  sh(`delete from public.events where id = '${EB}'`, B);
  let due = J(sh(`select coalesce(jsonb_agg(event_id), '[]') from public.event_bin_purge_due(10)`, 'service'));
  pass('a freshly binned event is not due', !due.includes(EB));
  const early = sh(`select public.event_bin_purge_finalize('${EB}')`, 'service').out;
  pass('finalize refuses an event that is not due', early === 'f' && q(`select count(*) from public.events where id = '${EB}'`) === '1');
  q(`update public.events set deleted_at = now() - interval '31 days' where id = '${EB}'`);
  const rows = J(sh(`select coalesce(jsonb_agg(jsonb_build_object('id', event_id, 'o', objects)), '[]') from public.event_bin_purge_due(10)`, 'service'));
  const mine = rows.find(r => r.id === EB);
  pass('after 30 days it is due, with its own files only', mine && mine.o.length === 2 && mine.o.every(o => o.name.startsWith(EB)), JSON.stringify(rows));
  const binList = J(sh(`select public.my_deleted_events()`, B));
  pass('…and it has left the owner\'s bin', binList.length === 0);
  const fin = sh(`select public.event_bin_purge_finalize('${EB}')`, 'service').out;
  pass('finalize deletes it for good, versions and answers with it', fin === 't' && q(`select count(*) from public.events where id = '${EB}'`) === '0'
    && versions(EB) === 0);
  // "למחוק לצמיתות" from the bin.
  sh(`delete from public.events where id = '${EA2}'`, A);
  const f = sh(`select public.forget_deleted_event('${EA2}')`, A);
  due = J(sh(`select coalesce(jsonb_agg(event_id), '[]') from public.event_bin_purge_due(10)`, 'service'));
  pass('"למחוק לצמיתות" makes it due tonight and takes it off the bin', f.ok && due.includes(EA2) && J(sh(`select public.my_deleted_events()`, A)).length === 0, f.err);
  const late = sh(`select public.restore_deleted_event('${EA2}')`, A);
  pass('…and it can no longer be taken out', !late.ok && late.state === 'P0002');
  // The backstop.
  q(`update public.events set deleted_at = now() - interval '38 days' where id = '${EA2}'`);
  const sw = J(sh(`select public.event_history_sweep()`));
  pass('the nightly backstop removes a binned row past 37 days', sw.events === 1 && q(`select count(*) from public.events where id = '${EA2}'`) === '0', JSON.stringify(sw));
  // 195 review #3: the backstop is the one path that deletes before the files
  // — it says so, with the ids, where the admin's health check can read it.
  const hb = JSON.parse(q(`select jsonb_build_object('ok', ok, 'ids', detail -> 'event_ids') from public.system_heartbeat where key = 'event_history_sweep'`) || 'null');
  pass('…and leaves a heartbeat saying which event it took before its files', hb && hb.ok === false && hb.ids.includes(EA2), JSON.stringify(hb));
  J(sh(`select public.event_history_sweep()`));
  pass('…a night with nothing for the backstop is ok again', q(`select ok::text from public.system_heartbeat where key = 'event_history_sweep'`) === 'true');
}

// ── 9b. a purge that keeps failing does not starve the rest (195 review #8) ──
{
  q(`insert into public.events (id, user_id, name, deleted_at) values
     ('44444444-4444-4444-8444-444444444441', '${B}', 'q1', now() - interval '35 days'),
     ('44444444-4444-4444-8444-444444444442', '${B}', 'q2', now() - interval '34 days'),
     ('44444444-4444-4444-8444-444444444443', '${B}', 'q3', now() - interval '33 days')`);
  const batch = () => J(sh(`select coalesce(jsonb_agg(event_id), '[]') from public.event_bin_purge_due(2)`, 'service'));
  const first = batch();
  // Neither is finalized — their removal "failed". The next night:
  const second = batch();
  pass('a row handed out and not purged goes to the back of the queue', first.length === 2 && second[0] === '44444444-4444-4444-8444-444444444443'
    && !first.includes(second[0]), JSON.stringify({ first, second }));
  pass('…with its tries counted', q(`select tries from public.event_bin_purge_tries where event_id = '44444444-4444-4444-8444-444444444441'`) === '2');
  for (const id of ['1', '2', '3']) sh(`select public.event_bin_purge_finalize('44444444-4444-4444-8444-44444444444${id}')`, 'service');
  pass('finalize takes the stamp with the row', q(`select count(*) from public.event_bin_purge_tries`) === '0');
  const tbl = sh(`select count(*) from public.event_bin_purge_tries`, B);
  pass('a host cannot read the purge queue', !tbl.ok && tbl.state === '42501', tbl.state);
}

// ── 10. the bin's ceiling, and real deletes ─────────────────────────────────
{
  q(`insert into public.events (user_id, name) select '${B}', 'e' || g from generate_series(1, 32) g`);
  for (let i = 0; i < 4; i++) {
    sh(`delete from public.events where id in (select id from public.events where user_id = '${B}' and deleted_at is null and name like 'e%' order by name limit 8)`, B);
  }
  const inBin = q(`select count(*) from public.events where user_id = '${B}' and deleted_at > now() - interval '30 days'`);
  pass('at most 30 events in the bin', inBin === '30' && J(sh(`select public.my_deleted_events()`, B)).length === 30, inBin);
  // 195 review #3: the two beyond it are not deleted on the spot (their files
  // would be stranded) — they are due tonight, files first, then the row.
  const over = JSON.parse(q(`select coalesce(jsonb_agg(id), '[]') from public.events where user_id = '${B}' and deleted_at <= now() - interval '30 days'`));
  const dueNow = J(sh(`select coalesce(jsonb_agg(event_id), '[]') from public.event_bin_purge_due(50)`, 'service'));
  pass('…the oldest beyond it are made due for the purge, not deleted with their files', over.length === 2 && over.every(id => dueNow.includes(id)), JSON.stringify({ over: over.length, due: dueNow.length }));
  const viaService = sh(`delete from public.events where id = '${EA}'`, 'service');
  pass('a service-role delete is a real delete', viaService.ok && q(`select count(*) from public.events where id = '${EA}'`) === '0');
  const cascade = sh(`delete from auth.users where id = '${C}'`);
  pass('deleting an account deletes its events for real (the cascade)', cascade.ok && q(`select count(*) from public.events where id = '${EC}'`) === '0', cascade.err);
}

const failed = checks.filter(c => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
