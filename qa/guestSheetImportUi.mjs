// The Excel import (WORKPLAN 153), driven in a real browser.
//
// Real files go through the real file input: a 1,600-guest sheet in the
// "chaos" style (a different human slip on almost every row), and a Hebrew CSV
// saved as windows-1255 the way Hebrew Excel saves "CSV". Measured where it
// matters — in localStorage after "הוסיפו", not in the code that wrote it:
// the rows, the seats adding up to 1,600, each guest's side and group taken
// from the file. Also: the template downloads and reads back clean, and the
// panel has no sideways scroll at 390.
//
//   node qa/guestSheetImportUi.mjs      (starts and stops its own dev server)
import { createRequire } from 'module';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium } = require('playwright');
const XLSX = await import('/home/user/kochav-hashulchan-app/node_modules/xlsx/xlsx.mjs');
const { makeSheet } = await import('../src/utils/guestSheetFixtures.js');
const { readGuestSheet, sheetRowsFromBuffer } = await import('../src/utils/guestSheetImport.js');

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const DIR = mkdtempSync(join(tmpdir(), 'guestsheets-'));
const { aoa, truth } = makeSheet(1600, 'chaos', 1600);
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'גיליון1');
const big = join(DIR, 'guests-1600.xlsx');
writeFileSync(big, Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
const csvText = 'שם,טלפון,כמות,צד\r\nדנה כהן,050-1234567,2,כלה\r\nיוסי לוי,052-7654321,3,חתן\r\n';
const csv = join(DIR, 'guests.csv');
writeFileSync(csv, Buffer.from([...csvText].map(ch => { const c = ch.codePointAt(0); return c >= 0x5d0 && c <= 0x5ea ? 0xe0 + (c - 0x5d0) : c; })));

const ev = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests: [], tables: [], seating: {}, constraints: [],
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' },
  createdAt: 1, updatedAt: 1,
};

const { base, stop } = await startPreview(5196);
// A UTF-8 locale: this container runs in C, and there Chromium saves a download
// with a Hebrew name as "download" (measured 11.12 — with LC_ALL=C.UTF-8 the
// same click saves "תבנית-רשימת-אורחים.xlsx"). The site was right; the box was not.
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'],
  env: { ...process.env, LC_ALL: 'C.UTF-8' } });
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  await p.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(p);
  const seed = async () => {
    await p.evaluate((e) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify({ events: [e], activeEventId: 'e1' })), ev);
    await assertSeedHeld(p);
    await p.goto(`${base}/events/e1/guests`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => [...document.querySelectorAll('button')].some(x => /להדביק רשימה/.test(x.textContent)), null, { timeout: 30000 });
    await p.keyboard.press('Escape');
    await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /להדביק רשימה/.test(x.textContent)).click());
    await p.waitForFunction(() => [...document.querySelectorAll('button')].some(x => /העלו קובץ אקסל/.test(x.textContent)), null, { timeout: 10000 });
  };
  const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1') || '{"events":[]}').events.find(e => e.id === 'e1'));

  console.log('── 1,600 guests, a slip on almost every row');
  await seed();
  ok(await p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); return window.scrollX === 0; }), 'no sideways scroll at 390');
  const t0 = Date.now();
  await p.setInputFiles('input[type="file"][aria-label*="אקסל"]', big);
  await p.waitForFunction(() => /ככה הבנתי את הרשימה/.test(document.body.textContent), null, { timeout: 60000 });
  const ms = Date.now() - t0;
  const btn = await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /הוסיפו \d+ אורחים/.test(x.textContent))?.textContent);
  ok(new RegExp(`הוסיפו ${truth.length} אורחים · 1600 מקומות`).test(btn || ''), `the review: ${truth.length} rows, 1,600 seats`, `${btn} (${ms} ms)`);
  ok(await p.evaluate(() => [...document.querySelectorAll('li p')].some(x => /^צד (דנה|יוסי)/.test(x.textContent))), 'the review shows each row\'s side from the file');
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /הוסיפו \d+ אורחים/.test(x.textContent)).click());
  await p.waitForFunction((n) => (JSON.parse(localStorage.getItem('kochav_hashulchan_v1') || '{"events":[]}').events[0]?.guests?.length || 0) === n, truth.length, { timeout: 20000 }).catch(() => {});
  const st = await stored();
  ok(st.guests.length === truth.length, 'stored: every row', `${st.guests.length} / ${truth.length}`);
  ok(st.guests.reduce((s, g) => s + (g.count || 1), 0) === 1600, 'stored: the seats add up to 1,600', String(st.guests.reduce((s, g) => s + (g.count || 1), 0)));
  const byName = new Map(st.guests.map(g => [g.name, g]));
  const wrong = truth.filter(t => { const g = byName.get(t.name); return !g || g.side !== t.side || (g.phone || '') !== t.phone || (g.count || 1) !== t.count; });
  ok(wrong.length === 0, 'stored: name, phone, seats and side right on every row', wrong.slice(0, 2).map(t => `${t.name}: ${JSON.stringify(byName.get(t.name))}`).join(' | '));
  const groups = truth.filter(t => t.group !== undefined && byName.get(t.name)?.group !== t.group);
  ok(groups.length === 0, 'stored: each guest\'s group from the file', groups.slice(0, 2).map(t => `${t.name}: ${byName.get(t.name)?.group} ≠ ${t.group}`).join(' | '));

  console.log('── a Hebrew CSV saved as windows-1255');
  await seed();
  await p.setInputFiles('input[type="file"][aria-label*="אקסל"]', csv);
  await p.waitForFunction(() => /ככה הבנתי את הרשימה/.test(document.body.textContent), null, { timeout: 30000 });
  const names = await p.evaluate(() => [...document.querySelectorAll('input[aria-label^="שם, שורה"]')].map(i => i.value));
  ok(names.join('|') === 'דנה כהן|יוסי לוי', 'the names read as Hebrew, not "ãðä ëäï"', names.join('|'));

  console.log('── the template');
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /חזרה לרשימה/.test(x.textContent))?.click());
  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 15000 }),
    p.evaluate(() => [...document.querySelectorAll('button')].find(x => /הורידו את התבנית/.test(x.textContent)).click()),
  ]);
  const path = join(DIR, dl.suggestedFilename());
  await dl.saveAs(path);
  const rows = sheetRowsFromBuffer(readFileSync(path), XLSX);
  ok(dl.suggestedFilename() === 'תבנית-רשימת-אורחים.xlsx' && rows[0].join('|') === 'שם מלא|טלפון|כמה אנשים|שמות המצטרפים (אם ידוע)|צד|קבוצה|הערות',
     'downloads with our seven columns', `${dl.suggestedFilename()} ${rows[0].join('|')}`);
  ok(rows[1][4] === 'צד דנה' && rows[2][4] === 'צד יוסי', 'the examples use this event\'s sides', `${rows[1][3]} / ${rows[2][3]}`);
  const wbBack = XLSX.read(readFileSync(path), { type: 'buffer' });
  const help = XLSX.utils.sheet_to_json(wbBack.Sheets['מה לכתוב'] || {}, { header: 1 }).flat().join(' ');
  ok(wbBack.SheetNames.includes('מה לכתוב') && help.includes('צד דנה') && help.includes('צד יוסי') && /לא ייכנסו/.test(help),
     'a second sheet says what to write — this event\'s sides, its groups', wbBack.SheetNames.join(', '));
  const back = readGuestSheet(rows);
  ok(back.rows.length === 0 && back.skipped === 2, 'uploaded back untouched, the two examples are not guests', JSON.stringify(back.rows));

  ok(errs.length === 0, 'no page errors', errs.join(' | '));
} finally {
  await b.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
