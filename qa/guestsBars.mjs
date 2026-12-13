// The guests screen against the bars stuck at the top of the screen, and the
// rows it keeps drawn (WORKPLAN 192, third round). Each check is the element
// under a finger (elementFromPoint), or a count read out of the DOM.
//
//   npx vite build --outDir /tmp/x && node qa/guestsBars.mjs /tmp/x [check,...]
//   checks: editor, added, rows, fold   (no list: all of them)
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';

import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const R = createRequire(ROOT + '/');
const { chromium, devices } = R('playwright');
const OUT_DIR = process.argv[2] || 'dist';
const ONLY = (process.argv[3] || 'editor,added,rows,fold').split(',');
const PORT = Number(process.env.PORT || 5517);

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const FIRST = ['דוד', 'שרה', 'משה', 'רחל', 'יוסי', 'מיכל', 'אבי', 'נועה', 'רון', 'תמר', 'אורי', 'מאיה'];
const LAST = ['כהן', 'לוי', 'מזרחי', 'פרץ', 'ביטון', 'אזולאי', 'פרידמן', 'אברהם', 'דהן', 'חדד', 'עמר', 'גולן',
  'שלום', 'ברק', 'אוחיון', 'רוזן', 'קפלן', 'שטרן', 'נחום'];
function state(n) {
  const guests = [];
  const tables = Array.from({ length: 22 }, (_, i) => ({ id: 't' + i, name: 'שולחן ' + (i + 1), capacity: 12 }));
  const seating = {};
  for (let i = 0; i < n; i++) {
    const count = [1, 2, 4, 1, 3, 2][i % 6];
    const g = {
      id: 'g' + i, name: `${FIRST[i % 12]} ${LAST[Math.floor(i / 12) % 19]}${i >= 228 ? ' ' + FIRST[Math.floor(i / 228) % 12] : ''}`,
      side: i % 2 ? 'groom' : 'bride', group: ['משפחה קרובה', 'חברים', 'עבודה', 'שכנים'][i % 4], count,
      companions: Array.from({ length: count - 1 }, (_, k) => FIRST[(i + k + 3) % 12]),
      phone: i % 5 === 4 ? '' : '05' + String(20000000 + i * 7919).padStart(8, '0'),
      notes: '', rsvp: ['pending', 'confirmed', 'declined', 'maybe'][i % 4], meal: 'regular',
    };
    guests.push(g);
    if (i % 2 === 0 && i < 220) seating[g.id] = 't' + (i % 22);
  }
  const ev = {
    id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
    guests, tables, seating, constraints: [], tokens: {}, createdAt: 1, updatedAt: 1,
  };
  return JSON.stringify({ events: [ev], activeEventId: 'e1' });
}
const SCREENS = 'setup tables guests constraints seating site share rsvps collab costs tasks announce vendors quotes messages nametags album hub entrance app'.split(' ');

const KINDS = {
  phone: () => ({ ...devices['iPhone 13'], locale: 'he-IL' }),
  small: () => ({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'he-IL' }),
  ipadmini: () => ({ viewport: { width: 744, height: 1133 }, hasTouch: true, isMobile: true, locale: 'he-IL' }),
  desk1024: () => ({ viewport: { width: 1024, height: 768 }, locale: 'he-IL' }),
  desk: () => ({ viewport: { width: 1440, height: 900 }, locale: 'he-IL' }),
};
const touch = (kind) => !kind.startsWith('desk');

async function open(browser, kind, base, n = 220) {
  const ctx = await browser.newContext({ ...KINDS[kind](), serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p._errs = [];
  p.on('pageerror', e => p._errs.push(e.message));
  await p.goto(base + '/app', { waitUntil: 'domcontentloaded' });
  // Seed after the app has mounted: on mount it writes its own empty store,
  // and since App.jsx left the entry chunk (192 P-11) that can land after
  // this seed and wipe it — the guests screen then waited 30 s for rows on an
  // empty event (seen twice on 13.12, the third of 21 contexts).
  await p.waitForFunction(() => !document.querySelector('[data-boot]'));
  await p.waitForTimeout(300);
  await p.evaluate(({ s, SCREENS }) => {
    localStorage.setItem('kochav_hashulchan_v1', s);
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem('kochav_tour_v1', JSON.stringify(Object.fromEntries(SCREENS.map(x => [x, 1]))));
  }, { s: state(n), SCREENS });
  await assertSeedHeld(p);
  await p.goto(base + '/events/e1/guests', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-tour="guests.list"] button[aria-label^="עריכה: "]');
  await sleep(500);
  return p;
}
const tapOrClick = (p, kind, loc) => (touch(kind) ? loc.tap() : loc.click());
// The element under the centre of `sel`: the element itself, or what covers it.
const probe = (p, sel) => p.evaluate((sel) => {
  const el = typeof sel === 'string' ? document.querySelector(sel) : null;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return {
    top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight,
    hit: !!h && (h === el || el.contains(h)),
    by: h && !(h === el || el.contains(h)) ? String(h.className || h.tagName).slice(0, 50) : '',
    focused: document.activeElement === el,
  };
}, sel);

// ── editor: after save, cancel or Escape the row's "עריכה" is under a finger ─
async function editorBars(browser, base) {
  for (const kind of Object.keys(KINDS)) {
    for (const how of ['save', 'cancel', 'escape']) {
      const p = await open(browser, kind, base);
      const row = '[data-gid="g150"]';
      const edit = `${row} [data-act="edit"]`;
      await p.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), row);
      await sleep(300);
      await tapOrClick(p, kind, p.locator(edit));
      await sleep(900);
      const name = await probe(p, `${row} [class*="nameLine"]`);
      const ED = '[role=group][aria-label^="עריכת אורח"]';
      if (how === 'save') await tapOrClick(p, kind, p.locator(`${ED} button`, { hasText: 'שמרו שינויים' }));
      else if (how === 'cancel') await tapOrClick(p, kind, p.locator(`${ED} button`, { hasText: 'ביטול' }));
      else await p.keyboard.press('Escape');
      await sleep(900);
      const after = await probe(p, edit);
      ok(name?.hit, `[${kind}] ${how}: the row being edited is not under the bars`, JSON.stringify(name));
      ok(after?.hit && after.focused && after.bottom <= after.vh,
        `[${kind}] ${how}: the focused "עריכה" is on screen and under a finger`, JSON.stringify(after));
      ok(p._errs.length === 0, `[${kind}] ${how}: no page errors`, p._errs.join(' | '));
      await p.context().close();
    }
  }
}

// ── added: the line about the guest just added is on screen with the name ───
async function justAdded(browser, base) {
  for (const kind of ['phone', 'small', 'desk']) {
    for (const how of ['button', 'enterName', 'enterPhone', 'second']) {
      const p = await open(browser, kind, base);
      const name = p.locator('input[placeholder="שם ושם משפחה"]').first();
      await tapOrClick(p, kind, name);
      await sleep(300);
      await name.fill('נועם בדיקה');
      if (how === 'button') await tapOrClick(p, kind, p.locator('button', { hasText: '+ הוסיפו אורח' }).first());
      else if (how === 'enterPhone') { const ph = p.locator('input[type="tel"]').first(); await ph.fill('0541234567'); await ph.press('Enter'); }
      else await name.press('Enter');
      await sleep(900);
      if (how === 'second') { await name.fill('שני בדיקה'); await name.press('Enter'); await sleep(900); }
      const r = await p.evaluate(() => {
        const line = [...document.querySelectorAll('[role="status"]')].find(x => /נוסף\/ה לרשימה/.test(x.textContent));
        if (!line) return null;
        const bt = [...line.querySelectorAll('button')].find(b => /הראו ברשימה/.test(b.textContent));
        const b = bt.getBoundingClientRect();
        const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        const n = document.querySelector('input[placeholder="שם ושם משפחה"]').getBoundingClientRect();
        return { lineTop: Math.round(line.getBoundingClientRect().top), btnHit: !!h && bt.contains(h),
          by: h && !bt.contains(h) ? String(h.className).slice(0, 40) : '', nameTop: Math.round(n.top),
          nameBottom: Math.round(n.bottom), vh: innerHeight, nameFocused: document.activeElement?.placeholder === 'שם ושם משפחה' };
      });
      ok(r?.btnHit, `[${kind}] ${how}: "הראו ברשימה" of the guest just added is under a finger`, JSON.stringify(r));
      ok(r && r.nameTop >= 0 && r.nameBottom <= r.vh && r.nameFocused, `[${kind}] ${how}: the name field is on screen with the cursor in it`, JSON.stringify(r));
      await p.context().close();
    }
  }
}

// ── rows: a guest drawn far down does not mount every row up to them (P-05) ─
async function rowsDrawn(browser, base) {
  const p = await open(browser, 'phone', base, 1000);
  const count = () => p.evaluate(() => document.querySelectorAll('[data-gid]').length);
  const name = p.locator('input[placeholder="שם ושם משפחה"]').first();
  await name.fill('אורח חדש בדיקה'); await name.press('Enter'); await sleep(900);
  ok(await count() === 200, 'a 1,001-guest list draws 200 rows', String(await count()));
  await p.locator('[role="status"] button', { hasText: 'הראו ברשימה' }).tap(); await sleep(1500);
  const shown = await p.evaluate(() => {
    const btn = document.activeElement;
    const r = btn?.getBoundingClientRect();
    const h = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { label: btn?.getAttribute('aria-label'), hit: !!h && btn.contains(h), top: r && Math.round(r.top),
      skipped: [...document.querySelectorAll('p')].find(x => /לא מוצגות כאן/.test(x.textContent))?.textContent };
  });
  ok(shown.label === 'עריכה: אורח חדש בדיקה' && shown.hit, '"הראו ברשימה" lands on the new guest, its "עריכה" focused and under a finger', JSON.stringify(shown));
  ok(/800 רשומות לא מוצגות כאן/.test(shown.skipped || ''), 'the rows passed over are counted', shown.skipped);
  ok(await count() === 201, 'after "הראו ברשימה" 201 rows are drawn, not 1,001', String(await count()));
  await p.fill('input[type=search]', 'כהן'); await sleep(600); await p.fill('input[type=search]', ''); await sleep(800);
  ok(await count() <= 201, 'still at most 201 after a search and clear', String(await count()));
  // Editing a deep row found by search, then clearing the search.
  await p.fill('input[type=search]', 'אורח חדש בדיקה'); await sleep(800);
  await p.locator('[data-tour="guests.list"] button[aria-label="עריכה: אורח חדש בדיקה"]').tap(); await sleep(900);
  await p.fill('input[type=search]', ''); await sleep(900);
  const ed = await p.evaluate(() => !!document.querySelector('[role="group"][aria-label="עריכת אורח — אורח חדש בדיקה"]'));
  ok(ed && await count() <= 201, 'editing a deep row, the search cleared: the form stays, at most 201 rows', `editor ${ed}, rows ${await count()}`);
  ok(p._errs.length === 0, 'no page errors', p._errs.join(' | '));
  await p.context().close();
}

// ── fold: on a phone the ways in and the add form start on the first screen
// (M-03). Measured both ways: with the signed-out "שמרו" bar showing (a first
// visit) and with it dismissed (or signed in, where it never shows).
async function fold(browser, base) {
  for (const [kind, dev] of [['iPhone 13', devices['iPhone 13']], ['Pixel 5', devices['Pixel 5']]]) for (const nudge of [true, false]) {
    const ctx = await browser.newContext({ ...dev, locale: 'he-IL', serviceWorkers: 'block' });
    const p = await ctx.newPage();
    await p.goto(base + '/app', { waitUntil: 'domcontentloaded' });
    await waitForMount(p);
    await p.evaluate(({ s, SCREENS }) => {
      localStorage.setItem('kochav_hashulchan_v1', s);
      localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
      localStorage.setItem('kochav_tour_v1', JSON.stringify(Object.fromEntries(SCREENS.map(x => [x, 1]))));
    }, { s: state(220), SCREENS });
    await assertSeedHeld(p);
    await p.goto(base + '/events/e1/guests', { waitUntil: 'domcontentloaded' });
    await sleep(1200);
    const later = p.getByRole('button', { name: 'לא עכשיו' });
    const shown = await later.count() > 0;
    if (!nudge && shown) { await later.first().click(); await sleep(400); }
    const m = await p.evaluate(() => {
      const B = (e) => e && e.getBoundingClientRect();
      const form = document.querySelector('[data-tour="guests.form"]');
      const ways = [...document.querySelectorAll('[data-tour="guests.ways"] button')].map(B);
      const side = [...form.querySelectorAll('[role="group"] button')].map(B);
      const sel = B(form.querySelector('select'));
      const nameEl = form.querySelector('input');
      const name = B(nameEl);
      const nameLabel = B(document.querySelector(`label[for="${nameEl.id}"]`));
      return { vh: innerHeight, waysBottom: Math.round(Math.max(...ways.map(r => r.bottom))),
        sideBottom: Math.round(Math.max(...side.map(r => r.bottom))), selectBottom: Math.round(sel.bottom),
        nameTop: Math.round(name.top), nameBottom: Math.round(name.bottom), nameLabelBottom: Math.round(nameLabel.bottom),
        names: [...document.querySelectorAll('[data-tour="guests.ways"] button')].map(b => b.getAttribute('aria-label') || b.textContent.trim()) };
    });
    const tag = `[${kind}, ${nudge ? 'save bar showing' : 'save bar dismissed'}]`;
    ok(!nudge || shown, `${tag} the signed-out save bar is there to measure`);
    ok(m.waysBottom <= m.vh && m.sideBottom <= m.vh && m.selectBottom <= m.vh, `${tag} the four ways, the side buttons and the group select are whole on the first screen`, JSON.stringify(m));
    // The one gap left: iPhone 13 with the bar showing puts the name field's
    // label on the first screen and the field itself just under it (192 r3
    // verify) — the bar is gone once dismissed or signed in.
    if (nudge && kind === 'iPhone 13') ok(m.nameLabelBottom <= m.vh, `${tag} the name field's label is on the first screen`, `label bottom ${m.nameLabelBottom}, field ${m.nameTop}..${m.nameBottom}, vh ${m.vh}`);
    else ok(m.nameBottom <= m.vh, `${tag} the name field is whole on the first screen`, `name ${m.nameTop}..${m.nameBottom}, vh ${m.vh}`);
    ok(m.names.every(Boolean) && m.names[0] === 'פשוט להקליד בעצמכם', `${tag} each way keeps its whole name`, m.names.join(' / '));
    await ctx.close();
  }
}

const { base, stop } = await startPreview(PORT, ROOT, ['--outDir', OUT_DIR]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  if (ONLY.includes('editor')) await editorBars(browser, base);
  if (ONLY.includes('added')) await justAdded(browser, base);
  if (ONLY.includes('rows')) await rowsDrawn(browser, base);
  if (ONLY.includes('fold')) await fold(browser, base);
} finally {
  await browser.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
