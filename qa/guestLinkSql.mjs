// 138 — a personal link for every guest. Against EVERY migration
// (supabase/setup_full.sql) on the Supabase stand-in (qa/lib/supabaseShim.sql).
// Migration 20261213000300_guest_personal_link.sql.
//
//   1. personal_guest_by_token serves that guest's name / party / answer and
//      the host's greeting line — and nothing else: no phone, no id, no
//      token, no other guest
//   2. it only resolves together with the event's own rsvp / invite token
//   3. mark_personal_link_viewed: one row per guest, at most once a minute,
//      never for a made-up token, never for the host, throttled silently
//   4. guest_link_views: the owner reads their own rows; anon reads nothing
//   5. submit_rsvp_by_token: guest_token → guest_id from the server's lookup;
//      the generic call (no guest_token) unchanged; one function, no overload
//   6. no existing public RPC hands out a guest's linkToken
//   9. a replaced token (החליפו קישור) stops resolving; aliases do not
//
//   node qa/guestLinkSql.mjs      (starts and stops its own cluster)
import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const ROOT  = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PGBIN = '/usr/lib/postgresql/16/bin';
const PORT  = process.env.PGPORT || '5831';
const DIR   = mkdtempSync(join(tmpdir(), 'pgglink-'));
let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const run = (sql) => spawnSync('psql', ['-h', '/tmp', '-p', PORT, '-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1'],
  { input: sql, encoding: 'utf8' });
const psql = (sql) => { const r = run(sql); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
const tryAs = (sql) => { const r = run(sql); return r.status === 0 ? null : (r.stderr.match(/ERROR:\s*([^\n]*)/) || [, r.stderr])[1]; };
const asPg = (cmd) => execFileSync('su', ['postgres', '-c', cmd], { stdio: 'pipe' });

const OWNER = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const EV  = 'aaaaaaaa-0000-0000-0000-000000000001';
const EV2 = 'aaaaaaaa-0000-0000-0000-000000000002';
const TOK_A = 'pA1b2C3d4E5f6G7h8I9j0K';   // 22 chars, like newGuestLinkToken()
const TOK_B = 'pB1b2C3d4E5f6G7h8I9j0K';
const TOK_X = 'pX1b2C3d4E5f6G7h8I9j0K';   // a guest of the OTHER event

const anon = (sql, ip = null) => `begin; set local role anon;
  ${ip ? `select set_config('request.headers', '{"x-forwarded-for":"${ip}, 10.0.0.1"}', true);` : ''}
  ${sql}; commit;`;
const as = (uid, sql) => `begin; set local role authenticated;
  set local "request.jwt.claim.sub" = '${uid}';
  ${sql}; commit;`;
const personal = (type, tok, g) => psql(anon(`select public.personal_guest_by_token('${type}', '${tok}', '${g}')`));
const view = (tok, g, ip) => tryAs(anon(`select public.mark_personal_link_viewed('rsvp', '${tok}', '${g}')`, ip));
const views = (gid) => psql(`select coalesce((select views from public.guest_link_views where event_id = '${EV}' and guest_id = '${gid}'), 0)`);

try {
  execFileSync('chown', ['-R', 'postgres:postgres', DIR]);
  asPg(`${PGBIN}/initdb -D ${DIR} -U postgres -A trust`);
  asPg(`${PGBIN}/pg_ctl -D ${DIR} -o "-p ${PORT} -k /tmp -c listen_addresses=" -l ${join(DIR, 'log')} -w start`);
  psql(readFileSync(join(ROOT, 'qa/lib/supabaseShim.sql'), 'utf8'));
  psql(readFileSync(join(ROOT, 'supabase/setup_full.sql'), 'utf8'));
  const guests = JSON.stringify([
    { id: 'g-1', name: 'דנה כהן', phone: '0521234567', count: 3, rsvp: 'confirmed', meal: 'צמחוני',
      companions: ['אבי', '', 'רוני'], notes: 'סוד של המארחים', linkToken: TOK_A },
    { id: 'g-2', name: 'יוסי לוי', phone: '0547654321', count: 1, rsvp: 'pending', linkToken: TOK_B },
    { id: 'g-3', name: 'בלי קישור', phone: '0500000000', count: 2 },
  ]).replace(/'/g, "''");
  psql(`insert into auth.users (id, email) values ('${OWNER}', 'host@x.co'), ('${OTHER}', 'other@x.co');
    insert into public.events (id, user_id, name, date, rsvp_token, invite_token, gift_token, hostess_token, collab_token, payload) values
      ('${EV}',  '${OWNER}', 'החתונה', '2027-06-01', 'rsvp-tok-00001', 'invite-tok-0001', 'gift-tok-00001', 'host-tok-00001', 'collab-tok-0001',
        jsonb_build_object('guests', '${guests}'::jsonb, 'hostessWriteActive', true)),
      ('${EV2}', '${OTHER}', 'אחר', '2027-06-01', 'rsvp-tok-00002', 'invite-tok-0002', 'gift-tok-00002', 'host-tok-00002', 'collab-tok-0002',
        jsonb_build_object('guests', '[{"id":"x-1","name":"זר","phone":"0529999999","linkToken":"${TOK_X}"}]'::jsonb));`);

  console.log('── 1. what a personal link shows');
  const a = JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_A) || 'null');
  ok(a?.name === 'דנה כהן', 'the guest\'s own name', a?.name);
  ok(a?.count === 3 && a?.status === 'yes' && a?.meal === 'צמחוני', 'party size, answer and meal prefill', JSON.stringify(a));
  ok(JSON.stringify(a?.companions) === '["אבי","רוני"]', 'companion names, blanks dropped', JSON.stringify(a?.companions));
  ok(a && Object.keys(a).sort().join() === 'companions,count,greeting,meal,name,status', 'exactly those six keys', a && Object.keys(a).join());
  ok(a?.greeting === null, 'no greeting written: null (the page uses its default)', JSON.stringify(a?.greeting));
  const raw = personal('rsvp', 'rsvp-tok-00001', TOK_A);
  ok(!/0521234567|g-1|סוד|linkToken|יוסי|pA1b/.test(raw), 'no phone, id, notes, token or other guest anywhere in it', raw);
  // The host's greeting line (owner 13.12): trimmed, capped at 120, blank → null.
  psql(`update public.events set payload = payload || '{"personalGreeting":"  היי {שם}, איזה כיף! 💛  "}' where id = '${EV}'`);
  ok(JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_A) || 'null')?.greeting === 'היי {שם}, איזה כיף! 💛', 'the host\'s greeting, trimmed');
  ok(JSON.parse(personal('invite', 'invite-tok-0001', TOK_A) || 'null')?.greeting === 'היי {שם}, איזה כיף! 💛', '…through the invitation token too');
  psql(`update public.events set payload = payload || jsonb_build_object('personalGreeting', repeat('א', 300)) where id = '${EV}'`);
  ok(JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_A) || 'null')?.greeting?.length === 120, 'capped at 120 characters');
  psql(`update public.events set payload = payload || '{"personalGreeting":"   "}' where id = '${EV}'`);
  ok(JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_A) || 'null')?.greeting === null, 'a blank greeting: null');
  psql(`update public.events set payload = payload || '{"personalGreeting":{"not":"a string"}}' where id = '${EV}'`);
  ok(JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_A) || 'null')?.greeting === null, 'not a string: null, no error');
  ok(personal('rsvp', 'rsvp-tok-00001', 'xxxxxxxxxxxxxxxxxxxxxx') === '', 'and no greeting at all without a guest');
  psql(`update public.events set payload = payload - 'personalGreeting' where id = '${EV}'`);
  const b = JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_B) || 'null');
  ok(b?.name === 'יוסי לוי' && b?.status === null && b?.count === 1, 'an unanswered guest: no status', JSON.stringify(b));

  console.log('\n── 2. only with the event\'s own public token');
  ok(JSON.parse(personal('invite', 'invite-tok-0001', TOK_A) || 'null')?.name === 'דנה כהן', 'the invitation token resolves too');
  ok(personal('gift', 'gift-tok-00001', TOK_A) === '', 'the gift token does not', personal('gift', 'gift-tok-00001', TOK_A));
  ok(personal('hostess', 'host-tok-00001', TOK_A) === '', 'the door token does not');
  ok(personal('rsvp', 'rsvp-tok-00001', TOK_X) === '', 'another event\'s guest token on this event: nothing');
  ok(personal('rsvp', 'rsvp-tok-00002', TOK_A) === '', 'this guest token on another event: nothing');
  ok(personal('rsvp', 'rsvp-tok-00001', 'pA1b2C3d') === '', 'a short token: nothing');
  ok(personal('rsvp', 'rsvp-tok-00001', 'xxxxxxxxxxxxxxxxxxxxxx') === '', 'a made-up token: nothing');
  ok(personal('rsvp', 'rsvp-tok-00001', '') === '', 'an empty token: nothing');
  psql(`update public.events set payload = payload || '{"guests":{"not":"an array"}}' where id = '${EV2}'`);
  ok(tryAs(anon(`select public.personal_guest_by_token('rsvp', 'rsvp-tok-00002', '${TOK_X}')`)) === null,
    'a payload whose guests is not an array: no error');
  ok(/permission denied/.test(tryAs(anon(`select * from public.personal_link_guest('rsvp', 'rsvp-tok-00001', '${TOK_A}')`)) || ''),
    'anon cannot call the internal resolver (it returns the whole guest row)');
  ok(/permission denied/.test(tryAs(as(OWNER, `select * from public.personal_link_guest('rsvp', 'rsvp-tok-00001', '${TOK_A}')`)) || ''),
    'nor can a signed-in user');

  console.log('\n── 3. the view stamp');
  ok(view('rsvp-tok-00001', TOK_A, '1.1.1.1') === null && views('g-1') === '1', 'first open: one view', views('g-1'));
  view('rsvp-tok-00001', TOK_A, '1.1.1.1');
  ok(views('g-1') === '1', 'opened again within the minute: still one');
  psql(`update public.guest_link_views set last_viewed_at = now() - interval '2 minutes' where guest_id = 'g-1'`);
  view('rsvp-tok-00001', TOK_A, '1.1.1.1');
  ok(views('g-1') === '2', 'a minute later: two');
  const first = psql(`select first_viewed_at < last_viewed_at from public.guest_link_views where guest_id = 'g-1'`);
  ok(first === 't', 'first_viewed_at kept, last_viewed_at moved');
  ok(view('rsvp-tok-00001', 'xxxxxxxxxxxxxxxxxxxxxx', '1.1.1.2') === null, 'a made-up token: no error…');
  ok(view('rsvp-tok-00002', TOK_A, '1.1.1.2') === null, '…nor a real token on the wrong event');
  ok(psql(`select count(*) from public.guest_link_views`) === '1', '…and neither wrote a row');
  ok(tryAs(as(OWNER, `select public.mark_personal_link_viewed('rsvp', 'rsvp-tok-00001', '${TOK_B}')`)) === null && views('g-2') === '0',
    'the host opening their own guest\'s link is not a view');
  ok(tryAs(as(OTHER, `select public.mark_personal_link_viewed('invite', 'invite-tok-0001', '${TOK_B}')`)) === null && views('g-2') === '1',
    'someone else signed in (the guest has an account) is — through the invitation token too');
  // The throttle: 31 calls from one address, each for the same guest. None
  // may fail (the page never sees an error), and the throttle stops counting.
  psql(`delete from public.guest_write_throttle`);
  let errs = 0;
  for (let i = 0; i < 35; i++) if (view('rsvp-tok-00001', TOK_B, '9.9.9.9') !== null) errs++;
  ok(errs === 0, '35 calls in a minute from one address: no error reaches the page', `${errs} errors`);
  const n = psql(`select count(*) from public.guest_write_throttle where kind = 'view'`);
  ok(n === '30', 'the per-sender throttle stopped at 30', n);

  console.log('\n── 4. who reads the views');
  ok(/permission denied/.test(tryAs(anon(`select * from public.guest_link_views`)) || ''), 'anon: permission denied');
  ok(/permission denied/.test(tryAs(anon(`insert into public.guest_link_views (event_id, guest_id) values ('${EV}', 'g-3')`)) || ''),
    'anon cannot write a view by hand');
  ok(/permission denied/.test(tryAs(as(OWNER, `insert into public.guest_link_views (event_id, guest_id) values ('${EV}', 'g-3')`)) || ''),
    'nor can the owner (only the stamp writes)');
  const mine = psql(as(OWNER, `select string_agg(guest_id, ',' order by guest_id) from public.guest_link_views`));
  ok(mine === 'g-1,g-2', 'the owner reads their own event\'s views', mine);
  const theirs = psql(as(OTHER, `select count(*) from public.guest_link_views`));
  ok(theirs === '0', 'another user reads none of them', theirs);

  console.log('\n── 5. the answer lands on that guest');
  psql(`delete from public.guest_write_throttle`);
  const submit = (extra) => tryAs(anon(`select public.submit_rsvp_by_token(token_value => 'rsvp-tok-00001', guest_name => 'דנה',
      phone => null, status => 'yes', guests_count => 2, companions => array['אבי'], shuttle_id => null, meal => null${extra})`, '5.5.5.5'));
  ok(submit(`, guest_token => '${TOK_A}'`) === null, 'a personal answer is accepted');
  ok(psql(`select guest_id from public.rsvp_responses order by created_at desc, ctid desc limit 1`) === 'g-1',
    'and carries the guest id the server resolved');
  ok(submit('') === null, 'the generic call — the old eight named arguments — still works');
  ok(psql(`select coalesce(guest_id, 'null') from public.rsvp_responses order by created_at desc, ctid desc limit 1`) === 'null',
    'with no guest id');
  ok(submit(`, guest_token => 'xxxxxxxxxxxxxxxxxxxxxx'`) === null, 'a token that no longer resolves is not an error');
  ok(psql(`select coalesce(guest_id, 'null') from public.rsvp_responses order by created_at desc, ctid desc limit 1`) === 'null',
    'the answer is kept as an ordinary one');
  ok(submit(`, guest_token => '${TOK_X}'`) === null
    && psql(`select coalesce(guest_id, 'null') from public.rsvp_responses order by created_at desc, ctid desc limit 1`) === 'null',
    'another event\'s guest token: no guest id');
  ok(/invalid token/.test(tryAs(anon(`select public.submit_rsvp_by_token('nope-nope-1', 'x', null, 'yes', 1, null, null, null, '${TOK_A}')`)) || ''),
    'an unknown event token still refused');
  // PostgREST resolves by the NAMES it is sent. The client's eight names must
  // match exactly one function: the new one (guest_token defaults to null).
  // The seven-argument forwarder from 20260811020000 lacks `meal`, so it never
  // matches eight names — and it still works, positionally, through the new one.
  const fns = psql(`select string_agg(pronargs::text, ',' order by pronargs) from pg_proc where proname = 'submit_rsvp_by_token'`);
  ok(fns === '7,9', 'the eight-argument function is gone (no second candidate for eight names)', fns);
  ok(tryAs(anon(`select public.submit_rsvp_by_token('rsvp-tok-00001', 'ישן', null, 'no', 0, null, null)`, '5.5.5.6')) === null
    && psql(`select guest_name from public.rsvp_responses order by created_at desc, ctid desc limit 1`) === 'ישן',
    'the old seven-argument forwarder still lands an answer');
  ok(/permission denied|violates|denied/.test(tryAs(anon(`insert into public.rsvp_responses (event_id, guest_name, attending, guest_id) values ('${EV}', 'x', true, 'g-2')`)) || ''),
    'anon cannot insert a response with a guest id of its choosing');

  console.log('\n── 6. no existing public RPC hands out a linkToken');
  const door = psql(anon(`select public.hostess_data_by_token('host-tok-00001')::text`));
  ok(door.includes('דנה כהן') && !door.includes('pA1b'), 'the door list (hostess token) has names but no link tokens');
  for (const t of ['rsvp', 'invite', 'gift', 'hostess']) {
    const tok = { rsvp: 'rsvp-tok-00001', invite: 'invite-tok-0001', gift: 'gift-tok-00001', hostess: 'host-tok-00001' }[t];
    const ev = psql(anon(`select coalesce(public.public_event_by_token('${t}', '${tok}')::text, '')`));
    ok(!ev.includes('pA1b') && !ev.includes('linkToken'), `public_event_by_token('${t}') carries no link token`);
  }
  const collab = psql(anon(`select coalesce((select json_agg(x)::text from public.collab_list_by_token('collab-tok-0001') x), '')`));
  ok(!collab.includes('pA1b'), 'the shared table carries no link token');

  // 102d (20261001000000) set pg_temp last on every SECURITY DEFINER function
  // once, after the fact. A function this migration DROPS and recreates loses
  // that unless it says so itself — submit_rsvp_by_token did (review, 13.12).
  console.log('\n── 7. pg_temp last on every SECURITY DEFINER search_path (102d)');
  const bare = psql(`select coalesce(string_agg(p.oid::regprocedure::text, ' | ' order by 1), '')
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%pg_temp%')`);
  ok(bare === '', 'no definer function in public without pg_temp', bare);
  const rsvpCfg = psql(`select string_agg(array_to_string(proconfig, ';'), ' | ' order by pronargs) from pg_proc where proname = 'submit_rsvp_by_token'`);
  ok(/^search_path=public, pg_temp \| search_path=public, pg_temp$/.test(rsvpCfg), 'both submit_rsvp_by_token functions', rsvpCfg);

  // Review 13.12: two rows merged in the duplicates panel (guestDuplicates.js).
  // The dropped row's token is already in a guest's WhatsApp; the kept row
  // lists it in linkTokenAliases, and it resolves to the KEPT guest.
  console.log('\n── 8. a merged guest\'s old token (linkTokenAliases)');
  const TOK_OLD = 'pO1b2C3d4E5f6G7h8I9j0K';
  psql(`delete from public.guest_write_throttle;
    update public.events set payload = jsonb_set(payload, '{guests,1,linkTokenAliases}', '["${TOK_OLD}", 42, null]'::jsonb) where id = '${EV}'`);
  ok(JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_OLD) || 'null')?.name === 'יוסי לוי', 'the old token greets the kept guest');
  ok(JSON.parse(personal('invite', 'invite-tok-0001', TOK_OLD) || 'null')?.name === 'יוסי לוי', '…through the invitation token too');
  ok(personal('rsvp', 'rsvp-tok-00002', TOK_OLD) === '', 'not on another event');
  const before = Number(views('g-2'));
  psql(`update public.guest_link_views set last_viewed_at = now() - interval '2 minutes' where guest_id = 'g-2'`);
  view('rsvp-tok-00001', TOK_OLD, '7.7.7.7');
  ok(Number(views('g-2')) === before + 1, 'its open is stamped on the kept guest', `${before} → ${views('g-2')}`);
  ok(submit(`, guest_token => '${TOK_OLD}'`) === null
    && psql(`select guest_id from public.rsvp_responses order by created_at desc, ctid desc limit 1`) === 'g-2',
    'its answer carries the kept guest\'s id');
  psql(`update public.events set payload = jsonb_set(payload, '{guests,1,linkTokenAliases}', '{"not":"an array"}'::jsonb) where id = '${EV}'`);
  ok(tryAs(anon(`select public.personal_guest_by_token('rsvp', 'rsvp-tok-00001', '${TOK_OLD}')`)) === null
    && personal('rsvp', 'rsvp-tok-00001', TOK_OLD) === '', 'aliases that are not an array: no error, no match');

  // Owner 13.12: "החליפו קישור" on one guest (replaceGuestLinkToken,
  // src/utils/guestLink.js). The old token is DROPPED, not aliased — so it
  // must stop resolving, while a merged row's alias on the same guest keeps
  // working.
  console.log('\n── 9. a replaced token (החליפו קישור)');
  const TOK_NEW = 'pN3w2C3d4E5f6G7h8I9j0K';
  psql(`delete from public.guest_write_throttle;
    update public.events set payload = jsonb_set(jsonb_set(payload, '{guests,1,linkToken}', '"${TOK_NEW}"'),
      '{guests,1,linkTokenAliases}', '["${TOK_OLD}"]'::jsonb) where id = '${EV}'`);
  ok(personal('rsvp', 'rsvp-tok-00001', TOK_B) === '', 'the replaced token greets nobody', personal('rsvp', 'rsvp-tok-00001', TOK_B));
  ok(personal('invite', 'invite-tok-0001', TOK_B) === '', '…on the invitation either');
  ok(JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_NEW) || 'null')?.name === 'יוסי לוי', 'the new token greets the guest');
  ok(JSON.parse(personal('rsvp', 'rsvp-tok-00001', TOK_OLD) || 'null')?.name === 'יוסי לוי', 'a merged row\'s alias on the same guest still does');
  const before9 = Number(views('g-2'));
  psql(`update public.guest_link_views set last_viewed_at = now() - interval '2 minutes' where guest_id = 'g-2'`);
  view('rsvp-tok-00001', TOK_B, '8.8.8.8');
  ok(Number(views('g-2')) === before9, 'an open of the replaced link is not stamped', `${before9} → ${views('g-2')}`);
  ok(submit(`, guest_token => '${TOK_B}'`) === null
    && psql(`select coalesce(guest_id, 'null') from public.rsvp_responses order by created_at desc, ctid desc limit 1`) === 'null',
    'an answer through the replaced link is an ordinary one (no guest id)');
} finally {
  spawnSync('su', ['postgres', '-c', `${PGBIN}/pg_ctl -D ${DIR} -m immediate stop`]);
  rmSync(DIR, { recursive: true, force: true });
}
console.log(`\n${fails} failing checks`);
process.exit(fails ? 1 : 0);
