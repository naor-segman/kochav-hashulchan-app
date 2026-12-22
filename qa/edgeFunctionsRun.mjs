/* The Supabase functions RUN, not only type-checked (audit 3.10, S4/S5/S6).
 *
 *   node qa/edgeFunctionsRun.mjs        (needs the Deno that qa/edgeBundle.mjs installs)
 *
 * qa/edgeBundle.mjs type-checks the functions; nothing ran them. This runs each
 * handler in a real Deno — on a copy with the esm.sh imports rewritten to the
 * same packages from npm, as edgeBundle does — with every outbound request
 * (Supabase auth and REST, Anthropic, Stripe) answered by a stub inside the
 * process (qa/edgeFunctionsRun.deno.js). No port is opened and nothing leaves
 * the machine. What it proves:
 *
 *   S4  detect-floor-plan validates the key and the body BEFORE it claims one
 *       of the host's AI calls, and says which ceiling was hit.
 *   S5  an exception, a Stripe error, the model's raw output and a signature
 *       failure stay in the log; the caller gets a fixed message.
 *   S6  CORS answers only the app's own origin (APP_ORIGINS).
 *   and the S5 leftovers: create-checkout-session's configuration and plan
 *       errors, purge-event-photos' database and storage errors.
 */
import { spawnSync } from 'child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir, homedir } from 'os';
import { join } from 'path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const CACHE = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
  'revaya-edge-bundler', '@netlify+edge-bundler@16.1.1_deno@2.9.6');
const DENO = join(CACHE, 'node_modules/.bin/deno');
if (!existsSync(DENO)) { console.error(`no Deno at ${DENO} — run node qa/edgeBundle.mjs once to install it`); process.exit(2); }

const OUT = mkdtempSync(join(tmpdir(), 'edgerun-'));
let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };

function run(fn) {
  const r = spawnSync(DENO, ['run', '-A', '--no-config', join(OUT, 'edgeFunctionsRun.deno.js'), fn], {
    cwd: OUT, encoding: 'utf8', maxBuffer: 1 << 26,
    env: { ...process.env, DENO_DIR: join(CACHE, 'deno-dir'), NO_COLOR: '1',
           ...(existsSync('/root/.ccr/ca-bundle.crt') ? { DENO_CERT: '/root/.ccr/ca-bundle.crt' } : {}) },
  });
  const res = {};
  for (const l of r.stdout.split('\n')) { try { const o = JSON.parse(l); if (o.name) res[o.name] = o; } catch { /* a log line */ } }
  if (!Object.keys(res).length) console.log((r.stdout + r.stderr).split('\n').slice(-15).join('\n'));
  // What the functions themselves logged: stderr, and the stdout lines that
  // are not a scenario's result.
  const logged = r.stderr + r.stdout.split('\n').filter(l => !l.startsWith('{"name"')).join('\n');
  return { res, log: r.stderr, logged };
}
const claimed = (s) => (s?.calls ?? []).some(c => c.includes('claim_ai'));
const note = (s) => { try { return JSON.parse(s.body).note ?? ''; } catch { return ''; } };

try {
  cpSync(join(ROOT, 'supabase/functions'), OUT, { recursive: true });
  for (const f of readdirSync(OUT, { recursive: true }).filter(f => /\.(ts|js)$/.test(f))) {
    const p = join(OUT, f);
    writeFileSync(p, readFileSync(p, 'utf8').replace(/"https:\/\/esm\.sh\/((?:@[^/"]+\/)?[^@/"]+@[^/"]+)"/g, '"npm:$1"'));
  }
  cpSync(join(ROOT, 'qa/edgeFunctionsRun.deno.js'), join(OUT, 'edgeFunctionsRun.deno.js'));

  console.log('── detect-floor-plan');
  const { res: d } = run('detect-floor-plan');
  ok(d['no-key']?.status === 503 && !claimed(d['no-key']), 'no API key: 503 and no AI call claimed', JSON.stringify(d['no-key']?.calls));
  for (const [n, st] of [['bad-json', 400], ['no-fields', 400], ['too-large', 413], ['bad-mime', 400]]) {
    ok(d[n]?.status === st && !claimed(d[n]), `${n}: ${st} and no AI call claimed`, `${d[n]?.status} ${JSON.stringify(d[n]?.calls)}`);
  }
  ok(d.ok?.status === 200 && claimed(d.ok) && d.ok.calls.indexOf(d.ok.calls.find(c => c.includes('claim'))) < d.ok.calls.findIndex(c => c.includes('anthropic')),
     'a valid request claims, then calls the model', JSON.stringify(d.ok?.calls));
  // 158 — the request that goes out, and what comes back.
  const rich = (() => { try { return JSON.parse(d['ok-rich']?.body); } catch { return null; } })();
  const sent = d['ok-rich']?.sent;
  ok(sent?.model === 'claude-opus-5-5' && sent?.output_config?.effort === 'medium' && sent?.output_config?.format?.type === 'json_schema',
     '158: Opus 5.5, effort medium, structured output', JSON.stringify(sent && { model: sent.model, oc: Object.keys(sent.output_config ?? {}) }));
  ok(/1000 x 800 pixels/.test(sent?.prompt ?? '') && /PERCENTAGE/.test(d.ok?.sent?.prompt ?? ''),
     '158: pixels when the client sends the size, percent when it does not');
  ok(d['ok-rich']?.status === 200 && rich?.tables?.length === 2 && rich.tables[0].label === '7' && rich.tables[0].angle === 90
     && rich.tables[0].len === 10 && rich.tables[0].x === 25 && rich.tables[1].shape === 'round' && rich.aspect === 1.25,
     '158: the answer after a thinking block is read, normalized to percent, shapes kept to ours', d['ok-rich']?.body?.slice(0, 160));
  ok(rich?.elements?.map(e => e.kind).join() === 'dancefloor,other' && rich?.totalDetected === 2,
     '158: an unknown fixture becomes "other"', JSON.stringify(rich?.elements?.map(e => e.kind)));
  ok(d.refusal?.status === 422 && !d.refusal.leaked && /[֐-׿]/.test(note(d.refusal)),
     '158: a refusal is a 422 with a Hebrew note, nothing of the model\'s explanation', d.refusal?.body?.slice(0, 120));
  ok(d['user-limit']?.status === 429 && /בעוד שעה/.test(note(d['user-limit'])), 'the host\'s own limit: 429 "נסו שוב בעוד שעה"', note(d['user-limit']));
  // 164 — per event, for the event's whole life
  const ev = d['event-ok'];
  ok(ev?.status === 200 && ev.calls.some(c => c.includes('/rpc/claim_ai_event_call')) && !ev.calls.some(c => c.includes('/rpc/claim_ai_call'))
     && ev.rpc?.for_event === '33333333-3333-4333-8333-333333333333' && ev.rpc?.call_kind === 'detect-floor-plan',
     '164: a request with an event claims against THAT event', JSON.stringify(ev?.rpc));
  ok(d['no-event']?.status === 404 && /[֐-׿]/.test(note(d['no-event'])) && !claimed(d['no-event']) && !d['no-event'].calls.some(c => c.includes('anthropic')),
     '164: a request without an event: 404 with a Hebrew note, nothing claimed, no model call (the per-user path is gone, 12.12)', note(d['no-event']));
  ok(!Object.values(d).some(r => r?.calls?.some(c => c.includes('/rpc/claim_ai_call'))), '164: nothing calls the old per-user claim_ai_call');
  ok(d['event-limit']?.status === 429 && /כתבו לנו/.test(note(d['event-limit'])) && !/שלמו|תשלום/.test(note(d['event-limit'])) && !d['event-limit'].calls.some(c => c.includes('anthropic')),
     '164: the event\'s cap: 429 "כתבו לנו", no payment asked, no model call', note(d['event-limit']));
  ok(d['event-not-found']?.status === 404 && /[֐-׿]/.test(note(d['event-not-found'])) && !d['event-not-found'].calls.some(c => c.includes('anthropic')),
     '164: someone else\'s (or an unsynced) event: 404 with a Hebrew note, no model call', note(d['event-not-found']));
  ok(d['event-bad-id']?.status === 400 && !claimed(d['event-bad-id']), '164: an event id that is not a UUID: 400, nothing claimed', d['event-bad-id']?.body);
  ok(d['global-limit']?.status === 429 && /עמוס היום/.test(note(d['global-limit'])), 'the global daily limit: 429 "עמוס היום"', note(d['global-limit']));
  // S5 — the stub plants SECRET-DETAIL-… in every upstream answer and error.
  for (const [n, st] of [['model-garbage', 502], ['model-down', 502], ['throws', 500]]) {
    ok(d[n]?.status === st && !d[n].leaked && /[֐-׿]/.test(note(d[n])),
       `${n}: ${st}, a Hebrew note, and nothing of the upstream answer`, d[n]?.body?.slice(0, 120));
  }

  // S6 — CORS answers the app's origin only.
  const APP = 'https://plan.unica-events.co.il';
  const corsOk = (res, fn) => {
    ok(res['options-app']?.status < 300 && res['options-app'].acao === APP && res['options-app'].vary === 'Origin',
       `${fn}: the preflight from the app gets its own origin back`, `${res['options-app']?.status} ${res['options-app']?.acao}`);
    ok(res['options-evil'] && res['options-evil'].acao === null, `${fn}: another site's preflight gets no Allow-Origin`, String(res['options-evil']?.acao));
  };
  corsOk(d, 'detect-floor-plan');
  ok(d['post-evil']?.acao === null && d.ok?.acao === APP, 'detect-floor-plan: a POST from another site carries no Allow-Origin; the app\'s does',
     `${d['post-evil']?.acao} / ${d.ok?.acao}`);

  console.log('\n── read-guest-sheet (153)');
  const { res: r } = run('read-guest-sheet');
  ok(r['no-key']?.status === 503 && !claimed(r['no-key']), 'no API key: 503, nothing claimed');
  for (const [n, st] of [['bad-json', 400], ['no-event', 400], ['one-row', 400]]) {
    ok(r[n]?.status === st && !claimed(r[n]), `${n}: ${st}, nothing claimed`, `${r[n]?.status}`);
  }
  const rs = r.ok?.sent;
  ok(r.ok?.status === 200 && r.ok.calls.some(c => c.includes('/rpc/claim_ai_event_call')) && r.ok.rpc?.call_kind === 'excel-import'
     && r.ok.rpc?.for_event === '33333333-3333-4333-8333-333333333333',
     'claims one of THIS event\'s "excel-import" calls', JSON.stringify(r.ok?.rpc));
  ok(rs?.model === 'claude-haiku-5-5' && rs?.thinking?.type === 'disabled' && rs?.output_config?.effort === 'low' && rs?.output_config?.format?.type === 'json_schema',
     'Haiku 5.5, no thinking, low effort, structured output', JSON.stringify(rs && { m: rs.model, t: rs.thinking, e: rs.output_config?.effort }));
  ok(/050-XXXXXXX/.test(rs?.prompt ?? '') && !/1234567|7654321/.test(rs?.prompt ?? ''), 'the phones the client sent unmasked are masked before the model', (rs?.prompt ?? '').slice(-120));
  const rb = (() => { try { return JSON.parse(r.ok?.body); } catch { return null; } })();
  ok(rb?.columns?.name === 1 && rb?.columns?.phone === 2 && rb?.headerRow === 0, 'the answer: column numbers and the header row', r.ok?.body);
  ok(r['event-limit']?.status === 429 && /כתבו לנו/.test(note(r['event-limit'])) && !r['event-limit'].calls.some(c => c.includes('anthropic')),
     'the event\'s cap: 429 "כתבו לנו", no model call', note(r['event-limit']));
  for (const [n, st] of [['refusal', 422], ['model-garbage', 502], ['model-down', 502]]) {
    ok(r[n]?.status === st && !r[n].leaked && /[֐-׿]/.test(note(r[n])), `${n}: ${st}, a Hebrew note, nothing of the upstream answer`, r[n]?.body?.slice(0, 100));
  }
  // 14.12 — a model that never answers: the function gives up on its own, in
  // Hebrew, long before the platform's wall-clock limit cuts it with a body
  // that is not ours (which the app showed as an English sentence).
  const hang = r['model-hangs'];
  ok(hang && !hang.hung && hang.status === 504 && /[֐-׿]/.test(note(hang)) && JSON.parse(hang.body).error === 'model_timeout' && hang.ms < 3000,
     'the model never answers: 504 model_timeout with a Hebrew note, after the function\'s own timeout', hang?.hung ? `still waiting after ${hang.ms} ms` : hang?.body);
  corsOk(r, 'read-guest-sheet');

  console.log('\n── package-advisor (181)');
  const { res: a, logged: alog } = run('package-advisor');
  const asked = (x) => (x?.calls ?? []).some(c => c.includes('claim_advisor_turn'));
  const modeled = (x) => (x?.calls ?? []).some(c => c.includes('anthropic'));
  corsOk(a, 'package-advisor');
  ok(a.get?.status === 405 && !asked(a.get), 'a GET: 405, nothing claimed');
  ok(a['no-origin']?.status === 403 && !asked(a['no-origin']) && !modeled(a['no-origin']), 'no Origin (a bare script): 403, nothing claimed, no model call');
  ok(a['post-evil']?.status === 403 && a['post-evil'].acao === null && !asked(a['post-evil']), 'another site: 403, no Allow-Origin, nothing claimed');
  for (const n of ['no-key', 'no-service-key']) ok(a[n]?.status === 503 && !asked(a[n]) && /וואטסאפ/.test(note(a[n])), `${n}: 503 pointing to WhatsApp, nothing claimed`, a[n]?.body);
  for (const [n, st] of [['bad-json', 400], ['bad-session', 400], ['too-long', 413], ['too-many', 400]]) {
    ok(a[n]?.status === st && !asked(a[n]) && !modeled(a[n]), `${n}: ${st}, nothing claimed, no model call`, `${a[n]?.status} ${a[n]?.body}`);
  }
  const as = a.ok?.sent;
  ok(a.ok?.status === 200 && asked(a.ok) && a.ok.calls.findIndex(c => c.includes('claim_advisor_turn')) < a.ok.calls.findIndex(c => c.includes('anthropic')),
     'a valid turn claims, THEN calls the model', JSON.stringify(a.ok?.calls));
  ok(a.ok?.rpc?.p_ip === '203.0.113.7' && a.ok?.rpc?.p_session === 'conv-1234abcd',
     'the claim gets the visitor\'s address (first of x-forwarded-for) and the conversation', JSON.stringify(a.ok?.rpc));
  ok(a.ok?.calls.some(c => c === 'POST supabase.test/rest/v1/rpc/claim_advisor_turn'), 'the claim goes through the service client to the database', JSON.stringify(a.ok?.calls));
  ok(as?.model === 'claude-haiku-5-5' && as?.thinking?.type === 'disabled' && as?.output_config?.effort === 'low' && as?.output_config?.format?.type === 'json_schema',
     'Haiku 5.5, no thinking, low effort, structured output (as read-guest-sheet)', JSON.stringify(as && { m: as.model, e: as.output_config?.effort }));
  ok(/State ONLY what is in FACTS/.test(as?.system ?? '') && /350-record step/.test(as?.system ?? '') && /"brand":"Unica Plan"/.test(as?.system ?? ''),
     'the system prompt carries the rules, the facts and the visitor\'s computed prices (320 → the 350 step)');
  // 14.12 — prompt caching: rules + facts in a cached first block that holds
  // nothing of the visitor; the visitor's part after the breakpoint.
  const sb = as?.systemBlocks;
  ok(sb?.length === 2 && sb[0].cache === 'ephemeral' && sb[1].cache === null
     && /"brand":"Unica Plan"/.test(sb[0].text) && !/350-record step|Event type:|VISITOR \(/.test(sb[0].text) && /350-record step/.test(sb[1].text),
     'system is two blocks: rules + facts cached (nothing of the visitor in it), then the visitor after the breakpoint',
     JSON.stringify(sb?.map(b => ({ cache: b.cache, len: b.text.length }))));
  ok(as?.roles?.join() === 'user,assistant,user', 'the conversation goes to the model as alternating turns', JSON.stringify(as?.roles));
  const ab = (() => { try { return JSON.parse(a.ok?.body); } catch { return null; } })();
  ok(ab?.answer?.startsWith('לחתונה') && ab.package === 'auto' && ab.handoff === false && Object.keys(ab).sort().join() === 'answer,handoff,package',
     'the answer: text, package key, hand-off — nothing else', a.ok?.body);
  ok(a['claim-missing']?.status === 503 && !modeled(a['claim-missing']) && !a['claim-missing'].leaked && /וואטסאפ/.test(note(a['claim-missing'])),
     'the claim function not deployed yet: 503 → WhatsApp, no model call, nothing of the database\'s words', a['claim-missing']?.body);
  const claims = (x) => (x?.calls ?? []).filter(c => c.includes('claim_advisor_turn')).length;
  ok(claims(a['claim-missing']) === 1, 'another claim error is not retried', String(claims(a['claim-missing'])));
  const j1 = a['claim-jwt-once'], j2 = a['claim-jwt-twice'];
  ok(j1?.status === 200 && claims(j1) === 2 && modeled(j1) && j1.ms >= 250,
     'PGRST303 "JWT issued at future" once: the claim is retried after a short wait, and the visitor gets the answer',
     `${j1?.status} claims=${claims(j1)} ${j1?.ms} ms`);
  ok(j2?.status === 503 && claims(j2) === 2 && !modeled(j2) && !j2.leaked && /וואטסאפ/.test(note(j2)),
     'PGRST303 twice: one retry only, then 503 → WhatsApp, no model call', `${j2?.status} claims=${claims(j2)} ${j2?.body}`);
  ok(a.limit?.status === 429 && !modeled(a.limit) && JSON.parse(a.limit.body).error === 'limit' && /וואטסאפ/.test(note(a.limit)),
     'past a ceiling: 429 "limit" → WhatsApp, no model call', a.limit?.body);
  for (const [n, st] of [['refusal', 422], ['model-garbage', 502], ['model-empty', 502], ['model-down', 502], ['throws', 500]]) {
    ok(a[n]?.status === st && !a[n].leaked && /וואטסאפ/.test(note(a[n])), `${n}: ${st} → WhatsApp, nothing of the upstream answer`, a[n]?.body?.slice(0, 120));
  }
  // Review 14.12 — a model that never answers: the function gives up on its
  // own (25 s live, under the page's 30 s) with the WhatsApp note, instead of
  // running — and being billed — until the platform cuts it.
  const ah = a['model-hangs'];
  ok(ah && !ah.hung && ah.status === 504 && JSON.parse(ah.body).error === 'model_timeout' && /וואטסאפ/.test(note(ah)) && ah.ms < 3000,
     'the model never answers: 504 model_timeout → WhatsApp, after the function\'s own timeout', ah?.hung ? `still waiting after ${ah.ms} ms` : ah?.body);
  ok(!alog.includes('VISITOR-TEXT-9c1') && !alog.includes('203.0.113.7'), 'nothing the visitor wrote, and not their address, is ever logged', alog.match(/.{0,60}VISITOR-TEXT.{0,20}/)?.[0] ?? '');
  ok(/package-advisor usage:.*"cache_read":.*"cache_write":/.test(alog), '(the token counts are logged, with the cache reads and writes)');

  console.log('\n── create-checkout-session');
  const { res: c } = run('create-checkout-session');
  corsOk(c, 'create-checkout-session');
  for (const n of ['stripe-error', 'stripe-throws']) {
    ok(c[n]?.status === 500 && !c[n].leaked, `${n}: 500 without Stripe's words`, c[n]?.body?.slice(0, 120));
  }
  ok(c['stripe-error']?.calls?.some(k => k.includes('stripe.com')), '(the Stripe call really was made and failed)', JSON.stringify(c['stripe-error']?.calls?.slice(-1)));
  // Leftovers of S5 (audit 3.10): no input echoed, no secret or price named.
  const named = (s) => /STRIPE_|APP_ORIGINS|price_pro|recurring/i.test(s?.body ?? '');
  ok(c['bad-plan']?.status === 400 && !c['bad-plan'].leaked, 'bad-plan: 400 without the value it was sent', c['bad-plan']?.body?.slice(0, 120));
  for (const [n, st] of [['no-origins', 503], ['no-price', 503], ['recurring-price', 503]]) {
    ok(c[n]?.status === st && !named(c[n]), `${n}: ${st} and no secret, origin list or price named`, `${c[n]?.status} ${c[n]?.body?.slice(0, 120)}`);
  }
  ok(c['recurring-price']?.calls?.some(k => k.includes('stripe.com/v1/prices')), '(the price really was retrieved and was recurring)');

  console.log('\n── purge-event-photos');
  const { res: g } = run('purge-event-photos');
  const failuresOf = (s) => { try { return JSON.parse(s.body).failures ?? []; } catch { return []; } };
  ok(g['due-fails']?.status === 500 && !g['due-fails'].leaked, 'photo_purge_due fails: 500 without the database\'s words', g['due-fails']?.body?.slice(0, 120));
  ok(g['remove-fails']?.status === 200 && !g['remove-fails'].leaked && failuresOf(g['remove-fails'])[0]?.reason === 'remove_failed',
     'storage remove fails: reported as remove_failed, not storage\'s words', g['remove-fails']?.body?.slice(0, 160));
  ok(g['finalize-fails']?.status === 200 && !g['finalize-fails'].leaked && failuresOf(g['finalize-fails'])[0]?.reason === 'finalize_failed',
     'finalize fails: reported as finalize_failed, not the database\'s words', g['finalize-fails']?.body?.slice(0, 160));
  ok(g['purge-ok']?.status === 200 && /"purged":1/.test(g['purge-ok'].body) && /"objectsRemoved":1/.test(g['purge-ok'].body),
     '(control) a due event with one owned photo: removed and finalized', g['purge-ok']?.body?.slice(0, 160));
  // 195.7a — the recycle bin.
  const binOf = (s) => { try { return JSON.parse(s.body); } catch { return {}; } };
  ok(g['bin-ok']?.status === 200 && binOf(g['bin-ok']).binPurged === 1 && binOf(g['bin-ok']).binObjectsRemoved === 2
     && failuresOf(g['bin-ok']).length === 0 && g['bin-ok'].calls.some(k => k.includes('/rpc/event_bin_purge_finalize')),
     'a binned event past 30 days: its two files (not another event\'s, not another bucket\'s), then the row', g['bin-ok']?.body?.slice(0, 200));
  ok(g['bin-remove-fails']?.status === 200 && !g['bin-remove-fails'].leaked && failuresOf(g['bin-remove-fails'])[0]?.reason === 'bin_remove_failed'
     && !g['bin-remove-fails'].calls.some(k => k.includes('/rpc/event_bin_purge_finalize')),
     'a file of a binned event cannot be removed: the row stays (no finalize), reported without storage\'s words', g['bin-remove-fails']?.body?.slice(0, 200));
  ok(g['bin-not-migrated']?.status === 200 && failuresOf(g['bin-not-migrated']).length === 0,
     'before the migration: the bin is skipped, the run is not a failure', g['bin-not-migrated']?.body?.slice(0, 200));

  console.log('\n── create-billing-portal');
  const { res: p } = run('create-billing-portal');
  corsOk(p, 'create-billing-portal');
  ok(p['stripe-error']?.status === 500 && !p['stripe-error'].leaked, 'stripe-error: 500 without Stripe\'s words', p['stripe-error']?.body?.slice(0, 120));
  ok(p['stripe-error']?.calls?.some(k => k.includes('stripe.com')), '(the Stripe call really was made and failed)');

  console.log('\n── stripe-webhook');
  const { res: w } = run('stripe-webhook');
  ok(w['bad-signature']?.status === 400 && w['bad-signature'].body === 'Webhook signature verification failed',
     'a forged signature: 400 and a fixed sentence, not Stripe\'s reason', w['bad-signature']?.body?.slice(0, 120));
} finally {
  rmSync(OUT, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
