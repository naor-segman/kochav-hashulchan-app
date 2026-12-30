/* 195.7b — support in a real browser, on an iPhone 13 and at 1440×900.
 *
 *   customer  (the customer build, signed in, a fake server answered here)
 *     report  "פנייה לתמיכה" in the top bar's "?" menu (195, 16 — it replaced
 *             the foot line "דווחו על תקלה") on the event's page → the
 *             form says what goes with it (event, device, the account's own
 *             address); sending goes to report-problem with the event's cloud
 *             id, read off the wire; "קיבלנו" — and NOT "שלחנו אישור" while the
 *             mail is skipped (no Resend key). Then the function not deployed
 *             (404): the RPC stores it, still "קיבלנו".
 *     delete  "מחיקת החשבון" in the account screen: the dialog's button is off
 *             until מחיקה is typed; a refusal (422) shows the server's words;
 *             a success clears this account from localStorage (read back) and
 *             lands on the home page.
 *   admin     (the admin build against qa/fixtures/adminRpc.js)
 *     the reports screen (status buttons, counts), the customer's email tools,
 *     the event's link / transfer / export tools and "שמירה בענן", the guide's
 *     #support section.
 *
 *   Each screen: no sideways scroll (scrollTo -1e5, then scrollX), every
 *   button in the new parts ≥ 44px and hit at its centre, text contrast ≥ 4.5
 *   against its painted ground, no class="undefined", no console errors.
 *
 *   node qa/supportUi.mjs                 (SU_OUT=<dir> reuses a customer build)
 */
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
import { buildAdmin, siteHeaders, serveAdmin, makeOpenPage, hScroll } from './lib/adminMock.mjs';
import { IDS } from './fixtures/adminRpc.js';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');
const PORT = Number(process.env.SU_PORT || 5871);
const SUPA = 'http://127.0.0.1:5879';
const ADMIN_OUT = process.env.SU_ADMIN_OUT || '/tmp/n3support-admin-dist';
const OUT_DIR = mkdtempSync(join(tmpdir(), 'supportui-files-'));
const XLSX = createRequire('/home/user/kochav-hashulchan-app/')('xlsx');

let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + String(detail).slice(0, 300) : ''}`); };

const VIEWPORTS = { 'iPhone 13': { ...devices['iPhone 13'] }, '1440×900': { viewport: { width: 1440, height: 900 } } };

// ── shared page checks ───────────────────────────────────────────────────────
const tappable = (p, sel, min) => p.evaluate(({ sel, min }) => {
  const bad = [];
  const roots = [...document.querySelectorAll(sel)];
  const targets = roots.flatMap((r) => [r, ...r.querySelectorAll('*')]).filter((el) => el.matches('button, a[href], input, select, textarea, summary'));
  for (const b of new Set(targets)) {
    // A link inside a sentence is WCAG 2.5.8's inline exception (the guide's own rule).
    if (b.tagName === 'A' && getComputedStyle(b).display === 'inline') continue;
    b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const name = (b.textContent.trim() || b.getAttribute('aria-label') || b.tagName).slice(0, 30);
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!(hit && (hit === b || b.contains(hit)))) bad.push(`${name} covered`);
    if (r.height < min.h || r.width < min.w) bad.push(`${name} ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  return bad;
}, { sel, min });
const contrasts = (p, sel) => p.evaluate((sel) => {
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ground = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; } return [255, 255, 255]; };
  const low = [];
  for (const root of document.querySelectorAll(sel)) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || el.closest('[disabled],[aria-disabled="true"]')) continue;
      const a = lum(rgb(cs.color)), b = lum(ground(el));
      const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (r < 4.5) low.push(`${el.textContent.trim().slice(0, 24)} ${r.toFixed(2)}`);
    }
  }
  return low;
}, sel);
const undefinedClass = (p) => p.evaluate(() => document.querySelectorAll('[class~="undefined"]').length);

/* 44×44 on a touch screen (iPhone 13) — touch targets. With a mouse only
   "hit at its centre": the panel's own rule (adminVisual.mjs measures 44×44 on
   touch only) and the account screen's links, which are text with a mouse. */
async function pageChecks(p, label, sel, errs, { touch = false, panel = false } = {}) {
  ok((await hScroll(p)) === 0, `${label}: no sideways scroll`);
  const min = touch ? { h: 44, w: 44 } : { h: 0, w: 0 };
  const small = await tappable(p, sel, min);
  ok(small.length === 0, `${label}: buttons and links ${touch ? '≥ 44×44' : 'not covered'} and hit at their centre`, small.join(' · '));
  const low = await contrasts(p, sel);
  ok(low.length === 0, `${label}: text contrast ≥ 4.5 on its own ground`, low.join(' · '));
  ok((await undefinedClass(p)) === 0, `${label}: no class="undefined"`);
  ok(errs.length === 0, `${label}: no console errors`, errs.join(' | '));
}

// ═════════════════════════════════════════════════════════════════════════════
// customer
// ═════════════════════════════════════════════════════════════════════════════
const OUT = process.env.SU_OUT || mkdtempSync(join(tmpdir(), 'supportui-'));
if (!process.env.SU_OUT || !existsSync(join(OUT, 'index.html'))) {
  execFileSync('npx', ['vite', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' },
  });
}
const server = await startPreview(PORT, ROOT, ['--outDir', OUT]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

const CLOUD = '6f1c2a40-1111-4111-8111-000000000001';
const USER_KEY = 'kochav_hashulchan_v1::u_u-host';
const mkEv = () => ({
  id: 'e1', cloudId: CLOUD, name: 'החתונה של משפחת אלכסנדרוביץ׳-רוזנבלום', type: 'חתונה', date: '2027-06-01',
  guests: [{ id: 'g1', name: 'רונית', count: 2, rsvp: 'pending' }], tables: [], seating: {}, constraints: [],
  tokens: { rsvp: 'r1', invite: 'i1', gift: 'g1', album: 'a1', hostess: 'h1', collab: 'c1' },
  createdAt: 1700000000000, updatedAt: 1700000000000, version: 1, syncedVersion: 1,
});
const row = (ev) => ({
  id: CLOUD, user_id: 'u-host', name: ev.name, type: ev.type, date: ev.date, version: 1,
  rsvp_token: 'r1', invite_token: 'i1', gift_token: 'g1', hostess_token: 'h1', collab_token: 'c1',
  created_at: new Date(1700000000000).toISOString(), updated_at: new Date(1700000000000).toISOString(), payload: { ...ev, localId: 'e1' },
});

async function signedIn(vp, { report = 'ok', del = 'ok' } = {}) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const ev = mkEv();
  const wire = [];
  await ctx.route(SUPA + '/**', (r) => {
    const req = r.request(); const u = new URL(req.url());
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const j = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(b) });
    const body = () => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
    if (u.pathname.startsWith('/auth/v1/user')) return j({ id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'host@example.com', email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: {}, user_metadata: {} });
    if (u.pathname.startsWith('/auth/v1/logout')) { wire.push({ auth: 'logout' }); return r.fulfill({ status: 204, headers: cors, body: '' }); }
    if (u.pathname === '/rest/v1/events') return req.method() !== 'GET' ? j([row(ev)]) : (req.headers()['accept'] || '').includes('vnd.pgrst.object') ? j(row(ev)) : j([row(ev)]);
    if (u.pathname === '/functions/v1/report-problem') {
      wire.push({ fn: 'report-problem', body: body() });
      return report === 'ok' ? j({ ok: true, id: 'f-1', mail: { support: 'skipped', customer: 'skipped' } })
        : j({ code: 'NOT_FOUND', message: 'Requested function was not found' }, 404);
    }
    if (u.pathname === '/functions/v1/account-delete') {
      wire.push({ fn: 'account-delete', body: body() });
      return del === 'ok' ? j({ ok: true, files_removed: 0 }) : j({ code: 'invalid', message: 'יש בחשבון רכישה פעילה — כתבו לנו ונמחק את החשבון יחד איתכם' }, 422);
    }
    const rpc = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpc === 'submit_problem_report') { wire.push({ rpc, args: body() }); return j({ ok: true, id: 'f-2', fresh: true }); }
    if (rpc) { wire.push({ rpc }); return j(null); }
    return j(req.method() === 'GET' ? [] : {});
  });
  await ctx.route((url) => !/^(127\.0\.0\.1|localhost)$/.test(new URL(url).hostname), (r) => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  // The fake server answers HTTP only: the realtime socket the app opens has
  // nobody to talk to here, and a refused 404 resource is the 404 case itself.
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|WebSocket connection to 'ws:\/\/127\.0\.0\.1/.test(m.text())) errs.push(m.text()); });
  await p.goto(server.base + '/app');
  await waitForMount(p);
  await p.evaluate(({ ev, key }) => {
    const year = Math.floor(Date.now() / 1000) + 31536000;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
      user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'host@example.com', app_metadata: {}, user_metadata: {} } }));
    localStorage.setItem(key, JSON.stringify({ events: [ev], activeEventId: 'e1' }));
  }, { ev, key: USER_KEY });
  await assertSeedHeld(p, [USER_KEY]);
  return { ctx, p, wire, errs };
}

try {
  for (const vp of Object.keys(VIEWPORTS)) {
    console.log(`\n── customer: report a problem @ ${vp}`);
    {
      const { ctx, p, wire, errs } = await signedIn(vp);
      await p.goto(server.base + '/app');
      await p.getByText('החתונה של משפחת', { exact: false }).first().click();
      const help = p.getByRole('button', { name: 'עזרה ותמיכה' });
      await help.waitFor();
      await help.click();
      const link = p.getByRole('menuitem', { name: 'פנייה לתמיכה' });
      const box = await link.boundingBox();
      ok(box && box.height >= 44, 'the menu item is ≥ 44px tall', box && `${Math.round(box.width)}×${Math.round(box.height)}`);
      await link.click();
      await p.waitForURL(/\/feedback$/);
      const ctxBox = p.getByRole('list', { name: 'מה יצורף לדיווח' });
      const ctxText = await ctxBox.innerText();
      ok(/יצורפו להודעה/.test(ctxText) && ctxText.includes('החתונה של משפחת אלכסנדרוביץ׳-רוזנבלום') && ctxText.includes('host@example.com'),
        'the form says what goes with it: the event, the device, the account address', ctxText.replace(/\n/g, ' · '));
      ok(!p.url().includes(CLOUD) && !decodeURIComponent(p.url()).includes('החתונה'), 'the event is not in the address bar', p.url());
      await p.getByLabel('מה קרה?').fill('השולחנות נעלמו אחרי שסידרתי');
      await p.getByLabel('טלפון לחזרה (לא חובה)').fill('050-1234567');
      await pageChecks(p, 'the form', 'main', errs, { touch: vp === 'iPhone 13' });
      await p.getByRole('button', { name: 'שליחה' }).click();
      const status = await p.getByRole('status').innerText();
      const sent = wire.find((w) => w.fn === 'report-problem')?.body;
      ok(sent && sent.event_id === CLOUD && sent.kind === 'bug' && sent.message === 'השולחנות נעלמו אחרי שסידרתי' && /\/events?\//.test(sent.route || '') && sent.device,
        'report-problem got the event\'s cloud id, the screen it came from and the device', JSON.stringify(sent));
      ok(!('email' in (sent ?? {})) && !('to' in (sent ?? {})), 'no address travels in the body — the server takes it from the session');
      ok(/קיבלנו/.test(status) && !/שלחנו אישור/.test(status), '"קיבלנו", and no claim of an email while mail is skipped', status.replace(/\n/g, ' '));
      await pageChecks(p, 'the receipt', 'main', errs, { touch: vp === 'iPhone 13' });
      await ctx.close();
    }
    {
      const { ctx, p, wire, errs } = await signedIn(vp, { report: 'notDeployed' });
      await p.goto(server.base + '/feedback?kind=bug');
      await p.getByLabel('מה קרה?').fill('בדיקה בלי פונקציה');
      await p.getByRole('button', { name: 'שליחה' }).click();
      const status = await p.getByRole('status').innerText();
      ok(/קיבלנו/.test(status) && wire.some((w) => w.rpc === 'submit_problem_report'), 'function not deployed (404): stored through the RPC, still "קיבלנו"', status.replace(/\n/g, ' '));
      ok(errs.length === 0, 'no page errors on the fallback', errs.join(' | '));
      await ctx.close();
    }

    console.log(`\n── customer: delete the account @ ${vp}`);
    {
      const { ctx, p, wire, errs } = await signedIn(vp, { del: 'refused' });
      await p.goto(server.base + '/account');
      const btn = p.getByRole('button', { name: 'מחיקת החשבון' });
      await btn.waitFor();
      await pageChecks(p, 'the account screen', '[data-testid="delete-account"]', errs, { touch: vp === 'iPhone 13' });
      await btn.click();
      const dlg = p.getByRole('alertdialog');
      const go = dlg.getByRole('button', { name: 'מחיקת החשבון לצמיתות' });
      ok(await go.isDisabled(), 'the dialog\'s button is off before the word is typed');
      await dlg.getByRole('textbox').fill('מחיקה');
      ok(!(await go.isDisabled()), '…and on once מחיקה is typed');
      // The dialog's own buttons; its ✕ is ConfirmDialog's (30×30, every dialog in the
      // app) — reported, not changed in this track.
      await pageChecks(p, 'the delete dialog', '[role="alertdialog"] input, [role="alertdialog"] button:not([aria-label="סגירה"])', errs, { touch: vp === 'iPhone 13' });
      await go.click();
      const alert = await p.getByTestId('delete-account-error').innerText();
      ok(/רכישה פעילה/.test(alert) && (await p.evaluate((k) => localStorage.getItem(k) !== null, USER_KEY)), 'a refusal: the server\'s words, and nothing on the device touched', alert);
      await pageChecks(p, 'the refusal line', '[data-testid="delete-account-error"]', errs, { touch: vp === 'iPhone 13' });
      ok(wire.filter((w) => w.fn === 'account-delete').length === 1 && wire.find((w) => w.fn === 'account-delete').body.confirm === 'מחיקה', 'one call, with the word');
      await ctx.close();
    }
    {
      const { ctx, p, errs } = await signedIn(vp);
      await p.goto(server.base + '/account');
      await p.getByRole('button', { name: 'מחיקת החשבון' }).click();
      await p.getByRole('alertdialog').getByRole('textbox').fill('מחיקה');
      await p.getByRole('alertdialog').getByRole('button', { name: 'מחיקת החשבון לצמיתות' }).click();
      await p.waitForURL((u) => new URL(u).pathname === '/' || new URL(u).pathname === '/home', { timeout: 10000 });
      const left = await p.evaluate((k) => ({ data: localStorage.getItem(k), auth: localStorage.getItem('sb-127-auth-token') }), USER_KEY);
      ok(left.data === null && left.auth === null, 'deleted: this account\'s data and session are gone from localStorage (read back)', JSON.stringify(left).slice(0, 120));
      ok(errs.length === 0, 'no page errors on delete', errs.join(' | '));
      await ctx.close();
    }
  }
} finally {
  await server.stop();
}

// ═════════════════════════════════════════════════════════════════════════════
// admin
// ═════════════════════════════════════════════════════════════════════════════
buildAdmin({ out: ADMIN_OUT, reuse: !!process.env.SU_ADMIN_REUSE });
const admin = await serveAdmin(ADMIN_OUT, siteHeaders());
const openPage = makeOpenPage(admin.base);
const ready = async (page, path) => { await page.goto(admin.base + path); await page.locator('h1').first().waitFor(); await page.waitForLoadState('networkidle'); };

try {
  for (const [vp, opts] of [['iPhone 13', { device: 'iPhone 13' }], ['1440×900', { viewport: { width: 1440, height: 900 } }]]) {
    console.log(`\n── admin @ ${vp}`);
    const { page, context, log, state } = await openPage(browser, opts);
    const errs = log.console;

    await ready(page, '/admin/feedback');
    const item = page.getByTestId('feedback-item').filter({ hasText: 'השולחנות נעלמו' });
    await item.waitFor();
    ok(/לא טופלו: 2 · בטיפול: 0 · טופלו: 1/.test(await page.getByTestId('report-summary').innerText()), 'reports: the three counts');
    await item.getByRole('button', { name: 'בטיפול' }).click();
    await page.getByTestId('report-summary').filter({ hasText: 'בטיפול: 1' }).waitFor();
    ok(state.feedbackStatus['f0000000-0000-4000-8000-000000000003'] === 'in_progress', 'reports: בטיפול is saved (fixture state read back)');
    await pageChecks(page, 'reports', 'main [data-testid="feedback-item"], main [data-testid="report-summary"]', errs, { touch: vp === 'iPhone 13', panel: true });

    await ready(page, `/admin/customers/${IDS.U(3)}`);
    await page.getByTestId('row-confirm-email').waitFor();
    await page.getByTestId('row-change-email').getByRole('button', { name: 'שינוי המייל…' }).click();
    await pageChecks(page, 'customer tools', '[data-testid="row-confirm-email"], [data-testid="row-change-email"]', errs, { touch: vp === 'iPhone 13', panel: true });

    await ready(page, `/admin/events/${IDS.E(1)}`);
    await page.getByTestId('sync-status').getByText('נשמר בענן לאחרונה').waitFor();
    await page.getByTestId('rotate-link').getByRole('button', { name: 'המשך' }).click();
    await page.getByTestId('rotate-link').getByRole('button', { name: 'החלפה' }).click();
    await page.getByTestId('rotate-link').getByRole('status').waitFor();
    ok(state.rotations.length === 1 && state.rotations[0][1] === 'rsvp', 'event: the link was replaced (fixture state read back)', JSON.stringify(state.rotations));
    await page.getByTestId('transfer-event').getByRole('textbox').fill('yossi.levi@example.com');
    await page.getByTestId('transfer-event').getByRole('button', { name: 'המשך' }).click();
    await pageChecks(page, 'event tools', '[data-testid="rotate-link"], [data-testid="transfer-event"], [data-testid="export-guests"], [data-testid="sync-status"]', errs, { touch: vp === 'iPhone 13', panel: true });
    await page.getByTestId('transfer-event').getByRole('button', { name: 'העברה' }).click();
    await page.getByTestId('transfer-event').getByRole('status').waitFor();
    ok(state.owners[IDS.E(1)]?.email === 'yossi.levi@example.com', 'event: transferred (fixture state read back)');
    // The name is read off the link the page clicks: this container's Chromium
    // saves any non-ASCII download name as "download" (measured 22.12 with a bare
    // blob link, Hebrew vs Latin), so suggestedFilename cannot tell.
    await page.evaluate(() => {
      window.__dlNames = [];
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) window.__dlNames.push(this.download); return click.call(this); };
    });
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch((e) => ({ error: String(e.message).split('\n')[0] }));
    await page.getByTestId('export-guests').getByRole('button', { name: 'הורדת קובץ' }).click();
    await page.getByTestId('export-guests').getByRole('button', { name: 'הורדה' }).click();
    const file = await dl;
    let rows = [];
    if (!file.error) {
      const path = join(OUT_DIR, `export-${vp.replace(/\W/g, '')}.xlsx`);
      await file.saveAs(path);
      const wb = XLSX.read(readFileSync(path));
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
      ok(wb.Workbook?.Views?.[0]?.RTL === true, 'event: the sheet is right-to-left');
    }
    const names = await page.evaluate(() => window.__dlNames);
    ok(!file.error && names[0] === 'אורחים-החתונה של דנה ויוסי.xlsx' && rows[0]?.join('|') === 'שם|מקומות|צד|קבוצה|טלפון|שולחן|אישור הגעה' && rows.length === 4,
      'event: the guest file downloads — the event\'s name, the seven columns, one row per guest (read back from the file)',
      file.error || `${names[0]} · ${rows.map((r) => r.join('|')).join(' / ')}`);

    // 195 review #4 / #11: the bin in the panel. "מיוחדים ← בסל המחזור" lists
    // only the customers' deleted events, each tagged; a report about an event
    // in the bin says so. Read back from the DOM and the RPC log.
    await ready(page, '/admin/events');
    await page.getByRole('combobox', { name: 'מיוחדים' }).selectOption('binned');
    await page.getByText('החינה של דנה').first().waitFor();
    const binRows = await page.evaluate(() => ({ tags: [...document.querySelectorAll('[data-testid="event-binned"]')].filter(e => e.getClientRects().length).map(e => e.textContent),
      live: document.body.innerText.includes('החתונה של דנה ויוסי') }));
    ok(log.rpc.some((r) => r.name === 'admin_list_events' && r.args?.p_flag === 'binned') && binRows.tags.length >= 1 && binRows.tags.every(t => t === 'בסל המחזור') && !binRows.live,
      'events: "בסל המחזור" asks for p_flag binned and shows only binned events, each tagged', JSON.stringify(binRows));
    await pageChecks(page, 'events — the bin', 'main [data-testid="event-binned"], main select', errs, { touch: vp === 'iPhone 13', panel: true });
    state.bin[IDS.U(1)].push({ id: IDS.E(1), name: 'החתונה של דנה ויוסי', type: 'חתונה', date: null, guest_count: 0, table_count: 0,
      deleted_at: '2026-12-20T10:00:00Z', purge_at: '2027-01-19T10:00:00Z', restorable: true });
    await ready(page, '/admin/feedback');
    const binTag = page.getByTestId('feedback-item').filter({ hasText: 'השולחנות נעלמו' }).getByTestId('report-event-bin');
    await binTag.waitFor();
    ok((await binTag.innerText()) === 'בסל המחזור', 'reports: a report about an event in the bin says "בסל המחזור"');
    await pageChecks(page, 'reports — the bin tag', 'main [data-testid="report-event-bin"]', errs, { touch: vp === 'iPhone 13', panel: true });
    state.bin[IDS.U(1)].pop();

    await ready(page, '/admin/guide');
    const sec = page.locator('#support');
    ok((await sec.locator('h3').count()) === 5 && /החלפת קישור שדלף/.test(await sec.innerText()), 'guide: "איך מטפלים בפנייה" with its four headings and the mail note');
    await pageChecks(page, 'guide #support', '#support', errs, { touch: vp === 'iPhone 13', panel: true });
    ok(log.unmocked.length === 0, 'every RPC the screens called has a fixture', log.unmocked.join(', '));
    await context.close();
  }
} finally {
  await admin.close?.();
  await browser.close();
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
