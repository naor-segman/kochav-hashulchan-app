/* The records block — 20261230100400_records_block (WORKPLAN 195, decisions
 * 27 / 27b / 28) — on a real PostgreSQL 16: every earlier migration replayed in
 * order, then this one and everything after it applied TWICE.
 *
 *   QA_PG_DIR=/tmp/d5rec-pg QA_PG_PORT=7285 bash qa/migrationFlight/pgstart.sh
 *   QA_PG_DIR=/tmp/d5rec-pg QA_PG_PORT=7285 node qa/recordsBlockSql.mjs
 *   QA_PG_DIR=/tmp/d5rec-pg QA_PG_PORT=7285 node qa/recordsBlockSql.mjs --prove-fail
 *
 * Acts the way PostgREST does: `set local role authenticated|anon|service_role`
 * with `request.jwt.claims`. --prove-fail edits the migration ON DISK from
 * bytes held in memory and writes them back in a finally.
 */
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { newDb, applyAll, allMigs, runScript, mig, psql, MIGDIR, HOST, PORT } from './migrationFlight/lib.mjs';

const NEW = '20261230100400_records_block.sql';
const DB = 'recordsblock';
const SELF = fileURLToPath(import.meta.url);

// ── prove-fail ───────────────────────────────────────────────────────────────
if (process.argv.includes('--prove-fail')) {
  const file = `${MIGDIR}/${NEW}`;
  const orig = readFileSync(file);
  const text = orig.toString();
  const mutants = [
    { name: 'the declined are left out again',
      from: /(create or replace function public\.event_records_used[\s\S]*?where jsonb_typeof\(g\) = 'object')/, to: "$1 and coalesce(g ->> 'rsvp', '') <> 'declined'" },
    { name: 'used-then-deleted rows are not counted',
      from: 'select public.event_records_used(p_payload) + public.event_used_deleted(p_event, p_payload)', to: 'select public.event_records_used(p_payload)' },
    { name: 'the events trigger is not created',
      from: /create trigger trg_events_records_cap[\s\S]*?execute function public\.events_records_cap\(\);/, to: '' },
    { name: 'admins are not exempt',
      from: 'if (select auth.uid()) is null or public.is_admin() then return null; end if;', to: 'if (select auth.uid()) is null then return null; end if;' },
    { name: 'an edit of an over-allowance event is refused (no "not adding" pass)',
      from: 'if v_new <= v_old then return null; end if;', to: '' },
    { name: 'the second manager is measured against nothing',
      from: /if p_owner is distinct from \(select auth\.uid\(\)\) and not exists \(\s*select 1 from public\.event_managers m where m\.event_id = p_event and m\.user_id = \(select auth\.uid\(\)\)\) then\s*return null;\s*end if;/, to: 'if p_owner is distinct from (select auth.uid()) then return null; end if;' },
    { name: 'the collab trigger is not created',
      from: /create trigger trg_collab_guests_records_cap[\s\S]*?execute function public\.collab_guests_records_cap\(\);/, to: '' },
    { name: 'the collab trigger blocks edits of an existing row',
      // collab_guests_records_cap's live definition is 20261230100600_round3's
      // (the event day, round 3): a mutant of the original changes nothing.
      file: '20261230100600_round3.sql',
      from: 'if exists (select 1 from public.collab_guests c where c.id = new.id) then return new; end if;', to: '' },
    { name: 'mark_records_used granted to authenticated',
      from: 'grant execute on function public.mark_records_used(uuid, text[]) to service_role;', to: 'grant execute on function public.mark_records_used(uuid, text[]) to service_role, authenticated;' },
    { name: 'the free package is 200',
      from: 'as $$ select 100 $$;', to: 'as $$ select 200 $$;' },
  ];
  let allRed = true;
  const others = new Map();
  try {
    for (const m of mutants) {
      // `file`: a mutant of a function whose live definition is in a later
      // migration is aimed there.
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
  : who === 'service' ? `set local role service_role; set local request.jwt.claims = '{"role":"service_role"}';`
  : `set local role authenticated; set local request.jwt.claims = '${JSON.stringify({ sub: who, role: 'authenticated' })}';`;
function sh(sql, who) {
  const r = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-v', 'ON_ERROR_STOP=1'],
    { input: `\\set VERBOSITY verbose\nbegin; ${roleOf(who)} ${sql}; commit;`, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status === 0) return { ok: true, out: r.stdout.trim() };
  return { ok: false, state: (r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1],
    err: (r.stderr.match(/ERROR:\s+[0-9A-Z]{5}:\s*([^\n]*)/) || [])[1] || r.stderr,
    hint: (r.stderr.match(/HINT:\s*([^\n]*)/) || [])[1] || '' };
}
const J = (r) => { if (!r.ok) throw new Error(`${r.state} ${r.err}`); return JSON.parse(r.out || 'null'); };
const lit = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`;
const list = (n, from = 0, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `g${from + i}`, name: `אורח ${from + i}`, ...extra }));
const save = (who, ev, guests) => sh(`update public.events set payload = ${lit({ guests })} where id = '${ev}'`, who);
const count = (ev) => Number(q(`select jsonb_array_length(payload -> 'guests') from public.events where id = '${ev}'`));

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';   // admin
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';   // customer
const M = 'dddddddd-0000-4000-8000-00000000000d';   // B's second manager on EP
const C = 'cccccccc-0000-4000-8000-00000000000c';   // a stranger
const EF = '11111111-1111-4111-8111-111111111111';  // B, free (100)
const EP = '22222222-2222-4222-8222-222222222222';  // B, bought for 150, paid ₪…
const EG = '33333333-3333-4333-8333-333333333333';  // B, an admin grant with no number
const EN = '55555555-5555-4555-8555-555555555555';  // B, inserted by the test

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

q(`insert into auth.users (id, email) values ('${A}', 'admin@x.test'), ('${B}', 'b@x.test'), ('${M}', 'm@x.test'), ('${C}', 'c@x.test')`);
q(`update public.profiles set role = 'admin' where id = '${A}'`);
q(`insert into public.events (id, user_id, name, type, payload, collab_token) values
   ('${EF}', '${B}', 'חינם', 'חתונה', ${lit({ guests: list(99) })}, 'collab-token-free-1'),
   ('${EP}', '${B}', 'שולם', 'חתונה', ${lit({ guests: list(150) })}, null),
   ('${EG}', '${B}', 'מתנה', 'חתונה', ${lit({ guests: list(10) })}, null)`);
q(`insert into public.subscriptions (user_id, event_id, plan, status, records, amount_paid, receipt_number) values
   ('${B}', '${EP}', 'pro', 'active', 150, 15900, 'R-1001'),
   ('${B}', '${EG}', 'pro', 'active', null, null, null)`);
q(`insert into public.event_managers (event_id, user_id) values ('${EP}', '${M}')`);

// ── 1. the shape ─────────────────────────────────────────────────────────────
{
  const cols = q(`select string_agg(column_name || ':' || data_type || ':' || is_nullable, ',' order by column_name)
                    from information_schema.columns where table_name = 'subscriptions' and column_name in ('amount_paid', 'receipt_number')`);
  pass('subscriptions.amount_paid integer + receipt_number text, both nullable', cols === 'amount_paid:integer:YES,receipt_number:text:YES', cols);
  const cmt = q(`select count(*) from pg_description d join pg_attribute a on a.attrelid = d.objoid and a.attnum = d.objsubid
                  where d.objoid = 'public.subscriptions'::regclass and a.attname in ('amount_paid', 'receipt_number') and d.description ilike '%webhook%'`);
  pass('both columns carry a comment naming the payment webhook', cmt === '2', cmt);
  const neg = spawnSync('psql', ['-X', '-h', HOST, '-p', PORT, '-U', 'postgres', '-d', DB, '-tAq', '-c', `update public.subscriptions set amount_paid = -1 where event_id = '${EP}'`], { encoding: 'utf8' });
  pass('a negative amount is refused by the CHECK', neg.status !== 0 && /amount_paid_range/.test(neg.stderr), neg.stderr.trim().slice(0, 100));
  const rls = q(`select relrowsecurity::text || ':' || (select count(*) from pg_policies where tablename = 'event_used_records') from pg_class where oid = 'public.event_used_records'::regclass`);
  pass('event_used_records: RLS on, no policies', rls === 'true:0', rls);
  const tp = q(`select has_table_privilege('authenticated', 'public.event_used_records', 'select')::text || has_table_privilege('anon', 'public.event_used_records', 'insert')::text`);
  pass('event_used_records: no grant to authenticated or anon', tp === 'falsefalse', tp);
  const direct = sh(`insert into public.event_used_records (event_id, guest_id) values ('${EF}', 'g1')`, B);
  pass('a customer cannot mark a row used directly', !direct.ok && direct.state === '42501', `${direct.state} ${direct.err}`);
}

// ── 2. grants ────────────────────────────────────────────────────────────────
{
  const g = (f, role) => q(`select has_function_privilege('${role}', 'public.${f}', 'execute')`) === 't';
  const pub = (f) => q(`select exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where p.oid = 'public.${f}'::regprocedure and x.grantee = 0)`) === 't';
  pass('event_records_refusal: authenticated yes, anon no, PUBLIC no', g('event_records_refusal(uuid, uuid, jsonb, jsonb)', 'authenticated') && !g('event_records_refusal(uuid, uuid, jsonb, jsonb)', 'anon') && !pub('event_records_refusal(uuid, uuid, jsonb, jsonb)'));
  pass('mark_records_used: service_role only', g('mark_records_used(uuid, text[])', 'service_role') && !g('mark_records_used(uuid, text[])', 'authenticated') && !g('mark_records_used(uuid, text[])', 'anon') && !pub('mark_records_used(uuid, text[])'));
  for (const f of ['free_package_records()', 'payload_guest_ids(jsonb)', 'event_used_deleted(uuid, jsonb)', 'event_records_count(uuid, jsonb)',
                   'event_purchased_amount(uuid)', 'event_record_allowance(uuid, uuid)', 'events_records_cap()', 'collab_guests_records_cap()', 'event_records_used(jsonb)']) {
    pass(`${f}: internal — nobody`, !g(f, 'authenticated') && !g(f, 'anon') && !pub(f));
  }
  const defs = q(`select string_agg(p.proname || '=' || coalesce(array_to_string(p.proconfig, ','), ''), '|' order by p.proname)
                    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.proname in
                    ('event_used_deleted', 'event_records_count', 'event_purchased_amount', 'event_record_allowance', 'mark_records_used',
                     'event_records', 'admin_event_records', 'event_records_refusal', 'collab_guests_records_cap')`);
  pass('9 definer functions, each pins search_path = public, pg_temp', defs.split('|').length === 9 && defs.split('|').every(x => /=search_path=public, pg_temp$/.test(x)), defs);
  const inv = q(`select prosecdef from pg_proc where oid = 'public.events_records_cap'::regproc`);
  pass('events_records_cap is SECURITY INVOKER (current_user is the writer)', inv === 'f');
}

// ── 3. what counts (27b) ─────────────────────────────────────────────────────
{
  q(`update public.events set payload = ${lit({ guests: [...list(97), { id: 'd1', name: 'לא מגיע', rsvp: 'declined' }, { id: 'd2', name: 'לא מגיעה', rsvp: 'declined', count: 3 }] })} where id = '${EF}'`);
  const r = J(sh(`select public.admin_event_records('${EF}')`, A));
  pass('admin read: 99 rows with two declined → used 99 (the declined count)', r?.used === 99, JSON.stringify(r));
  const owner = J(sh(`select public.event_records('${EF}')`, B));
  pass('event_records: plan free, used_ids [], paid null', owner?.plan === 'free' && Array.isArray(owner.used_ids) && owner.used_ids.length === 0 && owner.paid === null, JSON.stringify(owner));
  const paid = J(sh(`select public.event_records('${EP}')`, B));
  pass('event_records on the bought event: purchased 150, paid 15900 agorot', paid?.purchased === 150 && paid.paid === 15900, JSON.stringify(paid));
  const mgr = J(sh(`select public.event_records('${EP}')`, M));
  pass('… and the second manager reads the same numbers', mgr?.purchased === 150 && mgr.paid === 15900, JSON.stringify(mgr));
  pass('a stranger reads null', J(sh(`select public.event_records('${EP}')`, C)) === null);

  // The hook.
  const asCust = sh(`select public.mark_records_used('${EF}', array['g1'])`, B);
  pass('a customer cannot call the sender hook', !asCust.ok && asCust.state === '42501', `${asCust.state} ${asCust.err}`);
  const marked = sh(`select public.mark_records_used('${EF}', array['g1', 'g2', 'g2', 'nope', null])`, 'service');
  pass('the service role marks g1, g2 (a duplicate and an id not on the list ignored) → 2', marked.ok && marked.out === '2', JSON.stringify(marked));
  const again = sh(`select public.mark_records_used('${EF}', array['g1'])`, 'service');
  pass('marking again → 0 (the first mark stays)', again.ok && again.out === '0');
  const ids = J(sh(`select public.event_records('${EF}')`, B));
  pass('event_records.used_ids → ["g1","g2"]', JSON.stringify(ids.used_ids) === '["g1","g2"]', JSON.stringify(ids.used_ids));
  // g1 (messaged) and g3 (never messaged) deleted by the owner.
  const keep = [...list(97), { id: 'd1', name: 'x', rsvp: 'declined' }, { id: 'd2', name: 'y', rsvp: 'declined' }].filter(x => x.id !== 'g1' && x.id !== 'g3');
  const del = save(B, EF, keep);
  pass('the owner deletes two rows (always allowed)', del.ok, `${del.state} ${del.err}`);
  const r2 = J(sh(`select public.admin_event_records('${EF}')`, A));
  pass('used = 97 live + 1 messaged-then-deleted (g1); g3, deleted before any message, is gone → 98', r2?.used === 98, JSON.stringify(r2));
}

// ── 4. the events trigger (27) ───────────────────────────────────────────────
{
  // EF: 97 live + g1 used-and-deleted = 98 of 100.
  const cur = JSON.parse(q(`select payload -> 'guests' from public.events where id = '${EF}'`));
  const add1 = save(B, EF, [...cur, { id: 'n1', name: 'חדש 1' }]);
  pass('98 → 99: passes', add1.ok, `${add1.state} ${add1.err}`);
  const add2 = save(B, EF, [...cur, { id: 'n1', name: 'חדש 1' }, { id: 'n2', name: 'חדש 2' }]);
  pass('99 → 100: passes (100% is allowed, past it is not)', add2.ok, `${add2.state} ${add2.err}`);
  const full = JSON.parse(q(`select payload -> 'guests' from public.events where id = '${EF}'`));
  const add3 = save(B, EF, [...full, { id: 'n3', name: 'חדש 3' }]);
  pass('100 → 101: refused, event_quota:records', !add3.ok && /event_quota:records/.test(add3.err), `${add3.state} ${add3.err}`);
  pass('… with the Hebrew hint', /הגעתם למספר הרשומות בחבילה/.test(add3.hint), add3.hint);
  pass('… and nothing was written', count(EF) === 99);   // 97 + n1 + n2 live
  const g1back = save(B, EF, [...full, { id: 'g1', name: 'חזר' }]);
  pass('re-adding the messaged-and-deleted row g1 does not add a record → passes', g1back.ok, `${g1back.state} ${g1back.err}`);
  const now = JSON.parse(q(`select payload -> 'guests' from public.events where id = '${EF}'`));
  const edit = save(B, EF, now.map((x, i) => (i < 30 ? { ...x, rsvp: 'confirmed', count: 2, name: x.name + '!' } : x)));
  pass('at 100%: RSVP answers / edits of 30 rows → passes', edit.ok, `${edit.state} ${edit.err}`);
  const swap = save(B, EF, [...now.slice(1), { id: 'n9', name: 'במקום' }]);
  pass('at 100%: delete one + add one in the same save (count unchanged) → passes', swap.ok, `${swap.state} ${swap.err}`);
  const seat = sh(`update public.events set payload = payload || '{"seating":{"g5":"t1"}}'::jsonb where id = '${EF}'`, B);
  pass('a save that does not touch the list → passes', seat.ok, `${seat.state} ${seat.err}`);
  // Admins exempt. There are no direct-table admin policies (an admin edits a
  // customer's event through admin_* RPCs, definer — the trigger does not run
  // for them), so the exemption is measured on an admin's own event: free, 120.
  const EA = '66666666-6666-4666-8666-666666666666';
  const adm = sh(`insert into public.events (id, user_id, name, type, payload) values ('${EA}', '${A}', 'של המנהל', 'חתונה', ${lit({ guests: list(120) })})`, A);
  pass('an admin is exempt: their free event takes 120 rows', adm.ok && count(EA) === 120, `${adm.state} ${adm.err}`);
  const adm2 = sh(`update public.events set payload = ${lit({ guests: list(130) })} where id = '${EA}'`, A);
  pass('… and grows to 130', adm2.ok && count(EA) === 130, `${adm2.state} ${adm2.err}`);

  // Over the allowance after a change (the admin lowers EP from 150 to 120).
  J(sh(`select public.admin_set_event_records('${EP}', 120, 'בדיקה')`, A));
  const ep = JSON.parse(q(`select payload -> 'guests' from public.events where id = '${EP}'`));
  const epEdit = save(B, EP, ep.map((x, i) => (i === 0 ? { ...x, rsvp: 'declined' } : x)));
  pass('150 of 120: an edit still passes', epEdit.ok, `${epEdit.state} ${epEdit.err}`);
  const epDel = save(B, EP, ep.slice(0, 140));
  pass('150 of 120: deleting ten passes', epDel.ok, `${epDel.state} ${epDel.err}`);
  const epAdd = save(B, EP, [...ep.slice(0, 140), { id: 'x1', name: 'עוד' }]);
  pass('140 of 120: adding one is refused', !epAdd.ok && /event_quota:records/.test(epAdd.err), `${epAdd.state} ${epAdd.err}`);
  const mAdd = save(M, EP, [...ep.slice(0, 140), { id: 'x1', name: 'עוד' }]);
  pass("the second manager adding is refused too — held to the owner's event", !mAdd.ok && /event_quota:records/.test(mAdd.err), `${mAdd.state} ${mAdd.err}`);
  const mEdit = save(M, EP, ep.slice(0, 140).map((x, i) => (i === 1 ? { ...x, name: 'שם חדש' } : x)));
  pass('… while the second manager editing passes', mEdit.ok, `${mEdit.state} ${mEdit.err}`);
  J(sh(`select public.admin_set_event_records('${EP}', 200, null)`, A));
  const mAdd2 = save(M, EP, [...ep.slice(0, 140), ...list(60, 500)]);
  pass('after the admin raises EP to 200: the second manager adds 60 (to 200) → passes', mAdd2.ok, `${mAdd2.state} ${mAdd2.err}`);
  const mAdd3 = save(M, EP, [...ep.slice(0, 140), ...list(61, 500)]);
  pass('… and 201 is refused', !mAdd3.ok && /event_quota:records/.test(mAdd3.err), `${mAdd3.state} ${mAdd3.err}`);
  const strangerProbe = J(sh(`select public.event_records_refusal('${EP}', '${B}', ${lit({ guests: list(999) })}, null)`, C));
  pass("a stranger probing event_records_refusal on B's event → null", strangerProbe === null);
  const forged = J(sh(`select public.event_records_refusal('${EP}', '${C}', ${lit({ guests: list(999) })}, null)`, C));
  pass('… naming themselves as the owner of an existing event → null', forged === null);

  // A grant with no number → no cap.
  const eg = save(B, EG, list(400));
  pass('a paid grant that names no number: 400 rows → passes', eg.ok, `${eg.state} ${eg.err}`);

  // INSERT: a new event is free unless the account has a comp.
  const ins = sh(`insert into public.events (id, user_id, name, type, payload) values ('${EN}', '${B}', 'חדש', 'חתונה', ${lit({ guests: list(101) })})`, B);
  pass('inserting a new event with 101 rows is refused (free, 100)', !ins.ok && /event_quota:records/.test(ins.err), `${ins.state} ${ins.err}`);
  const ins2 = sh(`insert into public.events (id, user_id, name, type, payload) values ('${EN}', '${B}', 'חדש', 'חתונה', ${lit({ guests: list(100) })})`, B);
  pass('… with 100 rows it is created', ins2.ok, `${ins2.state} ${ins2.err}`);
}

// ── 5. the family table (27) ─────────────────────────────────────────────────
{
  // EF: 100 live (g1 was re-added, so it counts once).
  const used2 = J(sh(`select public.admin_event_records('${EF}')`, A)).used;
  pass('EF is at 100 of 100 before the table is tried', used2 === 100, used2);
  const row = (id, name) => `'${JSON.stringify({ id, name, phone: '0521234567', side: 'bride', guest_group: 'חברים', guests_count: 1 })}'::jsonb`;
  const NEWROW = 'eeeeeeee-0000-4000-8000-000000000001';
  const full = sh(`select public.collab_upsert_by_token('collab-token-free-1', ${row(NEWROW, 'בן דוד')})`, 'anon');
  pass('a relative adding a NEW row at 100% → refused, "records full"', !full.ok && /records full/.test(full.err), `${full.state} ${full.err}`);
  pass('… nothing in the table', q(`select count(*) from public.collab_guests`) === '0');
  // Make room: delete 2 rows that were never messaged (g1 / g2 were: deleting
  // them would free nothing).
  const before = JSON.parse(q(`select payload -> 'guests' from public.events where id = '${EF}'`));
  const drop = before.filter(x => x.id !== 'g1' && x.id !== 'g2').slice(0, 2).map(x => x.id);
  const now = before.filter(x => !drop.includes(x.id));
  q(`update public.events set payload = jsonb_set(payload, '{guests}', ${lit(now)}) where id = '${EF}'`);
  const ok1 = sh(`select public.collab_upsert_by_token('collab-token-free-1', ${row(NEWROW, 'בן דוד')})`, 'anon');
  pass('with room for 2: the first new row goes in', ok1.ok, `${ok1.state} ${ok1.err}`);
  const NEWROW2 = 'eeeeeeee-0000-4000-8000-000000000002';
  const ok2 = sh(`select public.collab_upsert_by_token('collab-token-free-1', ${row(NEWROW2, 'בת דודה')})`, 'anon');
  pass('… the second too (98 + 2 table rows not yet on the list = 100)', ok2.ok, `${ok2.state} ${ok2.err}`);
  const NEWROW3 = 'eeeeeeee-0000-4000-8000-000000000003';
  const no3 = sh(`select public.collab_upsert_by_token('collab-token-free-1', ${row(NEWROW3, 'עוד אחד')})`, 'anon');
  pass('… the third is refused (the table rows not yet on the list count)', !no3.ok && /records full/.test(no3.err), `${no3.state} ${no3.err}`);
  const edit = sh(`select public.collab_upsert_by_token('collab-token-free-1', ${row(NEWROW, 'בן דוד — שם מתוקן')})`, 'anon');
  pass('editing an existing table row at 100% → passes', edit.ok && q(`select name from public.collab_guests where id = '${NEWROW}'`) === 'בן דוד — שם מתוקן', `${edit.state} ${edit.err}`);
  // The owner's app pushes a guest already on the list.
  const own = now.find(x => x.id !== 'g1' && x.id !== 'g2');
  const OWNROW = '0f0f0f0f-0000-4000-8000-000000000005';
  q(`update public.events set payload = jsonb_set(payload, '{guests,${now.indexOf(own)}}', '${JSON.stringify({ ...own, id: OWNROW })}'::jsonb) where id = '${EF}'`);
  const push = sh(`insert into public.collab_guests (id, event_id, name, phone, side, guest_group) values ('${OWNROW}', '${EF}', 'מהאפליקציה', '0501111111', 'bride', 'חברים')`, B);
  pass("the owner's app pushing a guest already on the list at 100% → passes", push.ok, `${push.state} ${push.err}`);
}

// ═════════════════════════════════════════════════════════════════════════════
const failed = checks.filter(c => !c).length;
console.log(`\n${failed ? `${failed} FAILED` : 'ALL PASSED'} of ${checks.length}`);
process.exit(failed ? 1 : 0);
