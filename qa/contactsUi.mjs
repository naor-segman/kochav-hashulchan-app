// Guests from the phone's contacts (WORKPLAN 152), driven in a real browser.
//
// Host screen (a normal build, no Supabase): a .vcf export — iPhone 3.0,
// Android 2.1 quoted-printable Hebrew, a contact already on the list — through
// the real file input; picked in the list (count + companion names) and one at
// a time (a real pointer drag to the right, the arrow keys, the buttons); then
// the review and "הוסיפו". Read back from localStorage, not from the code.
// Then the Android Contact Picker, simulated (Chromium on Linux has none).
//
// Shared table (a production-shaped build, Supabase pointed at a stub this
// script answers): side once, group, pick, "הוסיפו לטבלה" — and what reached
// the server is read from the stub's own record of the RPC bodies.
//
//   npm run build && node qa/contactsUi.mjs
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';

import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium } = createRequire(ROOT + '/')('playwright');

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const DIR = mkdtempSync(join(tmpdir(), 'contacts-'));
const cards = [
  // iPhone 3.0, preferred number second.
  'BEGIN:VCARD\r\nVERSION:3.0\r\nN:ישראלי;ישראל;;;\r\nFN:ישראל ישראלי\r\nTEL;type=HOME:03-5551234\r\nitem1.TEL;type=pref:+972 52-123-4567\r\nEND:VCARD',
  // Android 2.1, Hebrew in quoted-printable with a soft break.
  'BEGIN:VCARD\r\nVERSION:2.1\r\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=D7=A9=D7=A8=D7=94=20=D7=9B=\r\n=D7=94=D7=9F\r\nTEL;CELL:050-1112222\r\nEND:VCARD',
  // Already on the guest list (same phone).
  'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:דנה ל.\r\nTEL:054-7654321\r\nEND:VCARD',
];
for (let i = 0; i < 37; i++) cards.push(`BEGIN:VCARD\r\nVERSION:3.0\r\nFN:איש קשר ${String(i + 1).padStart(2, '0')}\r\nTEL:052-00000${String(i).padStart(2, '0')}\r\nEND:VCARD`);
const VCF = join(DIR, 'contacts.vcf');
writeFileSync(VCF, cards.join('\r\n') + '\r\n');

const ev = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests: [{ id: 'g0', name: 'דנה לוי', phone: '0547654321', count: 1, side: 'bride', group: 'משפחה', rsvp: 'pending' }],
  tables: [], seating: {}, constraints: [],
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' },
  createdAt: 1, updatedAt: 1,
};
const click = (p, re) => p.evaluate((src) => {
  const b = [...document.querySelectorAll('button')].find(x => new RegExp(src).test(x.textContent));
  if (!b) throw new Error('no button ' + src);
  b.click();
}, re.source);
const hasText = (p, re, timeout = 10000) => p.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source, { timeout });
// The guests screen's "from contacts" way, found by its accessible name. Under
// 480px its long title is display:none and only "מאנשי הקשר" shows (192 r3,
// M-03), so waiting for the long words in innerText timed out on a phone
// while the button was on screen. (click() matches textContent, which keeps
// the hidden title, so it still finds it.)
const WAY_CONTACTS = 'button[aria-label="לבחור מאנשי הקשר בטלפון"]';
const noHScroll = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x === 0; });

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  // ── host screen ──────────────────────────────────────────────────────────
  const { base, stop } = await startPreview(5197);
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errs = [];
    p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
    const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events.find(e => e.id === 'e1'));
    const openContacts = async () => {
      await p.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
      // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
      await waitForMount(p);
      await p.evaluate((e) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify({ events: [e], activeEventId: 'e1' })), ev);
      await assertSeedHeld(p);
      await p.goto(`${base}/events/e1/guests`, { waitUntil: 'domcontentloaded' });
      await p.waitForSelector(WAY_CONTACTS, { timeout: 30000 });
      await p.keyboard.press('Escape');
      await click(p, /לבחור מאנשי הקשר בטלפון/);
      await hasText(p, /העלו קובץ אנשי קשר/);
    };

    console.log('── host: a .vcf, the list and one at a time');
    await openContacts();
    ok(await p.evaluate(() => ![...document.querySelectorAll('button')].some(b => /בחרו ישר מאנשי הקשר/.test(b.textContent))),
      'no Contact Picker in this browser → only the file is offered');
    ok(await noHScroll(p), 'no sideways scroll at 390 (start)');
    await p.setInputFiles('input[aria-label="קובץ אנשי קשר (vcf)"]', VCF);
    await hasText(p, /40 אנשי קשר/);
    ok(true, '40 contacts read from the file');
    ok(await p.evaluate(() => [...document.querySelectorAll('li')].some(li => /שרה כהן/.test(li.textContent) && /0501112222/.test(li.textContent))),
      'Android quoted-printable Hebrew reads as "שרה כהן"');
    ok(await p.evaluate(() => [...document.querySelectorAll('li')].some(li => /דנה ל\./.test(li.textContent) && /כבר ברשימה/.test(li.textContent))),
      'a contact whose phone is already a guest is marked "כבר ברשימה"');

    await p.fill('input[aria-label="חיפוש באנשי הקשר"]', 'ישראל');
    await p.click('ul input[type="checkbox"]');
    await p.click('button[aria-label="יותר"]');
    await p.click('button[aria-label="יותר"]');
    await p.fill('input[aria-label="שמות המצטרפים — ישראל ישראלי"]', 'מיכל, אורי');
    ok(await noHScroll(p), 'no sideways scroll at 390 (list, a row open)');
    await p.fill('input[aria-label="חיפוש באנשי הקשר"]', '');

    await click(p, /^לבחור בהחלקה$/);
    await hasText(p, /1 מתוך 40/);
    // Card 1 (Latin-free Hebrew order): drag it right with a real pointer.
    const card = p.locator('[tabindex="0"][aria-label*="חץ ימינה"]');
    const first = await card.getAttribute('aria-label');
    await p.waitForTimeout(700);   // the smooth scroll that brings the card up
    ok(await card.evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }),
      'switching to one at a time brings the card into view');
    const box = await card.boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + 20);
    await p.mouse.down();
    // Mid-drag (owner 11.12: the colour has to stand out on the name).
    const look = () => card.evaluate(el => ({
      bg: getComputedStyle(el).backgroundColor,
      // Owner 11.12 "די מקרטע" / blurred text: nothing animating under the
      // finger, and a plain sideways move — no rotation.
      transition: getComputedStyle(el).transitionDuration,
      flat: (() => { const m = getComputedStyle(el).transform; if (m === 'none') return true; const v = m.match(/matrix\(([^)]+)\)/)?.[1].split(',').map(Number); return !!v && v[1] === 0 && v[2] === 0 && Number.isInteger(v[4]); })(),
      name: getComputedStyle(el.querySelector('[class*="cardName"]')).color,
      stamp: [...el.querySelectorAll('span')].find(s => /מוזמן|דילוג/.test(s.textContent))?.textContent || '',
    }));
    for (let i = 1; i <= 5; i++) await p.mouse.move(box.x + box.width / 2 + i * 14, box.y + 20);
    const yes = await look();
    ok(yes.bg === 'rgb(15, 115, 80)' && yes.name === 'rgb(255, 255, 255)' && yes.stamp === '✓ מוזמן',
      'dragging right: the card fills green, the name white, "✓ מוזמן"', JSON.stringify(yes));
    ok(yes.transition === '0s' && yes.flat, 'under the finger: no transition, no rotation, whole pixels', JSON.stringify(yes));
    for (let i = 6; i <= 10; i++) await p.mouse.move(box.x + box.width / 2 + i * 14, box.y + 20);
    await p.mouse.up();
    await hasText(p, /2 מתוך 40/);
    ok(true, 'a drag to the right invites and moves on', first.split('.')[0]);
    // Left a little and back: red while there, and no decision on release.
    const box2 = await card.boundingBox();
    await p.mouse.move(box2.x + box2.width / 2, box2.y + 20);
    await p.mouse.down();
    // Only 28px: the colour shows from the start of the drag, not at the end.
    for (let i = 1; i <= 2; i++) await p.mouse.move(box2.x + box2.width / 2 - i * 14, box2.y + 20);
    const no = await look();
    ok(no.bg === 'rgb(188, 47, 42)' && no.name === 'rgb(255, 255, 255)' && no.stamp === '✕ דילוג',
      'dragging left 28px: the card already fills red, the name white, "✕ דילוג"', JSON.stringify(no));
    for (let i = 1; i >= 0; i--) await p.mouse.move(box2.x + box2.width / 2 - i * 14, box2.y + 20);
    await p.mouse.up();
    await p.waitForTimeout(200);
    ok(/2 מתוך 40/.test(await p.evaluate(() => document.body.innerText)), 'let go near the middle: no decision');
    await card.focus();
    await p.keyboard.press('ArrowLeft');
    await hasText(p, /3 מתוך 40/);
    await click(p, /^\s*מוזמן$/);
    await hasText(p, /4 מתוך 40/);
    ok(await noHScroll(p), 'no sideways scroll at 390 (one at a time)');
    await p.waitForTimeout(300);
    const tf = await card.evaluate(el => el.style.transform + ' | ' + getComputedStyle(el).transform);
    ok(/^ \| none$/.test(tf), 'the card is back in place after each decision', tf);
    await p.screenshot({ path: '/tmp/claude-0/s/094327049041/scratchpad/contacts-swipe.png' }).catch(() => {});
    const counter = await p.evaluate(() => [...document.querySelectorAll('span')].find(s => /^נבחרו/.test(s.textContent))?.textContent);
    ok(/^נבחרו 3 · 5 מקומות$/.test(counter || ''), 'the footer counts picks and seats', counter);

    // To the review and back (owner 11.12: "כשחזרתי הוא מחק את כל מה שעשיתי").
    await click(p, /המשך לבדיקה/);
    await hasText(p, /הוסיפו \d+ אורחים/);
    await click(p, /^חזרה לרשימה$/);
    await hasText(p, /4 מתוך 40/);
    const back = await p.evaluate(() => [...document.querySelectorAll('span')].find(s => /^נבחרו/.test(s.textContent))?.textContent);
    ok(/^נבחרו 3 · 5 מקומות$/.test(back || ''), 'back from the review: the same card (4 of 40) and the same picks', back);
    ok(await card.evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }),
      'back from the review: the card is on screen');

    // Saved on the device (owner 11.12: "חשוב שזה ישמור את מה שהם עושים").
    const picksNow = () => p.evaluate(() => [...document.querySelectorAll('span')].find(s => /^נבחרו/.test(s.textContent))?.textContent);
    await click(p, /פשוט להקליד בעצמכם/);
    await click(p, /לבחור מאנשי הקשר בטלפון/);
    await hasText(p, /4 מתוך 40/);
    ok(/^נבחרו 3 · 5 מקומות$/.test(await picksNow() || ''), 'another way and back: the same card and picks');
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector(WAY_CONTACTS, { timeout: 30000 });
    await p.keyboard.press('Escape');
    await click(p, /לבחור מאנשי הקשר בטלפון/);
    await hasText(p, /4 מתוך 40/);
    ok(/^נבחרו 3 · 5 מקומות$/.test(await picksNow() || ''), 'after a reload: the same card and picks');
    await click(p, /^לבחור מרשימה$/);
    await p.fill('input[aria-label="חיפוש באנשי הקשר"]', 'ישראל');
    const caps = await p.evaluate(() => [...document.querySelectorAll('ul span')].map(s => s.textContent).filter(t => /סך הכל|כמות מוזמנים/.test(t)));
    ok(caps.join('|') === 'סך הכל 3 אנשים', 'under ישראל\'s count (3): "סך הכל 3 אנשים"', caps.join('|'));
    await p.fill('input[aria-label="חיפוש באנשי הקשר"]', '');

    await click(p, /המשך לבדיקה/);
    await hasText(p, /הוסיפו \d+ אורחים/);
    await click(p, /הוסיפו \d+ אורחים/);
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events[0].guests.length === 4, null, { timeout: 10000 }).catch(() => {});
    const st = await stored();
    const isr = st.guests.find(g => g.name === 'ישראל ישראלי');
    ok(st.guests.length === 4, 'stored: the existing guest + 3 picked', String(st.guests.length));
    ok(isr && isr.count === 3 && isr.phone === '0521234567' && JSON.stringify(isr.companions) === '["מיכל","אורי"]',
      'stored: count 3, the preferred phone, both companion names', JSON.stringify(isr));
    ok(isr && /035551234/.test(isr.notes || ''), 'stored: the second phone in the notes', isr?.notes);
    ok(st.guests.filter(g => g.id !== 'g0').every(g => g.side === 'bride' && g.rsvp === 'pending'), 'stored: the panel\'s side on every new guest');
    ok(await p.evaluate(() => localStorage.getItem('contactsDraft:event:e1')) === null, 'added: the saved picks are cleared from the device');

    console.log('── host: the Android Contact Picker (simulated)');
    await p.addInitScript(() => {
      Object.defineProperty(navigator, 'contacts', { configurable: true, value: {
        select: async (props, opts) => {
          window.__pickerAsked = { props, opts };
          return [{ name: ['רוני מהטלפון'], tel: ['+972 58-765-4321'] }, { name: ['תמר'], tel: [] }];
        },
      } });
    });
    await openContacts();
    await click(p, /בחרו ישר מאנשי הקשר/);
    await hasText(p, /נבחרו 2/);
    ok(JSON.stringify(await p.evaluate(() => window.__pickerAsked)) === '{"props":["name","tel"],"opts":{"multiple":true}}',
      'asks the picker for names and phones, many at once');
    await click(p, /המשך לבדיקה/);
    await hasText(p, /הוסיפו \d+ אורחים/);
    await click(p, /הוסיפו \d+ אורחים/);
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events[0].guests.length === 3, null, { timeout: 10000 }).catch(() => {});
    const st2 = await stored();
    ok(st2.guests.some(g => g.name === 'רוני מהטלפון' && g.phone === '0587654321') && st2.guests.some(g => g.name === 'תמר'),
      'stored: both picked contacts', st2.guests.map(g => g.name).join(', '));
    ok(errs.length === 0, 'no page errors (host)', errs.join(' | '));
    await p.close();
  } finally { await stop(); }

  // ── shared table ─────────────────────────────────────────────────────────
  console.log('── shared table: side once, group, pick');
  const SUPA = 'http://127.0.0.1:4721';
  const OUT = mkdtempSync(join(tmpdir(), 'contacts-collab-'));
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' },
  });
  const server = await startPreview(4720, ROOT, ['--outDir', OUT]);
  try {
    const table = [{ id: 'r1', name: 'משפחת כהן', phone: '0501112222', side: 'bride', guest_group: 'משפחה', guests_count: 1, companions: [] }];
    const upserts = [];
    let inFlight = 0, most = 0;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.route(SUPA + '/**', async (route) => {
      const url = route.request().url();
      const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
      if (url.includes('/rpc/collab_event_by_token')) return json({ id: 'c1', name: 'החתונה', type: 'חתונה', bride_name: 'דנה', groom_name: 'יוסי', custom_groups: [] });
      if (url.includes('/rpc/collab_list_by_token')) return json(table);
      if (url.includes('/rpc/collab_upsert_by_token')) {
        inFlight++; most = Math.max(most, inFlight);
        const body = JSON.parse(route.request().postData() || '{}');
        await new Promise(r => setTimeout(r, 40));
        upserts.push(body);
        const i = table.findIndex(r => r.id === body.row_data.id);
        if (i >= 0) table[i] = body.row_data; else table.push(body.row_data);
        inFlight--;
        return json(null);
      }
      return json({});
    });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
    await p.goto(server.base + '/collab/tok12345');
    await hasText(p, /טבלת האורחים השיתופית/, 20000);
    await click(p, /מאנשי הקשר בטלפון/);
    // 192 r3: the side and group are asked BEFORE the contacts, not in the
    // picker's footer after them (CollabScreen — the footer took 299px of a
    // 568px screen while names were being ticked). The old order — pick, then
    // "cannot add before choosing a side", then choose — waited for a file
    // input that is not on the page until the question is answered.
    await hasText(p, /קודם, מאיזה צד אתם ולאיזו קבוצה/);
    ok(await p.locator('input[aria-label="קובץ אנשי קשר (vcf)"]').count() === 0,
      'the side and group are asked before any contact is offered');
    await p.click('button:text-is("צד יוסי")');
    await p.selectOption('select[aria-label="הקבוצה של מי שתבחרו"]', 'חברים');
    await p.setInputFiles('input[aria-label="קובץ אנשי קשר (vcf)"]', VCF);
    await hasText(p, /40 אנשי קשר/);
    ok(await p.evaluate(() => [...document.querySelectorAll('li')].some(li => /שרה כהן/.test(li.textContent) && /כבר ברשימה/.test(li.textContent))),
      'a contact already in the shared table is marked');
    await p.fill('input[aria-label="חיפוש באנשי הקשר"]', 'איש קשר 0');
    const boxes = p.locator('ul input[type="checkbox"]');
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await hasText(p, /יתווספו לצד יוסי · חברים/);
    ok(true, 'the footer says where they will go, in one line');
    ok(await noHScroll(p), 'no sideways scroll at 390 (shared table, contacts open)');
    await click(p, /הוסיפו לטבלה/);
    await p.waitForFunction(() => true);
    for (let i = 0; i < 50 && upserts.length < 2; i++) await p.waitForTimeout(100);
    ok(upserts.length === 2, 'two rows reached the server', String(upserts.length));
    ok(upserts.every(b => b.token_value === 'tok12345' && b.row_data.side === 'groom' && b.row_data.guest_group === 'חברים' && /^05200000\d\d$/.test(b.row_data.phone)),
      'each on the chosen side and group, with its phone', JSON.stringify(upserts.map(b => [b.row_data.name, b.row_data.side, b.row_data.guest_group, b.row_data.phone])));
    ok(most === 1, 'written one after another, not at once', `max in flight ${most}`);
    await p.waitForTimeout(3500);   // a poll round: the rows stay
    ok(await p.locator('input[aria-label="שם מלא"]').count() === 3, 'after a poll: the existing row + the two new ones');
    await p.reload();
    await hasText(p, /טבלת האורחים השיתופית/, 20000);
    await click(p, /מאנשי הקשר בטלפון/);
    ok(await p.evaluate(() => document.querySelector('button[aria-pressed="true"]')?.textContent === 'צד יוסי'),
      'the side is remembered on this phone');
    ok(errs.length === 0, 'no page errors (shared table)', errs.join(' | '));
    await ctx.close();
  } finally {
    await server.stop();
    rmSync(OUT, { recursive: true, force: true });
  }
} finally {
  await browser.close();
  rmSync(DIR, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
