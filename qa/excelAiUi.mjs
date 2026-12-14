// The Excel AI step (WORKPLAN 153) in a real browser, signed in — 14.12.
//
// A dev server pointed at a Supabase host that does not exist, a session in
// localStorage, an event with a cloud id, and read-guest-sheet answered here
// the way the function answers (the sample it is sent → normalizeSheetMapping
// of a correct model reply, or one of its failures). Real files through the
// real file input, at iPhone 13 and at 1440×900. What is measured, read back
// from the DOM and from localStorage:
//   • AI reads a sheet the code could not: the request carries no whole phone,
//     the review says "✦ AI זיהה", and after "הוסיפו" every guest is stored
//     with the right name, phone, seats and side;
//   • the model too slow, the code has a guess: the guess, with "בדקו כל עמודה";
//   • the platform cuts the function (546, HTML), no guess: one Hebrew toast,
//     no English, nothing added;
//   • no sideways scroll.
//
//   node qa/excelAiUi.mjs      (starts and stops its own dev server)
import { createRequire } from 'module';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startDev } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium, devices } = require('playwright');
const XLSX = await import('/home/user/kochav-hashulchan-app/node_modules/xlsx/xlsx.mjs');
const { makeAiSheet } = await import('../src/utils/guestSheetFixtures.js');
const { sheetSample, normalizeSheetMapping } = await import('../supabase/functions/_shared/guestSheetMap.js');

let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };

const DIR = mkdtempSync(join(tmpdir(), 'excelai-ui-'));
const write = (name, aoa) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'גיליון1');
  const p = join(DIR, name);
  writeFileSync(p, Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
  return p;
};
const contact = makeAiSheet(400, 'contact', 41);
const letters = makeAiSheet(100, 'letters', 42);
const files = {
  contact: write('contact.xlsx', contact.aoa),
  letters: write('letters.xlsx', letters.aoa),
  numbers: write('numbers.xlsx', [['קוד', 'מספר'], ['11', '050-1234567'], ['12', '052-7654321'], ['13', '054-1112223']]),
};

const CLOUD = '44444444-4444-4444-8444-444444444444';
const ev = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests: [], tables: [], seating: {}, constraints: [], tasks: [], vendors: [],
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' },
  createdAt: 1, updatedAt: 1, cloudId: CLOUD,
};
const KEYS = ['kochav_hashulchan_v1::u_u-host', 'kochav_hashulchan_v1'];

const { base, stop } = await startDev(5197, { VITE_SUPABASE_URL: 'https://stub.supabase.co', VITE_SUPABASE_ANON_KEY: 'stub-anon-key' });
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  for (const [label, ctxOpts] of [['iPhone 13', { ...devices['iPhone 13'] }], ['1440×900', { viewport: { width: 1440, height: 900 } }]]) {
    console.log(`\n══ ${label}`);
    const ctx = await b.newContext(ctxOpts);
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
    let mode = 'answer', answer = null, sent = null;
    await p.route('**/stub.supabase.co/**', async (route) => {
      const req = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (req.url().includes('/functions/v1/read-guest-sheet')) {
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        sent = JSON.parse(req.postData() || '{}');
        if (mode === 'answer') {
          const body = { ...normalizeSheetMapping(answer, sheetSample(sent.rows)), remaining: 29 };
          return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
        }
        if (mode === 'timeout') return route.fulfill({ status: 504, contentType: 'application/json', headers: cors,
          body: JSON.stringify({ error: 'model_timeout', note: 'הקריאה האוטומטית לוקחת יותר מדי זמן. נסו שוב בעוד רגע, או העתיקו את השמות והדביקו אותם.' }) });
        if (mode === 'cut') return route.fulfill({ status: 546, contentType: 'text/html', headers: cors, body: '<html><body>WORKER_LIMIT</body></html>' });
      }
      // An event with a cloud id and an empty, authoritative list would read
      // as "deleted elsewhere" — the cloud read fails instead, as offline.
      if (req.url().includes('/rest/v1/events') && req.method() === 'GET') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: req.url().includes('/rest/v1/') ? '[]' : '{}' });
    });

    await p.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
    await waitForMount(p);
    const seed = async () => {
      await p.evaluate(() => {
        const year = Math.floor(Date.now() / 1000) + 31_536_000;
        localStorage.setItem('sb-stub-auth-token', JSON.stringify({
          access_token: 'stub-access', refresh_token: 'stub-refresh', token_type: 'bearer', expires_in: 31_536_000, expires_at: year,
          user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'host@example.com', app_metadata: {}, user_metadata: {} },
        }));
      });
      for (const k of KEYS) await p.evaluate(([key, e]) => localStorage.setItem(key, JSON.stringify({ events: [e], activeEventId: 'e1' })), [k, ev]);
      await assertSeedHeld(p, KEYS);
      await p.goto(`${base}/events/e1/guests`, { waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => [...document.querySelectorAll('button')].some(x => /להדביק רשימה/.test(x.textContent)), null, { timeout: 60000 });
      await p.keyboard.press('Escape');
      await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /להדביק רשימה/.test(x.textContent)).click());
      await p.waitForFunction(() => [...document.querySelectorAll('button')].some(x => /העלו קובץ אקסל/.test(x.textContent)), null, { timeout: 10000 });
    };
    const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host') || '{"events":[]}').events.find(e => e.id === 'e1'));
    const noSideways = () => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); return window.scrollX === 0; });

    console.log('── AI reads a sheet the code could not ("יצירת קשר" over the phones)');
    await seed();
    mode = 'answer'; answer = contact.answer; sent = null;
    await p.setInputFiles('input[type="file"][aria-label*="אקסל"]', files.contact);
    await p.waitForFunction(() => /✦ AI זיהה את העמודות/.test(document.body.textContent), null, { timeout: 30000 }).catch(() => {});
    ok(sent?.eventId === CLOUD && Array.isArray(sent?.rows) && sent.rows.length <= 25, 'the request: this event\'s cloud id, at most 25 rows', `${sent?.eventId} ${sent?.rows?.length}`);
    ok(sent && !sent.rows.flat().some(c => /\d{4}/.test(String(c).replace(/[\s\-().+]/g, ''))), 'no whole phone in it');
    ok(await p.evaluate(() => /✦ AI זיהה את העמודות/.test(document.body.textContent)), 'the review says "✦ AI זיהה את העמודות"');
    ok(await noSideways(), 'no sideways scroll on the review');
    const btn = await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /הוסיפו \d+ אורחים/.test(x.textContent))?.textContent);
    ok(new RegExp(`הוסיפו ${contact.truth.length} אורחים · 400 מקומות`).test(btn || ''), `the confirm button: ${contact.truth.length} guests, 400 seats`, btn);
    await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /הוסיפו \d+ אורחים/.test(x.textContent))?.click());
    await p.waitForFunction(() => (JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host') || '{"events":[]}').events.find(e => e.id === 'e1')?.guests?.length || 0) > 0, null, { timeout: 10000 }).catch(() => {});
    const st = await stored();
    const byName = new Map((st?.guests || []).map(g => [g.name, g]));
    const wrong = contact.truth.filter(t => { const g = byName.get(t.name); return !g || (g.phone || '') !== t.phone || (g.count || 1) !== t.count || g.side !== t.side; });
    ok(st?.guests?.length === contact.truth.length && wrong.length === 0, 'stored: every guest — name, phone, seats, side', `${st?.guests?.length} stored, ${wrong.length} wrong ${wrong.slice(0, 2).map(t => t.name).join(', ')}`);
    ok((st?.guests || []).reduce((s, g) => s + (g.count || 1), 0) === 400, 'stored: the seats add up to 400');
    ok(!(st?.guests || []).some(g => /\d{7}/.test(String(g.group || '').replace(/\D/g, ''))), 'no phone stored as a group');

    console.log('── the model too slow; the code has a guess');
    await seed();
    mode = 'timeout';
    await p.setInputFiles('input[type="file"][aria-label*="אקסל"]', files.letters);
    await p.waitForFunction(() => /לא זיהינו את הכותרות בקובץ/.test(document.body.textContent), null, { timeout: 30000 }).catch(() => {});
    ok(await p.evaluate(() => /לא זיהינו את הכותרות בקובץ/.test(document.body.textContent)), 'the guess, with "בדקו כל עמודה לפני ההוספה"');
    const btn2 = await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /הוסיפו \d+ אורחים/.test(x.textContent))?.textContent);
    ok(new RegExp(`הוסיפו ${letters.truth.length} אורחים`).test(btn2 || ''), 'every row of the file is in the review — nothing lost', btn2);
    ok(((await stored())?.guests || []).length === 0, 'nothing added before "הוסיפו"');

    console.log('── the platform cuts the function; no guess');
    await seed();
    mode = 'cut';
    await p.setInputFiles('input[type="file"][aria-label*="אקסל"]', files.numbers);
    await p.waitForFunction(() => /נסו שוב בעוד רגע/.test(document.body.textContent), null, { timeout: 30000 }).catch(() => {});
    const toast = await p.evaluate(() => [...document.querySelectorAll('body *')].filter(x => x.children.length === 0 && /נסו שוב בעוד רגע/.test(x.textContent)).map(x => x.textContent)[0] || '');
    ok(/[א-ת]/.test(toast) && !/Edge Function|non-2xx|WORKER/i.test(toast), 'one Hebrew sentence on screen, nothing of the transport', toast);
    ok(!(await p.evaluate(() => /Edge Function|non-2xx/.test(document.body.textContent))), 'no English error anywhere on the page');
    ok(((await stored())?.guests || []).length === 0, 'the list untouched');
    ok(await p.evaluate(() => [...document.querySelectorAll('button')].some(x => /העלו קובץ אקסל/.test(x.textContent) && !x.disabled)), 'the upload button is back, ready for another try');
    ok(await noSideways(), 'no sideways scroll');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
} finally {
  await b.close();
  stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
