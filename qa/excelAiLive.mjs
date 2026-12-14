/* The Excel AI step (WORKPLAN 153) against PRODUCTION — the live half of
 * qa/excelAiOffline.mjs. Written 14.12; NOT RUN YET: it needs the owner's
 * approval and a QA account he approves (it signs in, creates one event, and
 * spends 6 of that event's 30 "excel-import" calls — about ₪0.01 in all).
 *
 *   EXCEL_AI_LIVE=1 QA_EMAIL=… QA_PASSWORD=… \
 *   SUPABASE_URL=https://<project>.supabase.co SUPABASE_ANON_KEY=… \
 *   node qa/excelAiLive.mjs
 *
 * (SUPABASE_URL / SUPABASE_ANON_KEY fall back to VITE_SUPABASE_URL /
 * VITE_SUPABASE_ANON_KEY, from the environment or from .env.local / .env.)
 * Never put the credentials in a file in the repo.
 *
 * What it does, in order:
 *   1. signs in to the QA account (email + password from the environment);
 *   2. two free checks first — they are refused before the claim, so they
 *      spend nothing: an event id that is not the account's (→ 404 "עוד לא
 *      נשמר"), and a call with no session (→ 401, Hebrew in the app);
 *   3. creates ONE event ("QA 153 — למחיקה"), as the app does (RLS: own rows);
 *   4. for each of the six files qa/excelAiOffline.mjs uses (five messy
 *      sheets + a windows-1255 CSV): builds the real file bytes, reads them as
 *      the app does, sends them through the app's own requestSheetMapping and
 *      the real supabase-js client to the deployed read-guest-sheet, then
 *      compares what the model answered with the ground truth:
 *        strict — the name (or first+last), phone and count columns, the
 *                 header row, and every guest's name/phone/count after the
 *                 code reads the whole file with that answer;
 *        soft   — side / group / notes columns (reported, not failed);
 *   5. deletes the event in `finally` — whatever happened above. Its AI usage
 *      rows go with it (trigger trg_ai_usage_forget_event).
 *
 * Limits it runs into: the account's event cap (events_enforce_caps — use a
 * QA account with room for one more event) and the per-user hourly cap of 10
 * "excel-import" calls (two runs inside an hour hit it on the second run).
 *
 * Exit 0 when every strict check passed. A JSON report goes to
 * EXCEL_AI_LIVE_OUT (default: excel-ai-live-<time>.json in the OS temp dir).
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const require = createRequire(ROOT + '/');

if (process.env.EXCEL_AI_LIVE !== '1') {
  console.error('This runs against production (one event, 6 AI calls). Set EXCEL_AI_LIVE=1 once the owner has approved it.');
  process.exit(2);
}
const fromDotenv = (k) => {
  for (const f of ['.env.local', '.env']) {
    const p = join(ROOT, f);
    if (!existsSync(p)) continue;
    const m = readFileSync(p, 'utf8').match(new RegExp(`^${k}=(.*)$`, 'm'));
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return undefined;
};
const env = (k) => process.env[k] || process.env[`VITE_${k}`] || fromDotenv(`VITE_${k}`);
const URL_ = env('SUPABASE_URL'), ANON = env('SUPABASE_ANON_KEY');
const EMAIL = process.env.QA_EMAIL, PASSWORD = process.env.QA_PASSWORD;
for (const [k, v] of [['SUPABASE_URL', URL_], ['SUPABASE_ANON_KEY', ANON], ['QA_EMAIL', EMAIL], ['QA_PASSWORD', PASSWORD]]) {
  if (!v) { console.error(`missing ${k}`); process.exit(2); }
}

const XLSX = require('xlsx');
const { createClient } = require('@supabase/supabase-js');
const { readGuestSheet, sheetRowsFromBuffer } = await import(ROOT + '/src/utils/guestSheetImport.js');
const { requestSheetMapping, sampleOf } = await import(ROOT + '/src/utils/guestSheetAI.js');
const { makeAiSheet, AI_STYLES, FIXTURE_CTX } = await import(ROOT + '/src/utils/guestSheetFixtures.js');
const { normalizeSheetMapping } = await import(ROOT + '/supabase/functions/_shared/guestSheetMap.js');

let fails = 0, softs = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const soft = (c, what, detail = '') => { if (!c) softs++; console.log(`  ${c ? 'ok  ' : 'soft'} ${what}${detail ? '  — ' + detail : ''}`); };
const report = { startedAt: new Date().toISOString(), project: URL_.replace(/^https?:\/\//, '').split('.')[0], sheets: [], free: {}, cleanup: null };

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

const supabase = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
let eventId = null;
try {
  console.log('── sign in');
  const { data: auth, error: authErr } = await supabase.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  ok(!authErr && auth?.user?.id, 'signed in to the QA account', authErr?.message);
  if (authErr) throw new Error('sign-in failed');
  const userId = auth.user.id;

  console.log('\n── free checks (refused before the claim: nothing spent)');
  const probe = makeAiSheet(100, 'contact', 21);
  const foreign = await requestSheetMapping(supabase, probe.aoa, crypto.randomUUID());
  report.free.foreignEvent = foreign;
  ok(!foreign.ok && /עוד לא נשמר/.test(foreign.message), 'an event that is not this account\'s: "האירוע עוד לא נשמר…"', foreign.message);
  const anon = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const noSession = await requestSheetMapping(anon, probe.aoa, crypto.randomUUID());
  report.free.noSession = noSession;
  ok(!noSession.ok && /[א-ת]/.test(noSession.message) && !/Edge Function|non-2xx|Unauthorized/i.test(noSession.message),
     'no session: refused, and the host reads Hebrew', noSession.message);

  console.log('\n── one event');
  const localId = `qa-153-${Date.now()}`;
  const { data: ev, error: evErr } = await supabase.from('events')
    .insert({ user_id: userId, name: 'QA 153 — למחיקה', payload: { localId, qa: 'excelAiLive' } })
    .select('id').single();
  ok(!evErr && ev?.id, 'created', evErr?.message ?? ev?.id);
  if (evErr) throw new Error('event insert failed');
  eventId = ev.id;

  const files = AI_STYLES.map(kind => ({ kind, n: 400, ...makeAiSheet(400, kind, 31), make: xlsxBytes }));
  files.push({ kind: 'contact as windows-1255 CSV', n: 300, ...makeAiSheet(300, 'contact', 32), make: (aoa) => cp1255(csv(aoa).replace(/—/g, '-')) });

  for (const f of files) {
    console.log(`\n── ${f.kind}`);
    const sheet = sheetRowsFromBuffer(f.make(f.aoa), XLSX);
    const own = readGuestSheet(sheet, FIXTURE_CTX);
    ok(own.needsAI, 'the app would ask for AI on this file');
    const t0 = Date.now();
    const m = await requestSheetMapping(supabase, sheet, eventId);
    const ms = Date.now() - t0;
    const want = normalizeSheetMapping(f.answer, sampleOf(sheet).rows);
    const entry = { kind: f.kind, ms, ok: m.ok, message: m.message ?? null, got: m.ok ? { columns: m.columns, headerRow: m.headerRow, note: m.note } : null,
      want: { columns: want.columns, headerRow: f.headerAt } };
    report.sheets.push(entry);
    ok(m.ok, `the model answered (${ms} ms)`, m.ok ? (m.note ? `note: ${m.note}` : '') : m.message);
    if (!m.ok) continue;
    const c = m.columns, w = want.columns;
    const nameOk = w.name !== undefined ? c.name === w.name : (c.first === w.first && c.last === w.last);
    ok(nameOk, 'the name column(s)', `got ${JSON.stringify({ name: c.name, first: c.first, last: c.last })} want ${JSON.stringify({ name: w.name, first: w.first, last: w.last })}`);
    ok(c.phone === w.phone, 'the phone column', `got ${c.phone} want ${w.phone}`);
    ok(c.count === w.count, 'the count column', `got ${c.count} want ${w.count}`);
    ok(m.headerRow === f.headerAt, 'the header row', `got ${m.headerRow} want ${f.headerAt}`);
    for (const k of ['side', 'group', 'notes']) {
      if (w[k] !== undefined || c[k] !== undefined) soft(c[k] === w[k], `the ${k} column`, `got ${c[k]} want ${w[k]}`);
    }
    const res = readGuestSheet(sheet, FIXTURE_CTX, m);
    const byName = new Map(res.rows.map(r => [r.name, r]));
    const wrong = f.truth.filter(t => { const g = byName.get(t.name); return !g || (g.phone || '') !== t.phone || (g.count || 1) !== t.count; });
    entry.rows = { read: res.rows.length, truth: f.truth.length, wrong: wrong.length, sample: wrong.slice(0, 3).map(t => t.name) };
    ok(wrong.length === 0 && res.rows.length === f.truth.length, `every guest's name, phone and count (${f.truth.length - wrong.length} of ${f.truth.length})`, wrong.slice(0, 2).map(t => t.name).join(', '));
    const sides = f.truth.filter(t => 'side' in t && byName.get(t.name)?.side !== t.side).length;
    if (f.truth.some(t => 'side' in t)) soft(sides === 0, 'every guest\'s side', `${sides} differ`);
  }
} catch (e) {
  fails++;
  console.log(`  FAIL ${e.message}`);
  report.error = e.message;
} finally {
  if (eventId) {
    const { error } = await supabase.from('events').delete().eq('id', eventId);
    const { data: left } = await supabase.from('events').select('id').eq('id', eventId);
    report.cleanup = { eventId, deleted: !error && !(left || []).length, error: error?.message ?? null };
    console.log(`\n── cleanup: event ${eventId} ${report.cleanup.deleted ? 'deleted' : 'NOT DELETED — delete it by hand: ' + (error?.message ?? 'still there')}`);
    if (!report.cleanup.deleted) fails++;
  }
  await supabase.auth.signOut().catch(() => {});
  report.finishedAt = new Date().toISOString();
  report.fails = fails;
  report.softs = softs;
  const out = process.env.EXCEL_AI_LIVE_OUT || join(tmpdir(), `excel-ai-live-${Date.now()}.json`);
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`\nreport: ${out}`);
}
console.log(fails ? `\n${fails} FAILED (${softs} soft)` : `\nall strict checks passed (${softs} soft)`);
process.exit(fails ? 1 : 0);
