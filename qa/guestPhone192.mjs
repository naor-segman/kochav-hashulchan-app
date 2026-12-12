// The guest pages on a phone, after the 192 audit (owner, on his iPhone: "כל
// הממשק בטלפון לא כזה נוח").
//
// One section per finding that only a real browser can measure — where a
// row lands, what is on the first screen, what a tap actually hits:
//
//   node qa/guestPhone192.mjs                 every section
//   node qa/guestPhone192.mjs collab card     just those
//   (sections: collab contacts card site rsvp down gift)
//
// Builds the app with VITE_SUPABASE_URL pointed at a host this harness answers
// itself, so the real guest code path runs. GUEST_OUT=<dir> reuses a build
// that was made with VITE_SUPABASE_URL=http://127.0.0.1:6399.
//
// Rules (CLAUDE.md): tap targets by elementFromPoint, sideways overflow by
// scrollTo({left:-1e5}) and scrollX, never scrollWidth. Phone = Playwright's
// iPhone 13; desktop = 1440x900.
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.GUEST_PORT || 5350);
const SUPA_PORT = '6399';
const ONLY = process.argv.slice(2);
const want = (s) => !ONLY.length || ONLY.includes(s);

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

/* ── Fixtures ──────────────────────────────────────────────────────────── */
const EV = {
  id: '22222222-2222-4222-8222-222222222222', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01',
  venue: 'אולם הגן', bride_name: 'דנה', groom_name: 'יוסי',
  rsvp_token: 'tok12345', gift_token: 'tok12345', invite_token: 'tok12345', album_token: 'tok12345',
  site: {
    enabled: true, themeKey: 'rose', story: 'סיפור קצר.',
    gallery: ['https://img.stub/1.png', 'https://img.stub/2.png'],
    schedule: [{ id: 's1', time: '19:00', title: 'קבלת פנים' }, { id: 's2', time: '20:00', title: 'חופה' }],
    address: 'רחוב 1, רחובות', wazeUrl: 'https://waze.com/ul?q=x',
    shuttles: [{ id: 'sh1', place: 'תל אביב', time: '18:00', direction: 'הלוך' }],
    faq: [{ id: 'f1', q: 'חניה?', a: 'כן' }],
    sections: { schedule: true, location: true, gift: true, blessings: true, faq: true, shuttles: true, gallery: true },
  },
};
const uuid = (i) => `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, '0')}`;
const collabRows = (n) => Array.from({ length: n }, (_, i) => ({
  id: uuid(i + 1), name: 'אורח ' + (i + 1), phone: '05012345' + String(i).padStart(2, '0'),
  side: i % 2 ? 'groom' : 'bride', guest_group: 'חברים', guests_count: 1 + (i % 3),
  companions: i % 3 ? Array(i % 3).fill('בן זוג') : [], notes: '',
}));

function defaultRpc(name, args) {
  const t = String(args.token_value || '');
  if (t.startsWith('down')) return { status: 500, body: { message: 'upstream' } };
  const ev = t.startsWith('tok') ? EV : t.startsWith('past') ? { ...EV, date: '2026-09-01' } : null;
  switch (name) {
    case 'public_event_by_token': {
      if (!ev) return { body: null };
      const o = { ...ev };
      if (args.token_type !== 'invite') o.site = args.token_type === 'rsvp' ? { enabled: true, sections: ev.site.sections } : null;
      return { body: o };
    }
    case 'gift_wall_by_token': return { body: [] };
    case 'collab_event_by_token': return { body: ev && { id: ev.id, name: ev.name, type: ev.type, bride_name: ev.bride_name, groom_name: ev.groom_name } };
    case 'collab_list_by_token': return { body: ev ? [] : null };
    case 'album_list_by_token': return { body: [] };
    default: return { status: 204, body: null };
  }
}

/* ── Plumbing ──────────────────────────────────────────────────────────── */
const OUT = process.env.GUEST_OUT || mkdtempSync(join(tmpdir(), 'guestphone-'));
if (!process.env.GUEST_OUT) {
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${SUPA_PORT}`, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' },
  });
}
const server = await startPreview(PORT, ROOT, ['--outDir', OUT]);
const BASE = `http://127.0.0.1:${PORT}`;
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

const DEV = {
  phone: () => ({ ...devices['iPhone 13'] }),
  se: () => ({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: devices['iPhone SE'].userAgent }),
  desk: () => ({ viewport: { width: 1440, height: 900 } }),
};

/** rpc(name, args) → { status, body } | 'abort' | undefined (default answer). */
async function open(path, { dev = 'phone', rpc, init } = {}) {
  const ctx = await browser.newContext({ ...DEV[dev](), serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const calls = [];
  await ctx.route(u => { const x = new URL(u); return !/^(127\.0\.0\.1|localhost)$/.test(x.hostname) || x.port === SUPA_PORT; }, async (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'img.stub') return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#b9a"/></svg>' });
    if (u.port !== SUPA_PORT) return r.fulfill({ status: 204, body: '' });
    const m = u.pathname.match(/\/rpc\/([a-z_]+)/);
    if (!m) return r.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
    let args = {}; try { args = JSON.parse(r.request().postData() || '{}'); } catch { /* empty */ }
    calls.push({ name: m[1], args });
    let out = rpc ? await rpc(m[1], args) : undefined;
    if (out === 'abort') return r.abort('internetdisconnected');
    if (out === undefined) out = defaultRpc(m[1], args);
    return r.fulfill({ status: out.status ?? 200, contentType: 'application/json', body: JSON.stringify(out.body ?? null) });
  });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + path, { waitUntil: 'networkidle' });
  await p.waitForTimeout(400);
  return { ctx, p, calls, errs };
}
/** The effective tap box of an element: the hit area elementFromPoint sees. */
async function tapBox(p, selector) {
  return p.evaluate((sel) => {
    const el = typeof sel === 'string' ? document.querySelector(sel) : null;
    if (!el) return null;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hits = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
    let up = 0, down = 0, left = 0, right = 0;
    while (up < 80 && hits(cx, cy - up - 1)) up++;
    while (down < 80 && hits(cx, cy + down + 1)) down++;
    while (left < 200 && hits(cx - left - 1, cy)) left++;
    while (right < 200 && hits(cx + right + 1, cy)) right++;
    return { w: left + right + 1, h: up + down + 1 };
  }, selector);
}
const noSideways = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x === 0; });

try {
  /* ── collab: G-01 delete, G-03 add row, G-04 long list ─────────────── */
  if (want('collab')) {
    console.log('collab (G-01, G-03, G-04)');
    {
      const rows = collabRows(25);
      const { ctx, p, calls } = await open('/collab/tok12345', { rpc: (n) => (n === 'collab_list_by_token' ? { body: rows } : undefined) });
      const m = await p.evaluate(() => {
        const cs = [...document.querySelectorAll('[class*=guestCard]')];
        return { firstTop: Math.round(cs[0].getBoundingClientRect().top + scrollY), docH: document.documentElement.scrollHeight, vh: innerHeight };
      });
      ok(m.firstTop + 60 < m.vh, 'iPhone: the first row starts on the first screen', JSON.stringify(m));
      ok(m.docH < 25 * 240, '25 complete rows start folded — the page is not 22 screens long', `docH ${m.docH}`);
      ok(await noSideways(p), 'no sideways scroll');
      // G-03: add a row from the top of the page.
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.getByRole('button', { name: '+ הוסיפו שורה' }).tap();
      await p.waitForTimeout(900);
      const a = await p.evaluate(() => {
        const el = document.activeElement; const card = el.closest('[class*=guestCard]');
        const r = card?.getBoundingClientRect();
        return { label: el.getAttribute('aria-label'), value: el.value, top: Math.round(r?.top ?? -1), bottom: Math.round(r?.bottom ?? -1), vh: innerHeight };
      });
      ok(a.label === 'שם מלא' && a.value === '', 'G-03: the new row\'s name field has the cursor', JSON.stringify(a));
      ok(a.top >= 0 && a.top < a.vh - 100, 'G-03: the new row is on screen', JSON.stringify(a));
      // G-01: the delete is not beside the name, is a real target, and asks.
      const geo = await p.evaluate(() => {
        const card = document.querySelectorAll('[class*=guestCard]')[1];
        const del = card.querySelector('button[aria-label^="מחיקת השורה של"], button[aria-label="מחיקת שורה"]');
        const d = del.getBoundingClientRect();
        const n = card.querySelector('input[aria-label="שם מלא"]').getBoundingClientRect();
        return { gapBelowName: Math.round(d.top - n.bottom) };
      });
      ok(geo.gapBelowName >= 16, 'G-01: the delete is not beside the name field — a line below it, at the other end', JSON.stringify(geo));
      const DEL = 'button[aria-label^="מחיקת השורה של"], button[aria-label="מחיקת שורה"]';
      const box = await tapBox(p, `[class*=guestCard]:nth-child(2) :is(${DEL})`);
      ok(box && box.h >= 44 && box.w >= 44, 'G-01: the delete is a 44px target', JSON.stringify(box));
      await p.locator('[class*=guestCard]').nth(1).locator(DEL).first().tap();
      await p.waitForTimeout(300);
      const dlg = await p.locator('[role=alertdialog]').count();
      const sent = calls.filter(c => c.name === 'collab_delete_by_token').length;
      ok(dlg === 1 && sent === 0, 'G-01: one tap asks, and deletes nothing', `dialog ${dlg}, deletes ${sent}`);
      if (dlg) await p.getByRole('button', { name: 'ביטול' }).tap();
      // Fold state across a reload: open one complete row, reload.
      // (Read before and after: a build that opens every row anyway is not
      // remembering anything.)
      const startOpen = await p.locator('button[aria-label^="הפרטים של"][aria-expanded=true]').count();
      await p.getByRole('button', { name: 'הפרטים של אורח 5' }).tap();
      await p.waitForTimeout(200);
      const before = await p.getByRole('button', { name: 'הפרטים של אורח 5' }).getAttribute('aria-expanded');
      await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(500);
      const after = await p.getByRole('button', { name: 'הפרטים של אורח 5' }).getAttribute('aria-expanded');
      const othersOpen = await p.locator('button[aria-label^="הפרטים של"][aria-expanded=true]').count();
      ok(startOpen <= 1 && before === 'true' && after === 'true' && othersOpen === 1, 'G-04: a row opened by hand is still open after a reload, the rest stay folded', `${before} → ${after}, open ${othersOpen}`);
      await ctx.close();
    }
    // Round 2: rows that still miss details — the usual state while the family
    // is filling the table in. The delete must sit BESIDE the "חסר: …" chip,
    // not on a line of its own under it (each such card grew by 60px), and
    // "your name" must not be squeezed below its own placeholder.
    for (const dev of ['phone', 'se']) {
      const rows = collabRows(8).map((r, i) => ({ ...r, side: i % 2 ? null : r.side, guest_group: i % 3 ? r.guest_group : null }));
      const { ctx, p } = await open('/collab/tok12345', { dev, rpc: (n) => (n === 'collab_list_by_token' ? { body: rows } : undefined) });
      const lineOf = () => p.evaluate(() => [...document.querySelectorAll('[class*=guestCard]')].filter(c => c.querySelector('[class*=rowWarn]')).map(c => {
        const d = c.querySelector('button[aria-label^="מחיקת השורה של"]').getBoundingClientRect();
        const w = c.querySelector('[class*=rowWarn]').getBoundingClientRect();
        return { beside: d.top < w.bottom && d.bottom > w.top, delTop: Math.round(d.top), chipBottom: Math.round(w.bottom) };
      }));
      // Six of the eight miss something, so they start folded (192 r3): open them.
      const openAll = p.locator('[class*=listTools] button', { hasText: /^פתחו/ });
      if (await openAll.count()) { await openAll.tap(); await p.waitForTimeout(200); }
      const openCards = await lineOf();
      ok(openCards.length >= 4 && openCards.every(c => c.beside), `${dev}: an incomplete row's delete sits beside its "חסר" chip, open`, JSON.stringify(openCards.slice(0, 3)));
      await p.locator('[class*=listTools] button', { hasText: /^קפלו/ }).tap();
      await p.waitForTimeout(200);
      const foldedCards = await lineOf();
      ok(foldedCards.length >= 4 && foldedCards.every(c => c.beside), `${dev}: … and folded`, JSON.stringify(foldedCards.slice(0, 3)));
      const me = await p.evaluate(() => {
        const i = document.querySelector('[class*=meRow] input'); const cs = getComputedStyle(i);
        const c = document.createElement('canvas').getContext('2d'); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        return { content: Math.round(i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), placeholder: Math.ceil(c.measureText(i.placeholder).width) };
      });
      ok(me.content >= me.placeholder, `${dev}: "your name" is wide enough for its placeholder`, JSON.stringify(me));
      const box = await tapBox(p, 'button[aria-label^="מחיקת השורה של"]');
      ok(box && box.h >= 44 && box.w >= 44, `${dev}: the delete is still a 44px target`, JSON.stringify(box));
      await ctx.close();
    }
    // 192 r3 (G-04): a list still being filled in — 25 rows, most of them
    // missing something. Opened all at once it was 14,798px on an iPhone 13
    // and 15,497px at 320x568, where the first row started at 635 of 568.
    for (const dev of ['phone', 'se']) {
      const rows = collabRows(25).map((r, i) => ({ ...r, phone: i % 4 ? r.phone : '', side: i % 5 === 0 ? null : r.side, guest_group: i % 3 ? r.guest_group : null, companions: i % 3 === 2 ? ['א', ''] : r.companions }));
      const { ctx, p } = await open('/collab/tok12345', { dev, rpc: (n) => (n === 'collab_list_by_token' ? { body: rows } : undefined) });
      const m = await p.evaluate(() => {
        const cs = [...document.querySelectorAll('[class*=guestCard]')];
        return { firstTop: Math.round(cs[0].getBoundingClientRect().top + scrollY), docH: document.documentElement.scrollHeight, vh: innerHeight,
          incomplete: cs.filter(c => c.querySelector('[class*=rowWarn]')).length,
          open: document.querySelectorAll('button[aria-label^="הפרטים של"][aria-expanded=true]').length,
          chips: [...document.querySelectorAll('[class*=rowWarn]')].slice(0, 2).map(c => c.textContent.trim()) };
      });
      ok(m.incomplete >= 20 && m.docH < 25 * 240, `${dev}: a mostly incomplete list of 25 starts folded, not 22 screens long`, JSON.stringify(m));
      ok(m.firstTop < m.vh, `${dev}: the first row starts on the first screen`, JSON.stringify(m));
      ok(m.chips.every(t => /^חסר: /.test(t) && !/תסתנכרן/.test(t)), `${dev}: a folded row's chip says what is missing, on one short line`, JSON.stringify(m.chips));
      const lt = await p.evaluate(() => { const t = [...document.querySelector('[class*=listTools]').children].map(e => Math.round(e.getBoundingClientRect().top)); return { tops: t }; });
      ok(new Set(lt.tops).size === 1, `${dev}: "קפלו הכול" and the download share one line`, JSON.stringify(lt));
      const fold = await tapBox(p, '[class*=listTools] button');
      ok(fold && fold.h >= 44 && fold.w >= 44, `${dev}: "קפלו הכול" is a 44px target`, JSON.stringify(fold));
      // One tap opens a row; what it misses is said in full there.
      await p.locator('button[aria-label^="הפרטים של"]').first().tap();
      await p.waitForTimeout(200);
      const chip = await p.locator('[class*=guestCard]').first().locator('[class*=rowWarn]').textContent();
      ok(/לא תסתנכרן עד שיושלם/.test(chip), `${dev}: open, the row says it will not sync until complete`, chip);
      ok(await noSideways(p), `${dev}: no sideways scroll`);
      await ctx.close();
    }
    {
      const rows = collabRows(25);
      const { ctx, p } = await open('/collab/tok12345', { dev: 'desk', rpc: (n) => (n === 'collab_list_by_token' ? { body: rows } : undefined) });
      const m = await p.evaluate(() => {
        const cs = [...document.querySelectorAll('[class*=guestCard]')];
        const onFirst = cs.filter(c => { const r = c.getBoundingClientRect(); return r.bottom <= innerHeight; }).length;
        const firstScreen = cs.filter(c => { const r = c.getBoundingClientRect(); return r.top + scrollY < innerHeight * 2; }).length;
        const cols = new Set(cs.map(c => Math.round(c.getBoundingClientRect().left))).size;
        return { onFirst, inTwoScreens: firstScreen, cols, listW: Math.round(cs[0].parentElement.getBoundingClientRect().width) };
      });
      ok(m.cols >= 3 && m.inTwoScreens >= 12, 'G-04 desktop: rows flow into columns, a dozen within two screens', JSON.stringify(m));
      ok(await noSideways(p), 'desktop: no sideways scroll');
      await ctx.close();
    }
  }

  /* ── contacts picker: G-15 side/group, r3 footer height ──────────────── */
  if (want('contacts')) {
    console.log('contacts (G-15, 192 r3 footer)');
    let vcf = '';
    for (let i = 0; i < 12; i++) vcf += `BEGIN:VCARD\nVERSION:3.0\nFN:איש קשר ${i + 1}\nTEL:05212345${String(i).padStart(2, '0')}\nEND:VCARD\n`;
    for (const dev of ['se', 'phone', 'desk']) {
      const { ctx, p } = await open('/collab/tok12345', { dev });
      await p.getByRole('button', { name: 'מאנשי הקשר בטלפון' }).click();
      await p.waitForTimeout(200);
      // Side and group are asked first, on screen right under the button
      // (192 r3) — they used to wait in the picker's sticky footer, 299px
      // of a 568px screen until answered.
      const q = await p.evaluate(() => {
        const side = document.querySelector('[aria-label="מאיזה צד אתם"]'); const r = side?.getBoundingClientRect();
        return { side: !!side, sideBottom: r && Math.round(r.bottom), vh: innerHeight, picker: !!document.querySelector('input[type=file][accept*=vcf]') };
      });
      ok(q.side && !q.picker && q.sideBottom <= q.vh, `${dev}: side and group are asked first, on screen`, JSON.stringify(q));
      const sideBox = await tapBox(p, '[aria-label="מאיזה צד אתם"] button');
      ok(sideBox && sideBox.h >= 44 && sideBox.w >= 44, `${dev}: a side is a 44px target`, JSON.stringify(sideBox));
      // 192 r3 verifier: "ביטול" was 42px across and dropped focus to <body>.
      const cancelSel = '[aria-labelledby="collab-who-q"] > button';
      const cancelBox = await tapBox(p, cancelSel);
      ok(cancelBox && cancelBox.h >= 44 && cancelBox.w >= 44, `${dev}: "ביטול" under the question is a 44px target`, JSON.stringify(cancelBox));
      await p.locator(cancelSel).click();
      await p.waitForTimeout(150);
      const back = await p.evaluate(() => document.activeElement?.textContent.trim());
      ok(back === 'מאנשי הקשר בטלפון', `${dev}: "ביטול" gives focus back to the contacts button`, back);
      await p.getByRole('button', { name: 'מאנשי הקשר בטלפון' }).click();
      await p.waitForTimeout(150);
      await p.locator('[aria-label="מאיזה צד אתם"] button').first().click();
      await p.locator('select[aria-label="הקבוצה של מי שתבחרו"]').selectOption({ index: 1 });
      await p.waitForTimeout(200);
      const focus = await p.evaluate(() => document.activeElement?.tagName);
      ok(focus !== 'BODY', `${dev}: answered, focus moves into the contacts (not <body>)`, focus);
      await p.locator('input[type=file][accept*=vcf]').setInputFiles({ name: 'c.vcf', mimeType: 'text/vcard', buffer: Buffer.from(vcf) });
      await p.waitForTimeout(600);
      const boxes = p.locator('ul input[type=checkbox]');
      await boxes.first().check(); await boxes.last().check();
      await p.waitForTimeout(200);
      await boxes.last().scrollIntoViewIfNeeded();
      const f = await p.evaluate(() => {
        const add = [...document.querySelectorAll('button')].find(x => x.textContent.includes('הוסיפו לטבלה'));
        const ft = add.parentElement.getBoundingClientRect();
        return { footerH: Math.round(ft.height), footerTop: Math.round(ft.top), vh: innerHeight, disabled: add.disabled, line: add.parentElement.textContent.includes('יתווספו ל') };
      });
      // d3d46d7 (before G-15) measured 212px at 320x568.
      ok(f.line && !f.disabled && f.footerH <= 212 && f.footerH / f.vh <= 0.4, `${dev}: the picker's footer is one line of side/group and the add button, at most 40% of the screen`, JSON.stringify(f));
      const changeBox = await tapBox(p, '[data-who-change]');
      ok(changeBox && changeBox.h >= 44 && changeBox.w >= 44, `${dev}: "שינוי" is a 44px target`, JSON.stringify(changeBox));
      await p.getByRole('button', { name: 'שינוי' }).click();
      await p.waitForTimeout(150);
      const ch = await p.evaluate(() => { const side = document.querySelector('[aria-label="מאיזה צד אתם"]'); const add = [...document.querySelectorAll('button')].find(x => x.textContent.includes('הוסיפו לטבלה')); return { inFooter: !!side && add.parentElement.contains(side) }; });
      ok(ch.inFooter, `${dev}: "שינוי" opens the choice in the footer, beside the button`, JSON.stringify(ch));
      // The other side, from the footer: focus stays in the footer, on its
      // "שינוי" — it used to jump to "להתחיל מחדש", off screen above it.
      await p.locator('[aria-label="מאיזה צד אתם"] button[aria-pressed="false"]').click();
      await p.waitForTimeout(150);
      const fa = await p.evaluate(() => {
        const a = document.activeElement; const r = a.getBoundingClientRect();
        const add = [...document.querySelectorAll('button')].find(x => x.textContent.includes('הוסיפו לטבלה'));
        return { text: a.textContent.trim(), inFooter: add.parentElement.contains(a), onScreen: r.top >= 0 && r.bottom <= innerHeight };
      });
      ok(fa.text === 'שינוי' && fa.inFooter && fa.onScreen, `${dev}: a side changed in the footer keeps focus there, on "שינוי"`, JSON.stringify(fa));
      ok(await noSideways(p), `${dev}: no sideways scroll`);
      await ctx.close();
    }
  }

  /* ── personal card: G-05 share, G-07 first screen ─────────────────────── */
  if (want('card')) {
    console.log('card (G-05, G-07)');
    const path = '/card/tok12345?g=g1&n=' + encodeURIComponent('יעל כהן') + '&t=' + encodeURIComponent('שולחן 4');
    for (const dev of ['phone', 'se', 'desk']) {
      const { ctx, p } = await open(path, {
        dev, init: () => { window.__shared = []; navigator.share = async (d) => { window.__shared.push(d); }; },
      });
      await p.waitForSelector('img[alt="קוד כניסה אישי"]');
      await p.waitForTimeout(300);
      const m = await p.evaluate(() => {
        const q = document.querySelector('img[alt="קוד כניסה אישי"]').getBoundingClientRect();
        const n = [...document.querySelectorAll('p')].find(x => x.textContent.trim() === 'יעל כהן').getBoundingClientRect();
        return { qrTop: Math.round(q.top), qrBottom: Math.round(q.bottom), qrW: Math.round(q.width), nameTop: Math.round(n.top), vh: innerHeight };
      });
      ok(m.qrBottom <= m.vh && m.nameTop >= 0, `${dev}: name, table and the whole entry code are on the first screen`, JSON.stringify(m));
      ok(m.qrW >= 150, `${dev}: the code is large enough to scan at arm's length`, `${m.qrW}px`);
      const share = p.getByRole('button', { name: /שתפו/ });
      await share.click();
      const sent = await p.evaluate(() => window.__shared[0]?.url || '');
      ok(sent && !/[?&](g|n|t)=/.test(sent), `${dev}: "share" sends the general invitation, not this guest's card`, sent);
      ok(await noSideways(p), `${dev}: no sideways scroll`);
      await ctx.close();
    }
  }

  /* ── event site: G-08 menu jumps and outside tap, G-09 past, G-22 gallery ── */
  if (want('site')) {
    console.log('site (G-08, G-09, G-22)');
    for (const dev of ['phone', 'desk']) {
      const { ctx, p } = await open('/invite/tok12345', { dev });
      const items = ['לוז', 'מיקום', 'הסעות', 'ברכות', 'שאלות'];
      for (const it of items) {
        await p.getByRole('button', { name: 'תפריט' }).click();
        const btn = p.locator('#site-nav-menu button', { hasText: it });
        if (!(await btn.count())) { await p.getByRole('button', { name: 'תפריט' }).click(); continue; }
        await btn.click();
        await p.waitForTimeout(1500);                      // the smooth scroll, to its end
        const m = await p.evaluate((label) => {
          const nav = document.querySelector('nav').getBoundingClientRect();
          const want = { 'לוז': 'לוז האירוע', 'מיקום': 'מיקום והגעה', 'הסעות': 'הסעות', 'ברכות': 'קיר ברכות', 'שאלות': 'שאלות נפוצות' }[label];
          const h = [...document.querySelectorAll('h2')].find(x => x.textContent.trim() === want).getBoundingClientRect();
          return { navBottom: Math.round(nav.bottom), h2Top: Math.round(h.top) };
        }, it);
        ok(m.h2Top >= m.navBottom, `${dev}: "${it}" lands with its heading clear of the sticky bar`, JSON.stringify(m));
      }
      await p.getByRole('button', { name: 'תפריט' }).click();
      await p.locator('main h2').first().click();          // plain text, not a link
      ok(await p.locator('#site-nav-menu').count() === 0, `${dev}: a tap outside closes the menu`);
      const g = p.getByRole('button', { name: /הגדלת תמונה 1/ });
      ok(await g.count() === 1, `${dev}: gallery photos are buttons`);
      if (await g.count()) {
        await g.scrollIntoViewIfNeeded();
        await g.click();
        ok(await p.locator('[role=dialog]').count() === 1, `${dev}: a gallery photo opens full size`);
        await p.keyboard.press('Escape');
      }
      ok(await noSideways(p), `${dev}: no sideways scroll`);
      await ctx.close();
    }
    const { ctx, p } = await open('/invite/pastpast');
    const rsvp = await p.getByRole('link', { name: /אישור הגעה/ }).count();
    ok(rsvp === 0, 'after the event: no "אישור הגעה" on the site', `${rsvp} links`);
    await ctx.close();
  }

  /* ── RSVP: G-10 back button, G-11 Enter on "no", G-13 top of the thanks ── */
  if (want('rsvp')) {
    console.log('rsvp (G-10, G-11, G-13)');
    {
      const { ctx, p } = await open('/rsvp/tok12345');
      await p.getByRole('button', { name: /כן, אגיע בשמחה/ }).tap();
      const b1 = await tapBox(p, 'button[class*=backBtn]');
      ok(b1 && b1.h >= 44, 'G-10: "→ חזרו" on the yes step is a 44px target', JSON.stringify(b1));
      await p.locator('#rsvp-name').fill('רון לוי');
      await p.locator('#rsvp-count').fill('8');
      await p.getByRole('button', { name: /שלחו אישור הגעה/ }).scrollIntoViewIfNeeded();
      const before = await p.evaluate(() => Math.round(scrollY));
      await p.getByRole('button', { name: /שלחו אישור הגעה/ }).tap();
      await p.waitForSelector('text=תודה! אישור ההגעה נשלח');
      await p.waitForTimeout(300);
      const m = await p.evaluate(() => ({ scrollY: Math.round(scrollY), circleTop: Math.round(document.querySelector('[class*=checkCircle]').getBoundingClientRect().top) }));
      ok(before > 0 && m.scrollY === 0 && m.circleTop >= 0, 'G-13: the thank-you screen starts at its top', JSON.stringify({ before, ...m }));
      await ctx.close();
    }
    {
      const { ctx, p, calls } = await open('/rsvp/tok12345');
      await p.getByRole('button', { name: /לא אוכל להגיע/ }).tap();
      const b2 = await tapBox(p, 'button[class*=backBtn]');
      ok(b2 && b2.h >= 44, 'G-10: "→ חזרו — שיניתי את דעתי" is a 44px target', JSON.stringify(b2));
      await p.locator('#rsvp-no-name').fill('רון לוי');
      await p.locator('#rsvp-no-name').press('Enter');
      await p.waitForTimeout(600);
      const sent = calls.filter(c => c.name === 'submit_rsvp_by_token').length;
      ok(sent === 1, 'G-11: Enter on the "no" step sends it', `${sent} sent`);
      ok(await noSideways(p), 'no sideways scroll');
      await ctx.close();
    }
  }

  /* ── no connection: G-12 retry, G-21 the star ──────────────────────────── */
  if (want('down')) {
    console.log('down (G-12, G-21)');
    const paths = ['/rsvp/', '/invite/', '/card/', '/gift/', '/album/', '/invitation/', '/save-the-date/', '/collab/'];
    for (const base of paths) {
      let up = false;
      const { ctx, p } = await open(base + 'tok12345', {
        rpc: (n, a) => (up ? undefined : (a.token_value ? { status: 500, body: { message: 'upstream' } } : undefined)),
      });
      const btn = p.getByRole('button', { name: 'נסו שוב עכשיו' });
      const has = await btn.count();
      const box = has ? await tapBox(p, 'main button') : null;
      const tree = await p.locator('main').ariaSnapshot();
      ok(has === 1 && box && box.h >= 44, `${base}: "נסו שוב" is offered, a 44px target`, JSON.stringify(box));
      ok(!/text: ✦/.test(tree), `${base}: the ✦ is not read aloud`, tree.split('\n')[0]);
      if (has) {
        up = true;
        await btn.tap();
        await p.waitForTimeout(800);
        const still = await p.getByText('אין חיבור כרגע').count();
        ok(still === 0, `${base}: once the server answers, the tap loads the page`);
      }
      await ctx.close();
    }
  }

  /* ── gift: G-17 the amount, typed one key at a time ───────────────────── */
  if (want('gift')) {
    console.log('gift (G-17)');
    for (const dev of ['phone', 'desk']) {
      for (const [typed, shekels] of [['150.75', 150], ['150,50', 150], ['1,200', 1200], ['0050', 50]]) {
        const { ctx, p, calls } = await open('/gift/tok12345', { dev });
        const inp = p.locator('#gift-amount');
        await inp.click();
        await p.keyboard.type(typed, { delay: 30 });     // key by key, as a guest types
        await p.fill('#gift-name', 'משפחת לוי');
        const btn = p.getByRole('button', { name: /שלחו מתנה/ });
        const label = (await btn.innerText()).replace(/\s+/g, ' ');
        const note = await p.locator('#gift-amount-whole').count();
        await btn.click(); await p.waitForTimeout(600);
        const sent = calls.filter(c => c.name === 'submit_gift_by_token').map(c => c.args.amount);
        const cut = /[.]|,\d{1,2}$/.test(typed);
        ok(sent.length === 1 && sent[0] === shekels * 100 && label.includes(`₪${shekels.toLocaleString('he-IL')}`) && (note === 1) === cut,
          `${dev}: "${typed}" typed key by key sends ₪${shekels}${cut ? ', and says agorot are not sent' : ''}`,
          `button "${label}", sent ${JSON.stringify(sent)}, note ${note}`);
        await ctx.close();
      }
    }
  }
} finally {
  await browser.close();
  await server.stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
