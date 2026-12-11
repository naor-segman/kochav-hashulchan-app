// The guests screen on a phone and on a computer (WORKPLAN 192 — the owner on
// his own iPhone: "כל הממשק בטלפון לא כזה נוח"). Each check measures the real
// thing in a real browser — the row's place on screen, the element under a
// finger, what was written to localStorage — on iPhone 13 and at 1440x900.
//
//   npx vite build --outDir /tmp/x && node qa/guestsPhone.mjs /tmp/x
//   (no argument: ./dist)
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';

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
const LAST = ['כהן', 'לוי', 'מזרחי', 'פרץ', 'ביטון', 'אזולאי', 'פרידמן', 'אברהם'];
const guests = [];
const tables = Array.from({ length: 22 }, (_, i) => ({ id: 't' + i, name: 'שולחן ' + (i + 1), capacity: 12 }));
const seating = {};
for (let i = 0; i < 220; i++) {
  const count = [1, 2, 4, 1, 3, 2][i % 6];
  const g = {
    id: 'g' + i, name: `${FIRST[i % 12]} ${LAST[(i * 7) % 8]} ${i}`, side: i % 2 ? 'groom' : 'bride',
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
};

async function open(browser, kind, base, state = STATE) {
  const ctx = await browser.newContext({ ...KINDS[kind](), acceptDownloads: true });
  const p = await ctx.newPage();
  p._errs = [];
  p.on('pageerror', e => p._errs.push(e.message));
  await p.goto(base + '/app', { waitUntil: 'domcontentloaded' });
  await p.evaluate(({ s, SCREENS }) => {
    localStorage.setItem('kochav_hashulchan_v1', s);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem('kochav_tour_v1', JSON.stringify(Object.fromEntries(SCREENS.map(x => [x, 1]))));
  }, { s: state, SCREENS });
  await p.goto(base + '/events/e1/guests', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-tour="guests.list"] button[aria-label^="עריכה: "]');
  await sleep(400);
  return p;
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

const { base, stop } = await startPreview(PORT, ROOT, ['--outDir', OUT_DIR]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  for (const kind of ['phone', 'desk']) {
    const p = await open(browser, kind, base);
    await editKeepsPlace(p, kind);
    await addFormKeyboard(p, kind);
    ok(p._errs.length === 0, `[${kind}] no page errors`, p._errs.join(' | '));
    await p.context().close();
  }
} finally {
  await browser.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
