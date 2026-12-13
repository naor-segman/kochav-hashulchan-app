// The guests screen on a phone and on a computer (WORKPLAN 192 — the owner on
// his own iPhone: "כל הממשק בטלפון לא כזה נוח"). Each check measures the real
// thing in a real browser — the row's place on screen, the element under a
// finger, what was written to localStorage — on iPhone 13 and at 1440x900.
//
//   npx vite build --outDir /tmp/x && node qa/guestsPhone.mjs /tmp/x
//   (no argument: ./dist)
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';

import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const R = createRequire(ROOT + '/');
const { chromium, devices } = R('playwright');
const OUT_DIR = process.argv[2] || 'dist';
const PORT = Number(process.env.PORT || 5311);

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 220 rows, every shape a real list has: families with companion names, long
// names, phones, notes, seated and not, answered and not.
const FIRST = ['דוד', 'שרה', 'משה', 'רחל', 'יוסי', 'מיכל', 'אבי', 'נועה', 'רון', 'תמר', 'אורי', 'מאיה'];
// 19 surnames x 12 first names: 220 different people, no digits in a name
// (a number in a name is read as a seat count, as a real paste would be).
const LAST = ['כהן', 'לוי', 'מזרחי', 'פרץ', 'ביטון', 'אזולאי', 'פרידמן', 'אברהם', 'דהן', 'חדד', 'עמר', 'גולן',
  'שלום', 'ברק', 'אוחיון', 'רוזן', 'קפלן', 'שטרן', 'נחום'];
const FRESH = ['אלון', 'ארז', 'גפן', 'דקל', 'הדס'];
const guests = [];
const tables = Array.from({ length: 22 }, (_, i) => ({ id: 't' + i, name: 'שולחן ' + (i + 1), capacity: 12 }));
const seating = {};
for (let i = 0; i < 220; i++) {
  const count = [1, 2, 4, 1, 3, 2][i % 6];
  const g = {
    id: 'g' + i, name: `${FIRST[i % 12]} ${LAST[Math.floor(i / 12)]}`, side: i % 2 ? 'groom' : 'bride',
    group: ['משפחה קרובה', 'חברים', 'עבודה', 'שכנים'][i % 4], count,
    companions: Array.from({ length: count - 1 }, (_, k) => FIRST[(i + k + 3) % 12]),
    phone: i % 5 === 4 ? '' : '05' + String(20000000 + i * 7919).padStart(8, '0'),
    notes: i % 9 === 0 ? 'צמחוני' : '', rsvp: ['pending', 'confirmed', 'declined', 'maybe'][i % 4], meal: 'regular',
  };
  guests.push(g);
  if (i % 2 === 0) seating[g.id] = 't' + (i % 22);
}
const EV = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests, tables, seating, constraints: [], tokens: {}, createdAt: 1, updatedAt: 1,
};
const STATE = JSON.stringify({ events: [EV], activeEventId: 'e1' });
const SCREENS = 'setup tables guests constraints seating site share rsvps collab costs tasks announce vendors quotes messages nametags album hub entrance app'.split(' ');

const KINDS = {
  phone: () => ({ ...devices['iPhone 13'], locale: 'he-IL' }),
  desk: () => ({ viewport: { width: 1440, height: 900 }, locale: 'he-IL' }),
  small: () => ({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'he-IL' }),
};

async function open(browser, kind, base, state = STATE) {
  const ctx = await browser.newContext({ ...KINDS[kind](), acceptDownloads: true });
  const p = await ctx.newPage();
  p._errs = [];
  p.on('pageerror', e => p._errs.push(e.message));
  await p.goto(base + '/app', { waitUntil: 'domcontentloaded' });
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(p);
  await p.evaluate(({ s, SCREENS }) => {
    localStorage.setItem('kochav_hashulchan_v1', s);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem('kochav_tour_v1', JSON.stringify(Object.fromEntries(SCREENS.map(x => [x, 1]))));
  }, { s: state, SCREENS });
  await assertSeedHeld(p);
  await p.goto(base + '/events/e1/guests', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-tour="guests.list"] button[aria-label^="עריכה: "]');
  await sleep(400);
  return p;
}
// A filter select — behind "סינון ומיון" on a phone since 192, in the bar
// itself before (and at a desk).
async function pick(p, label, value) {
  const sel = p.locator(`select[aria-label="${label}"]`);
  if (!(await sel.isVisible())) await p.locator('button[aria-controls="guest-filter-more"]').click();
  await sel.selectOption(value);
}
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events[0]);
// Found by the edit button's accessible name, so the same check runs against a
// build from before the fix (which has no data hooks of its own).
const nameOf = (id) => guests.find(x => x.id === id).name;
const editSel = (id) => `[data-tour="guests.list"] button[aria-label="עריכה: ${nameOf(id)}"]`;

// ── 1. Editing keeps your place (G-01 / M-02 / AV-01) ───────────────────────
async function editKeepsPlace(p, kind) {
  console.log(`[${kind}] editing a guest far down the list`);
  const id = 'g150';
  await p.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), editSel(id));
  await sleep(300);
  const before = await p.evaluate(() => Math.round(scrollY));
  const editBtn = p.locator(editSel(id));
  if (kind === 'phone') await editBtn.tap(); else await editBtn.click();
  await sleep(1200);
  const open1 = await p.evaluate(() => {
    // The form that holds this guest's name — wherever the screen put it.
    const name = [...document.querySelectorAll('input[placeholder="שם ושם משפחה"]')].find(i => i.value);
    const ed = name;
    const r = name?.getBoundingClientRect();
    return {
      scrollY: Math.round(scrollY), vh: innerHeight, hasEditor: !!ed,
      nameTop: r ? Math.round(r.top) : null, nameBottom: r ? Math.round(r.bottom) : null,
      focused: document.activeElement === name, value: name?.value,
    };
  });
  const want = guests.find(x => x.id === id).name;
  ok(open1.hasEditor && open1.value === want, 'the edit form opens with this guest in it', open1.value);
  ok(Math.abs(open1.scrollY - before) < open1.vh, 'the page stays near the row (no jump to the top)', `scrollY ${before} → ${open1.scrollY}`);
  ok(open1.nameTop >= 0 && open1.nameBottom <= open1.vh, 'the name field is on screen', `top ${open1.nameTop}, bottom ${open1.nameBottom}, vh ${open1.vh}`);
  ok(open1.focused, 'the cursor is in the name field');
  // The form's own heading and side buttons are not under the sticky search
  // bar (192 regression: the bar, stuck at the top, covered them on a phone).
  const head = await p.evaluate(() => {
    const ed = document.querySelector('[role="group"][aria-label^="עריכת אורח"]');
    if (!ed) return null;
    const probe = (el) => { const r = el.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { top: Math.round(r.top), hit: !!h && el.contains(h) }; };
    const title = [...ed.querySelectorAll('*')].find(x => x.children.length === 0 && /^עריכת אורח/.test(x.textContent.trim()));
    const side = [...ed.querySelectorAll('button')].find(b => /^צד /.test(b.textContent.trim()));
    return { title: title && probe(title), side: side && probe(side) };
  });
  if (head) {
    ok(head.title?.hit, "the editor's heading is not covered", `top ${head.title?.top}`);
    ok(!head.side || head.side.hit, "the editor's side buttons are not covered", `top ${head.side?.top}`);
  }
  await p.locator(`input[placeholder="שם ושם משפחה"][value="${open1.value}"]`).fill(open1.value + ' ב');
  await p.locator('button', { hasText: 'שמרו שינויים' }).click();
  await sleep(1200);
  const after = await p.evaluate((s) => {
    const btn = document.querySelector(s);
    const r = btn.closest('[class*="gRow"]').getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, scrollY: Math.round(scrollY),
      focusOnRowEdit: document.activeElement === btn,
      editorGone: ![...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'שמרו שינויים') };
  }, editSel(id).replace(nameOf(id), nameOf(id) + ' ב'));
  ok(after.editorGone, 'saving closes the form');
  ok(after.top < after.vh && after.bottom > 0, 'after saving, the edited row is on screen', `row ${after.top}..${after.bottom}, vh ${after.vh}`);
  ok(after.focusOnRowEdit, "the focus is back on the row's own edit button");
  const g = (await stored(p)).guests.find(x => x.id === id);
  ok(g.name === open1.value + ' ב', 'the edit is in localStorage', g.name);
}

// ── 2. The add form on a phone keyboard (G-18 / M-23) ───────────────────────
async function addFormKeyboard(p, kind) {
  console.log(`[${kind}] the add form and the keyboard`);
  const r = await p.evaluate(() => {
    const card = document.querySelector('[data-tour="guests.form"]');
    const hint = [...card.querySelectorAll('span')].find(s => /^Enter /.test(s.textContent));
    const ins = [...card.querySelectorAll('input')].filter(i => i.type !== 'hidden' && i.offsetParent);
    return {
      hintShown: !!hint && getComputedStyle(hint).display !== 'none',
      withHint: ins.filter(i => i.getAttribute('enterkeyhint')).length, inputs: ins.length,
      countMode: card.querySelector('input[type=number][max="50"]')?.getAttribute('inputmode'),
    };
  });
  ok(kind === 'phone' ? !r.hintShown : r.hintShown, kind === 'phone' ? 'no "Enter" sentence on a touch screen' : 'the "Enter" hint is there with a keyboard');
  ok(r.withHint === r.inputs, 'every field tells the keyboard what its action key does', `${r.withHint} of ${r.inputs}`);
  ok(r.countMode === 'numeric', 'the seat count asks for the number pad');
  const before = (await stored(p)).guests.length;
  await p.locator('[data-tour="guests.form"] input[placeholder="שם ושם משפחה"]').fill('אבי פרץ');
  const phone = p.locator('[data-tour="guests.form"] input[placeholder="052-1234567"]');
  await phone.fill('0521234567');
  await phone.press('Enter');
  await sleep(500);
  const after = (await stored(p)).guests;
  ok(after.length === before + 1 && after.at(-1).name === 'אבי פרץ', 'Enter in the phone field adds the guest', `${before} → ${after.length}`);
}

// ── 3. The import review (G-03 / G-04 / G-16) ───────────────────────────────
async function importReview(p, kind) {
  console.log(`[${kind}] pasting a list that is partly in already`);
  const fresh = Array.from({ length: 56 }, (_, i) => `${FIRST[i % 12]} ${FRESH[Math.floor(i / 12)]}${i % 3 === 0 ? ' +2' : ''}`);
  const text = guests.slice(0, 40).map(g => g.name).concat(fresh).join('\n');
  await p.locator('button', { hasText: 'להדביק רשימה שכבר יש לכם' }).click();
  await p.locator('textarea[aria-label="הדביקו כאן את רשימת השמות"]').fill(text);
  await p.locator('button', { hasText: /^בדקו \d+ אורחים/ }).click();
  await p.waitForSelector('text=ככה הבנתי את הרשימה');
  await sleep(300);
  const r = await p.evaluate(() => {
    const ul = document.querySelector('[class*="ImportReview"] ul, ul[class*="rows"]');
    const cs = getComputedStyle(ul);
    const hs = [...ul.children].map(li => Math.round(li.getBoundingClientRect().height)).sort((a, b) => a - b);
    const skip = [...document.querySelectorAll('label')].find(l => /לא להוסיף את מי שכבר ברשימה/.test(l.textContent));
    const head = ul.previousElementSibling.textContent;
    return { overflowY: cs.overflowY, ownScroll: ul.scrollHeight - ul.clientHeight, rows: ul.children.length,
      median: hs[Math.floor(hs.length / 2)], max: hs.at(-1), skip: skip?.textContent, skipOn: skip?.querySelector('input').checked,
      amber: document.querySelectorAll('[class*="rowWarn"]').length, head };
  });
  ok(r.overflowY === 'visible' && r.ownScroll <= 1, 'the list scrolls with the page, not inside a box', `overflow-y ${r.overflowY}, inner scroll ${r.ownScroll}px`);
  ok(r.median <= (kind === 'phone' ? 190 : 170), 'a review card is compact', `median ${r.median}px, max ${r.max}px, ${r.rows} rows`);
  ok(r.skipOn && /\(40\)/.test(r.skip), '"לא להוסיף את מי שכבר ברשימה (40)" is there and on', r.skip);
  ok(r.amber === 40, 'only the duplicates are amber — missing companion names are not', `${r.amber} amber rows`);
  // Halfway down the list, the confirm bar is still on screen.
  await p.evaluate(() => { const ul = document.querySelector('ul[class*="rows"]'); ul.children[Math.floor(ul.children.length / 2)].scrollIntoView({ block: 'center', behavior: 'instant' }); });
  await sleep(200);
  const bar = await p.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => /^\+ הוסיפו/.test(x.textContent.trim()));
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, text: b.textContent.trim(), hit: hit === b || b.contains(hit) };
  });
  ok(bar.bottom <= bar.vh && bar.top >= 0 && bar.hit, 'mid-list, the confirm button is on screen and tappable', `${bar.top}..${bar.bottom} of ${bar.vh}`);
  ok(/הוסיפו 56 אורחים/.test(bar.text), 'it counts only the new rows', bar.text);
  await p.locator('button', { hasText: /^\+ הוסיפו \d+/ }).click();
  await sleep(500);
  const n = (await stored(p)).guests.length;
  ok(n === 220 + 56, 'only the 56 new guests were added', `220 → ${n}`);
}

// How tall a control is to a finger: walk up and down from its centre with
// elementFromPoint until something else answers.
const HIT = `(el) => {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const mine = (yy) => { const h = document.elementFromPoint(x, yy); return h === el || el.contains(h); };
  let up = 0, down = 0;
  while (up < 60 && mine(y - up - 1)) up++;
  while (down < 60 && mine(y + down + 1)) down++;
  return up + down + 1;
}`;

// ── 4. The bulk bar (G-05 / G-13) ───────────────────────────────────────────
async function bulkBar(p, kind) {
  console.log(`[${kind}] the bulk bar on filtered guests`);
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await pick(p, 'סינון לפי סטטוס הגעה', 'pending');
  await sleep(300);
  const r = await p.evaluate((HIT) => {
    const hit = eval(HIT);
    const bar = document.querySelector('[class*="bulkBar"]');
    if (!bar) return null;
    bar.scrollIntoView({ block: 'center', behavior: 'instant' });
    const ctrls = [...bar.querySelectorAll('button, select')];
    return ctrls.map(c => ({ t: (c.getAttribute('aria-label') || c.textContent).trim().slice(0, 40), h: hit(c) }));
  }, HIT);
  ok(!!r, 'the bulk bar is there');
  if (!r) return;
  const labels = r.map(c => c.t).join(' | ');
  ok(/לצד/.test(labels) && /לקבוצה/.test(labels) && /מחקו/.test(labels), 'it moves side, moves group and deletes — not only RSVP', labels);
  if (kind === 'phone') {
    const small = r.filter(c => c.h < 44);
    ok(small.length === 0, 'every control in it is 44px to a finger', small.map(c => `${c.t}:${c.h}`).join(', ') || r.map(c => c.h).join(','));
  }
}

// ── 5. The list itself (G-02 / G-12 / M-11 / AV-23) ─────────────────────────
async function theList(p, kind) {
  console.log(`[${kind}] the list`);
  // Real heights: each row scrolled into view (content-visibility skips the
  // ones off screen, and their placeholder height means nothing).
  const r = await p.evaluate(async () => {
    const list = document.querySelector('[data-tour="guests.list"]');
    const rows = [...list.children].slice(20, 40);
    const hs = [];
    for (const row of rows) {
      row.scrollIntoView({ block: 'center', behavior: 'instant' });
      await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
      hs.push(Math.round(row.getBoundingClientRect().height));
    }
    const bar = document.querySelector('[data-tour="guests.filter"]');
    const b = bar.getBoundingClientRect();
    const search = bar.querySelector('input[type="search"], input[aria-label^="חיפוש"]');
    const sr = search.getBoundingClientRect();
    const hit = document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2);
    const first = rows[0];
    const dot = first.querySelector('[class*="dot"]').getBoundingClientRect();
    const name = first.querySelector('button[aria-label^="עריכה: "]').getAttribute('aria-label').slice(7);
    const nameEl = [...first.querySelectorAll('span')].find(x => x.textContent === name)
      || [...first.querySelectorAll('span')].find(x => x.textContent.startsWith(name));
    const nr = nameEl.getBoundingClientRect();
    // The buttons a finger sees in a row on screen.
    first.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
    const btns = [...first.querySelectorAll('button')].filter(x => x.offsetParent);
    return {
      btnsInRow: btns.length,
      btnHits: btns.every(x => { const q = x.getBoundingClientRect(); const h = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return x.contains(h); }),
      tableInRow: [...first.querySelectorAll('span')].some(x => x.offsetParent && /^(שולחן \d+|טרם שובץ)/.test(x.textContent.trim())),
      avg: Math.round(hs.reduce((a, c) => a + c, 0) / hs.length), max: Math.max(...hs),
      barTop: Math.round(b.top), barH: Math.round(b.height), searchReachable: hit === search,
      dotOnNameLine: dot.top >= nr.top - 4 && dot.bottom <= nr.bottom + 4,
      sorts: [...document.querySelectorAll('select[aria-label="סדר הרשימה"] option')].length,
      selectsW: [...bar.querySelectorAll('select')].map(x => Math.round(x.getBoundingClientRect().width)),
    };
  });
  if (kind === 'desk') {
    ok(r.barH <= 140, 'the filter bar is compact at a desk', `${r.barH}px`);
    ok(r.selectsW.every(w => w <= 240), 'no select takes a whole line', r.selectsW.join(','));
  } else {
    ok(r.barTop >= 60 && r.barTop <= 64 && r.searchReachable, 'deep in the list, the search is still at the top and answers a tap', `bar top ${r.barTop}, height ${r.barH}`);
    ok(r.barH <= 70, 'the sticky bar is one line', `${r.barH}px`);
    // One or two lines per guest (192, G-02): the name, and the details in
    // one wrapping line — it was 104–127px, about four guests to a screen.
    ok(r.avg <= 78, 'a guest row is the name and one or two lines', `average ${r.avg}px, max ${r.max}px`);
    ok(r.btnsInRow <= 2 && r.btnHits, 'a phone row holds two buttons, and each answers a tap', `${r.btnsInRow} buttons`);
    ok(r.tableInRow, 'the row still says its table (or that it has none)');
  }
  ok(r.dotOnNameLine, 'the side dot is on the name\'s line');
  ok(r.sorts >= 3, 'the list can be sorted', `${r.sorts} orders`);
  // Sort by name and read the order back from the rows.
  if (!(await p.locator('select[aria-label="סדר הרשימה"]').count())) { ok(false, 'there is a sort control at all'); return; }
  await pick(p, 'סדר הרשימה', 'name');
  await sleep(300);
  const names = await p.evaluate(() => [...document.querySelectorAll('[data-tour="guests.list"] button[aria-label^="עריכה: "]')].slice(0, 30).map(b => b.getAttribute('aria-label').slice(7)));
  const sortedNames = names.slice().sort((a, b) => a.localeCompare(b, 'he'));
  ok(JSON.stringify(names) === JSON.stringify(sortedNames), 'sorted by name, the rows are in name order', names.slice(0, 3).join(' / '));
  await pick(p, 'סדר הרשימה', 'added');
  // A guest added by hand: named under the form, one tap from their row.
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await p.locator('[data-tour="guests.form"] input[placeholder="שם ושם משפחה"]').fill('נוי חדשה');
  await p.locator('[data-tour="guests.form"] input[placeholder="שם ושם משפחה"]').press('Enter');
  await sleep(400);
  // Shown as stored, on screen, with no tap: where the host is typing.
  const echo = await p.evaluate(() => {
    const st = [...document.querySelectorAll('[data-tour="guests.form"] [role="status"]')].find(x => /נוסף\/ה לרשימה/.test(x.textContent));
    if (!st) return null;
    const r = st.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, text: st.textContent };
  });
  ok(echo && echo.top >= 0 && echo.bottom <= echo.vh && /נוי חדשה/.test(echo.text) && / · /.test(echo.text),
    'the guest just added is on screen as stored, without a tap', echo ? `${echo.top}..${echo.bottom}: ${echo.text.slice(0, 80)}` : 'none');
  await p.locator('[data-tour="guests.form"] button', { hasText: 'הראו ברשימה' }).click();
  await sleep(1500);
  const shown = await p.evaluate(() => {
    const b = document.querySelector('button[aria-label="עריכה: נוי חדשה"]');
    const r = b.getBoundingClientRect();
    return { top: Math.round(r.top), vh: innerHeight, focused: document.activeElement === b };
  });
  ok(shown.top > 0 && shown.top < shown.vh && shown.focused, 'the new guest is one tap away: on screen, focused', `top ${shown.top} of ${shown.vh}`);
}

// Long names, at 320px (M-11 / AV-23).
async function longNames(browser, base) {
  console.log('[small] long names and long details at 320px');
  const ev = JSON.parse(STATE);
  const g = ev.events[0].guests;
  g[0] = { ...g[0], name: 'אלכסנדרה-מרגריטה בן-שושן רוזנבלום-כהן (סבתא מצד אמא)', count: 2, companions: ['אבי'], notes: 'צמחונית, ליד היציאה' };
  g[1] = { ...g[1], name: 'אלכסנדרה-מרגריטה בן-שושן רוזנבלום-כהן (הנכדה)', count: 2, companions: ['רון'], notes: 'כיסא גלגלים' };
  const p = await open(browser, 'small', base, JSON.stringify(ev));
  await p.evaluate(() => document.querySelector('[data-tour="guests.list"]').scrollIntoView({ block: 'start', behavior: 'instant' }));
  await sleep(300);
  const r = await p.evaluate(() => {
    const rows = [...document.querySelector('[data-tour="guests.list"]').children].slice(0, 2);
    return rows.map(row => {
      const name = row.querySelector('button[aria-label^="עריכה: "]').getAttribute('aria-label').slice(7);
      const nameEl = [...row.querySelectorAll('span')].find(x => x.textContent === name)
        || [...row.querySelectorAll('span')].find(x => x.textContent.startsWith(name));
      const badge = [...row.querySelectorAll('span')].find(x => /^\+\d+$/.test(x.textContent.trim()));
      const br = badge?.getBoundingClientRect();
      const rr = row.getBoundingClientRect();
      const cut = [...row.querySelectorAll('span')].filter(x => getComputedStyle(x).textOverflow === 'ellipsis' && x.scrollWidth > x.clientWidth + 1).map(x => x.textContent.slice(0, 30));
      return { fits: nameEl.scrollHeight <= nameEl.clientHeight + 1, lines: Math.round(nameEl.clientHeight / parseFloat(getComputedStyle(nameEl).lineHeight)),
        badge: !!br && br.width > 0 && br.left >= rr.left && br.right <= rr.right, cut, text: row.textContent };
    });
  });
  ok(r.every(x => x.fits && x.lines >= 2), 'a long name wraps to two lines and is not cut', r.map(x => x.lines).join(','));
  ok(r.every(x => x.badge), 'the "+1" stays visible beside a long name');
  ok(r.every(x => x.cut.length === 0), 'nothing in the row is behind an ellipsis', r.flatMap(x => x.cut).join(' | '));
  ok(r[0].text.includes('ליד היציאה') && r[1].text.includes('כיסא גלגלים'), 'the notes are readable', r.map(x => x.text.replace(/\s+/g, ' ').slice(0, 140)).join(' || '));
  ok(await p.evaluate(() => { scrollTo({ left: -1e5, behavior: 'instant' }); return scrollX === 0; }), 'no sideways scroll at 320px');
  await p.context().close();
}

// A folded duplicates card draws nothing (P-05): with 1,000 guests it held
// all 692 pairs, 9,255 elements, redrawn on every keystroke.
async function dupsFolded(browser, base) {
  console.log('[phone] a folded duplicates card');
  const ev = JSON.parse(STATE);
  const g = ev.events[0].guests;
  for (let i = 0; i < 120; i++) g.push({ ...g[i], id: 'dup' + i });   // 120 pairs by name
  const p = await open(browser, 'phone', base, JSON.stringify(ev));
  const r = await p.evaluate(() => {
    const d = document.querySelector('[data-tour="guests.dups"]');
    return { text: d.querySelector('summary').textContent, folded: d.querySelectorAll('*').length };
  });
  ok(/\(120\)/.test(r.text) && r.folded <= 10, 'folded, it holds only its summary', `${r.folded} elements for ${r.text.trim()}`);
  await p.locator('[data-tour="guests.dups"] summary').click();
  const opened = await p.evaluate(() => document.querySelectorAll('[data-tour="guests.dups"] li').length);
  ok(opened === 30, 'opened, it shows the first 30 pairs', `${opened}`);
  await p.context().close();
}

// ── 6. The delete confirm on a phone (G-17 / M-14) ─────────────────────────
async function deleteConfirm(p, kind) {
  console.log(`[${kind}] the delete confirm`);
  const id = 'g120';   // seated: even index
  await p.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), editSel(id));
  await sleep(300);
  const del = p.locator(editSel(id).replace('עריכה: ', 'מחקו: '));
  // A phone row has no delete button since 192 (G-02): it is in the edit form.
  if (await del.isVisible()) await del.tap();
  else {
    await p.locator(editSel(id)).tap();
    await sleep(500);
    await p.locator('[role="group"][aria-label^="עריכת אורח"] button', { hasText: 'מחקו את האורח' }).tap();
  }
  const dlg = p.locator('[role="alertdialog"]');
  await dlg.waitFor();
  const text = await dlg.textContent();
  ok(!/שולחן שולחן/.test(text) && /שובץ לשולחן \d+ —/.test(text), 'the table is named once', text.match(/שובץ[^—]*/)?.[0]);
  ok(!/הטבלה השיתופית/.test(text), 'no shared-table sentence for an event that has no shared table');
  const y0 = await p.evaluate(() => Math.round(scrollY));
  const box = await dlg.boundingBox();
  // A swipe and a wheel on the backdrop, above the card.
  await p.mouse.move(box.x + box.width / 2, Math.max(5, box.y - 40));
  await p.mouse.wheel(0, 1500);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: Math.max(20, box.y - 20) }] });
  for (let k = 1; k <= 8; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: Math.max(20, box.y - 20) - k * 40 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(600);
  const y1 = await p.evaluate(() => Math.round(scrollY));
  ok(Math.abs(y1 - y0) <= 2, 'the page behind the confirm does not scroll', `scrollY ${y0} → ${y1}`);
  await p.locator('[role="alertdialog"] button', { hasText: 'ביטול' }).click();
}

// A foreign number keeps its "+" in front in an RTL row (192): measured by
// the painted position of the characters, not the DOM order.
async function foreignPhone(browser, base, kind) {
  console.log(`[${kind}] a foreign number in the row`);
  const ev = JSON.parse(STATE);
  ev.events[0].guests[0] = { ...ev.events[0].guests[0], phone: '+447911123' };
  const p = await open(browser, kind, base, JSON.stringify(ev));
  const r = await p.evaluate(() => {
    const row = document.querySelector('[data-gid="g0"]');
    const w = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const i = n.data.indexOf('+447911123');
      if (i < 0) continue;
      const at = (k) => { const g = document.createRange(); g.setStart(n, i + k); g.setEnd(n, i + k + 1); return g.getBoundingClientRect().left; };
      return { plus: Math.round(at(0)), four: Math.round(at(1)) };
    }
    return null;
  });
  ok(r && r.plus < r.four, '"+447911123" paints with the + on the left of its digits', r ? `+ at ${r.plus}, 4 at ${r.four}` : 'not found');
  await p.context().close();
}

// ── 6b. Deleting from a phone: in the guest's edit form (192, G-02) ───────
async function deleteFromEditor(p, kind) {
  console.log(`[${kind}] deleting from the edit form`);
  const id = 'g121';
  await p.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), editSel(id));
  await sleep(300);
  const n0 = (await stored(p)).guests.length;
  await p.locator(editSel(id)).tap();
  await sleep(500);
  const inForm = p.locator('[role="group"][aria-label^="עריכת אורח"] button', { hasText: 'מחקו את האורח' });
  if (!(await inForm.count())) { ok(false, 'the edit form has "מחקו את האורח"'); await p.keyboard.press('Escape'); return; }
  await inForm.tap();
  await p.locator('[role="alertdialog"] button', { hasText: /^מחקו$/ }).tap();
  await sleep(600);
  const ev = await stored(p);
  ok(ev.guests.length === n0 - 1 && !ev.guests.some(g => g.id === id), 'the guest is deleted from the edit form', `${n0} → ${ev.guests.length}`);
  ok(!(await p.locator('[role="alert"]', { hasText: 'נמחק מהרשימה בזמן העריכה' }).count()), 'no "deleted while editing" alert for your own delete');
}

// ── 6c. A thousand guests (192, P-05) ─────────────────────────────────────
async function bigList(browser, base) {
  console.log('[phone] a thousand guests');
  const ev = JSON.parse(STATE);
  const g = ev.events[0].guests;
  const L2 = ['אלמוג', 'ברקן', 'גבאי', 'דגן', 'הלפרין'];
  for (let i = 220; i < 1000; i++) g.push({ ...g[i % 220], id: 'b' + i, name: `${FIRST[i % 12]} ${LAST[Math.floor(i / 12) % 19]}-${L2[Math.floor(i / 228) % 5]}${'א'.repeat(1 + (i % 3))}`, phone: '' });
  g[999] = { ...g[999], name: 'זהבה אחרונה' };
  const p = await open(browser, 'phone', base, JSON.stringify(ev));
  const r = await p.evaluate(() => ({ rows: document.querySelectorAll('[data-tour="guests.list"] [data-gid]').length, els: document.querySelectorAll('*').length }));
  ok(r.rows <= 200, 'with 1,000 guests, at most 200 rows are drawn', `${r.rows} rows, ${r.els} elements`);
  ok(await p.locator('button', { hasText: /^הציגו עוד 200/ }).count() === 1, 'and "הציגו עוד" is there for the rest');
  await p.locator('input[type="search"]').fill('זהבה');
  await sleep(800);
  ok(await p.locator('button[aria-label="עריכה: זהבה אחרונה"]').count() === 1, 'the search finds guest #1,000');
  await p.locator('input[type="search"]').fill('');
  await sleep(500);
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await p.locator('[data-tour="guests.form"] input[placeholder="שם ושם משפחה"]').fill('נוי אלפית');
  await p.locator('[data-tour="guests.form"] input[placeholder="שם ושם משפחה"]').press('Enter');
  await sleep(400);
  await p.locator('[data-tour="guests.form"] button', { hasText: 'הראו ברשימה' }).tap();
  await sleep(1500);
  const shown = await p.evaluate(() => {
    const b = document.querySelector('button[aria-label="עריכה: נוי אלפית"]');
    if (!b) return null;
    const q = b.getBoundingClientRect();
    return { top: Math.round(q.top), vh: innerHeight, focused: document.activeElement === b };
  });
  ok(shown && shown.top > 0 && shown.top < shown.vh && shown.focused, 'row #1,001 is reached by "הראו ברשימה"', shown ? `top ${shown.top}` : 'not drawn');
  ok(p._errs.length === 0, '[phone] no page errors (1,000 guests)', p._errs.join(' | '));
  await p.context().close();
}

// ── 7. The ways in, and the contacts picker (G-20 / AV-25 / G-10 / G-19) ───
async function waysAndContacts(browser, base, kind) {
  console.log(`[${kind}] the four ways in, and the contacts picker`);
  const p = await open(browser, kind, base);
  const tops = await p.evaluate(() => [...document.querySelectorAll('[data-tour="guests.ways"] button[class*="way"]')]
    .map(b => Math.round(b.getBoundingClientRect().top)));
  const rows = [...new Set(tops)].length;
  const perRow = tops.filter(t => t === tops[0]).length;
  ok(tops.length === 4 && (rows === 1 || (rows === 2 && perRow === 2)), 'four ways: four across or two by two, none alone', `tops ${tops.join(',')}`);
  // Contacts: a .vcf through the real file input.
  const vcf = Array.from({ length: 6 }, (_, i) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${FIRST[i]} ${FRESH[0]}\r\nTEL;type=CELL:+972 52-000-00${i}${i}\r\nEND:VCARD`).join('\r\n');
  await p.locator('button', { hasText: 'לבחור מאנשי הקשר בטלפון' }).click();
  await p.locator('input[type="file"][accept*="vcf"]').setInputFiles({ name: 'c.vcf', mimeType: 'text/vcard', buffer: Buffer.from(vcf) });
  await p.waitForSelector('text=6 אנשי קשר');
  await p.locator('ul input[type="checkbox"]').first().check();
  await p.locator('button', { hasText: 'לבחור בהחלקה' }).click();
  await sleep(500);
  const d = await p.evaluate(() => {
    const bs = [...document.querySelectorAll('button')].filter(b => /^\s*(מוזמן|לדלג)$/.test(b.textContent));
    const x = (t) => { const b = bs.find(z => z.textContent.trim() === t); const r = b.getBoundingClientRect(); return r.left + r.width / 2; };
    return { invite: Math.round(x('מוזמן')), skip: Math.round(x('לדלג')), picked: /נבחר כבר/.test(document.body.textContent) };
  });
  ok(d.invite > d.skip, '"מוזמן" is on the right, where the invite swipe goes', `מוזמן at x=${d.invite}, לדלג at x=${d.skip}`);
  ok(d.picked, 'a card picked in the list says "נבחר כבר"');
  // Leave and come back: the saved selection is mentioned.
  await p.goto(base + '/events/e1/tables', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  await p.goto(base + '/events/e1/guests', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-tour="guests.ways"]');
  const back = await p.evaluate(() => /ועוד לא הוספת/.test(document.querySelector('[data-tour="guests.ways"]').textContent));
  ok(back, 'coming back, the saved selection is mentioned');
  await p.context().close();
}

const { base, stop } = await startPreview(PORT, ROOT, ['--outDir', OUT_DIR]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  for (const kind of ['phone', 'desk']) {
    const p = await open(browser, kind, base);
    await editKeepsPlace(p, kind);
    await addFormKeyboard(p, kind);
    await bulkBar(p, kind);
    await pick(p, 'סינון לפי סטטוס הגעה', 'all');
    if (await p.locator('button[aria-controls="guest-filter-more"][aria-expanded="true"]').count()) await p.locator('button[aria-controls="guest-filter-more"]').click();
    await theList(p, kind);
    if (kind === 'phone') { await deleteConfirm(p, kind); await deleteFromEditor(p, kind); }
    ok(p._errs.length === 0, `[${kind}] no page errors`, p._errs.join(' | '));
    await p.context().close();
    const p2 = await open(browser, kind, base);
    await importReview(p2, kind);
    ok(p2._errs.length === 0, `[${kind}] no page errors (import)`, p2._errs.join(' | '));
    await p2.context().close();
  }
  await longNames(browser, base);
  for (const kind of ['phone', 'desk']) await waysAndContacts(browser, base, kind);
  for (const kind of ['phone', 'desk']) await foreignPhone(browser, base, kind);
  await dupsFolded(browser, base);
  await bigList(browser, base);
} finally {
  await browser.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
