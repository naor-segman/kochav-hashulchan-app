/* The Excel AI step (WORKPLAN 153) end to end, up to the network boundary.
 *
 *   node qa/excelAiOffline.mjs        (needs the Deno that qa/edgeBundle.mjs installs)
 *
 * The real read-guest-sheet handler runs in Deno behind a real HTTP listener
 * on 127.0.0.1 (qa/excelAiOffline.deno.js — the esm.sh imports rewritten to
 * npm, as edgeBundle does). The app's side runs here, in Node, with the real
 * modules: the file's bytes → sheetRowsFromBuffer → readGuestSheet →
 * requestSheetMapping through a REAL supabase-js client → the function → the
 * answer → readGuestSheet again. Only what the function asks the outside
 * world (Supabase auth, the AI claim, Anthropic) is answered by the harness,
 * with replies in the shapes those services send. Nothing leaves the machine.
 *
 * What it proves, per sheet (five messy sheets + a windows-1255 CSV):
 *   - the reader asks for AI (it did not understand the header);
 *   - what goes over the wire: { rows, eventId }, ≤ 25 rows, ≤ 80 chars a cell,
 *     no phone past its third digit — and the same again in the prompt the
 *     function builds for the model;
 *   - the model request: Haiku 5.5, thinking disabled, effort low, the JSON
 *     schema, a timeout signal; one claim of THIS event's "excel-import";
 *   - with a correct model answer every guest is read right (name, phone,
 *     count, side) and the seats add up.
 * And each way it can fail, as the host sees it (Hebrew, level, no rows):
 *   the event's cap, the hourly cap, the daily cap, an unsynced event, a
 *   model that never answers, a malformed reply, a reply cut at max_tokens, a
 *   refusal, a reply without a name column, columns out of range, the model
 *   API down, the connection dropped.
 *
 * The live counterpart — the same sheets against production, once the owner
 * approves a QA account — is qa/excelAiLive.mjs.
 */
import { spawn } from 'child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir, homedir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const require = createRequire(ROOT + '/');
const XLSX = require('xlsx');
const { createClient } = require('@supabase/supabase-js');
const { readGuestSheet, sheetRowsFromBuffer } = await import(ROOT + '/src/utils/guestSheetImport.js');
const { requestSheetMapping } = await import(ROOT + '/src/utils/guestSheetAI.js');
const { makeAiSheet, AI_STYLES, FIXTURE_CTX } = await import(ROOT + '/src/utils/guestSheetFixtures.js');
const { SHEET_SCHEMA, MAX_ROWS } = await import(ROOT + '/supabase/functions/_shared/guestSheetMap.js');

const CACHE = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
  'revaya-edge-bundler', '@netlify+edge-bundler@16.1.1_deno@2.9.6');
const DENO = join(CACHE, 'node_modules/.bin/deno');
if (!existsSync(DENO)) { console.error(`no Deno at ${DENO} — run node qa/edgeBundle.mjs once to install it`); process.exit(2); }

let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const EV = '33333333-3333-4333-8333-333333333333';
const hebrew = /[א-ת]/;
const transport = /Edge Function|non-2xx|Failed to|Unauthorized|not_configured|fetch|SECRET/i;
const wholePhone = (s) => /\d{4}/.test(String(s).replace(/[\s\-().+]/g, ''));

// ── the files, as a host would upload them ───────────────────────────────────
const xlsxBytes = (aoa) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'גיליון1');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
};
const cp1255 = (text) => Uint8Array.from([...text].map(ch => {
  const c = ch.codePointAt(0);
  if (c >= 0x5d0 && c <= 0x5ea) return 0xe0 + (c - 0x5d0);
  if (c > 0x7f) throw new Error(`no windows-1255 byte for ${ch}`);
  return c;
}));
const csv = (aoa) => aoa.map(r => r.map(c => { const s = String(c ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');

function compare(rows, truth) {
  const byName = new Map(rows.map(r => [r.name, r]));
  const wrong = [];
  for (const t of truth) {
    const g = byName.get(t.name);
    const got = g && { phone: g.phone || '', count: g.count || 1, side: 'side' in t ? g.side : undefined };
    const want = { phone: t.phone, count: t.count, side: 'side' in t ? t.side : undefined };
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${t.name}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
  }
  return wrong;
}

// ── the function, in Deno ────────────────────────────────────────────────────
const OUT = mkdtempSync(join(tmpdir(), 'excelai-'));
let deno;
try {
  cpSync(join(ROOT, 'supabase/functions'), OUT, { recursive: true });
  for (const f of readdirSync(OUT, { recursive: true }).filter(f => /\.(ts|js)$/.test(f))) {
    const p = join(OUT, f);
    writeFileSync(p, readFileSync(p, 'utf8').replace(/"https:\/\/esm\.sh\/((?:@[^/"]+\/)?[^@/"]+@[^/"]+)"/g, '"npm:$1"'));
  }
  cpSync(join(ROOT, 'qa/excelAiOffline.deno.js'), join(OUT, 'excelAiOffline.deno.js'));
  const port = 54000 + Math.floor(Math.random() * 1000);
  deno = spawn(DENO, ['run', '-A', '--no-config', join(OUT, 'excelAiOffline.deno.js'), String(port)], {
    cwd: OUT, env: { ...process.env, DENO_DIR: join(CACHE, 'deno-dir'), NO_COLOR: '1',
      ...(existsSync('/root/.ccr/ca-bundle.crt') ? { DENO_CERT: '/root/.ccr/ca-bundle.crt' } : {}) },
  });
  let log = '';
  deno.stderr.on('data', d => { log += d; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the Deno server did not start:\n' + log.slice(-2000))), 60_000);
    deno.stdout.on('data', d => { if (String(d).includes('READY')) { clearTimeout(t); resolve(); } });
    deno.on('exit', (c) => reject(new Error(`deno exited ${c}:\n${log.slice(-2000)}`)));
  });
  const BASE = `http://127.0.0.1:${port}`;
  const control = (path, body) => fetch(BASE + path, body ? { method: 'POST', body: JSON.stringify(body) } : {}).then(r => r.json());
  // The app's client, the way src/lib/supabase.js makes it (minus its deadline wrapper).
  const supabase = createClient(BASE, 'anon-test-key', { auth: { persistSession: false, autoRefreshToken: false } });

  // ── five sheets + a windows-1255 CSV ──────────────────────────────────────
  const files = AI_STYLES.map(kind => ({ kind, n: 400, ...makeAiSheet(400, kind, 11), make: (aoa) => xlsxBytes(aoa) }));
  files.push({ kind: 'contact as windows-1255 CSV', n: 300, ...makeAiSheet(300, 'contact', 12), make: (aoa) => cp1255(csv(aoa).replace(/—/g, '-')) });

  for (const f of files) {
    console.log(`\n── ${f.kind} (${f.truth.length} rows, ${f.n} guests)`);
    const sheet = sheetRowsFromBuffer(f.make(f.aoa), XLSX);
    const own = readGuestSheet(sheet, FIXTURE_CTX);
    ok(own.needsAI, 'the reader asks for AI: it did not understand the header', JSON.stringify(own.columns));
    await control('/__scenario', { claim: null, model: { kind: 'answer', text: JSON.stringify(f.answer) } });
    const t0 = Date.now();
    const m = await requestSheetMapping(supabase, sheet, EV);
    const ms = Date.now() - t0;
    const last = await control('/__last');
    const body = JSON.parse(last.request.body || '{}');
    ok(last.request.method === 'POST' && /^Bearer /.test(last.request.headers.authorization || '') && body.eventId === EV,
       'the request: POST, a bearer token, { rows, eventId }', `${last.request.method} ${Object.keys(body)}`);
    ok(Array.isArray(body.rows) && body.rows.length <= MAX_ROWS && body.rows.flat().every(c => typeof c === 'string' && c.length <= 80),
       `at most ${MAX_ROWS} rows, every cell a string of at most 80 characters`, `${body.rows?.length} rows`);
    ok(!body.rows.flat().some(wholePhone), 'no phone leaves the device past its third digit', body.rows.flat().find(wholePhone));
    const prompt = last.sent?.messages?.[0]?.content ?? '';
    ok(prompt.length > 0 && !wholePhone(prompt), 'nor in the prompt the function builds for the model', (prompt.match(/[\d\-]{8,}/) || [''])[0]);
    ok(prompt.includes(JSON.stringify(f.aoa[f.headerAt][1] ?? f.aoa[f.headerAt][0]).slice(1, -1)), 'the prompt carries the header row');
    ok(last.sent?.model === 'claude-haiku-5-5' && last.sent?.thinking?.type === 'disabled' && last.sent?.output_config?.effort === 'low'
       && JSON.stringify(last.sent?.output_config?.format?.schema) === JSON.stringify(SHEET_SCHEMA) && last.sent?.max_tokens === 2000,
       'the model call: Haiku 5.5, thinking disabled, effort low, our JSON schema, max_tokens 2000');
    ok(last.headers?.['anthropic-version'] === '2023-06-01' && last.headers?.['x-api-key'] === 'sk-test', 'its headers: anthropic-version, x-api-key');
    ok(last.rpc?.call_kind === 'excel-import' && last.rpc?.for_event === EV
       && last.calls.findIndex(c => c.includes('claim_ai_event_call')) < last.calls.findIndex(c => c.includes('anthropic')),
       'one claim of THIS event\'s "excel-import", before the model', JSON.stringify(last.rpc));
    ok(m.ok && m.headerRow === f.headerAt, 'the answer comes back with the header row in the sheet\'s own numbering', `${m.ok} ${m.headerRow} vs ${f.headerAt}`);
    const res = readGuestSheet(sheet, FIXTURE_CTX, m);
    const wrong = compare(res.rows, f.truth);
    ok(wrong.length === 0 && res.rows.length === f.truth.length, `every guest read right: name, phone, count, side (${res.rows.length} of ${f.truth.length})`, wrong.slice(0, 2).join(' | '));
    ok(res.rows.reduce((s, r) => s + (r.count || 1), 0) === f.n, `the seats add up to ${f.n}`);
    ok(ms < 5000, 'round trip under 5 s', `${ms} ms`);
  }

  // ── every way it can fail, as the host sees it ────────────────────────────
  console.log('\n── failures, through the real client');
  const sheet = sheetRowsFromBuffer(xlsxBytes(makeAiSheet(100, 'contact', 13).aoa), XLSX);
  const good = makeAiSheet(100, 'contact', 13).answer;
  const claimErr = (code, message) => ({ status: 400, body: { code, message, details: null, hint: null } });
  const cases = [
    ['the event\'s cap (30)', { claim: claimErr('53400', 'event ai limit reached'), model: { kind: 'answer', text: '{}' } }, 'warn', /כתבו לנו/, false],
    ['the host\'s hourly cap', { claim: claimErr('53400', 'rate limit reached'), model: { kind: 'answer', text: '{}' } }, 'warn', /בעוד שעה/, false],
    ['the daily cap for everyone', { claim: claimErr('53400', 'global ai limit reached'), model: { kind: 'answer', text: '{}' } }, 'warn', /עמוס היום/, false],
    ['an event not yet in the cloud', { claim: claimErr('P0002', 'event not found'), model: { kind: 'answer', text: '{}' } }, 'warn', /עוד לא נשמר/, false],
    ['the model never answers', { model: { kind: 'hang' } }, 'warn', /יותר מדי זמן/, true],
    ['a malformed reply', { model: { kind: 'answer', text: 'Here are the columns: name is 1 SECRET' } }, 'warn', /לא הצלחנו לקרוא/, true],
    ['a reply cut at max_tokens', { model: { kind: 'message', message: { content: [{ type: 'text', text: '{"header_row":3,"columns":{"name":1,' }], stop_reason: 'max_tokens' } } }, 'warn', /לא הצלחנו לקרוא/, true],
    ['a refusal', { model: { kind: 'message', message: { content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'general_harms', explanation: 'SECRET' } } } }, 'warn', /העתיקו את השמות/, true],
    ['a reply with no name column', { model: { kind: 'answer', text: JSON.stringify({ ...good, columns: { ...good.columns, name: null } }) } }, 'warn', /עמודה של שמות/, true],
    ['columns out of range only', { model: { kind: 'answer', text: JSON.stringify({ header_row: 99, columns: { ...good.columns, name: 40, phone: 41 }, note: null }) } }, 'warn', /עמודה של שמות/, true],
    ['the model API down (500)', { model: { kind: 'status', status: 500, body: { type: 'error', error: { type: 'api_error', message: 'SECRET' } } } }, 'err', /לא זמינה כרגע/, true],
    ['the model API overloaded (529)', { model: { kind: 'status', status: 529, body: { type: 'error', error: { type: 'overloaded_error', message: 'SECRET' } } } }, 'err', /לא זמינה כרגע/, true],
    ['the connection to the model dropped', { model: { kind: 'throw' } }, 'err', /נסו שוב/, true],
  ];
  for (const [what, sc, level, text, modelCalled] of cases) {
    await control('/__scenario', { claim: null, ...sc });
    const m = await requestSheetMapping(supabase, sheet, EV);
    const last = await control('/__last');
    const reachedModel = last.calls.some(c => c.includes('anthropic'));
    ok(!m.ok && m.level === level && text.test(m.message) && hebrew.test(m.message) && !transport.test(m.message) && reachedModel === modelCalled && !last.unexpected,
       `${what}: ${level}, "${m.message?.slice(0, 40)}…"${modelCalled ? '' : ', no model call'}`,
       JSON.stringify({ ok: m.ok, level: m.level, msg: m.message, reachedModel }));
  }
  // An answer with a duplicate and an impossible column is cleaned, not trusted.
  await control('/__scenario', { claim: null, model: { kind: 'answer', text: JSON.stringify({ header_row: good.header_row, columns: { ...good.columns, group: good.columns.phone, notes: 77 }, note: 'עמודה 5 לא ברורה' }) } });
  const dup = await requestSheetMapping(supabase, sheet, EV);
  ok(dup.ok && dup.columns.phone === good.columns.phone && dup.columns.group === undefined && dup.columns.notes === undefined && dup.note === 'עמודה 5 לא ברורה',
     'a column named twice keeps its first field; a column past the sheet is dropped; the model\'s note is kept', JSON.stringify(dup));
} finally {
  deno?.kill('SIGKILL');
  rmSync(OUT, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
