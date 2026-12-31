/* 195 (owner's decisions 16 / 16c / 16d / 17, 30.12) — the "?" menu, the
 * support assistant, and leads, in a real browser at iPhone 13 and 1440×900.
 *
 *   customer  (the customer build, a fake server answered here)
 *     character  signed in, on every host screen: the bot's drawn character,
 *               bottom right, ≥ 44px, clear of every sticky or floating bar at
 *               the top, middle and end of the page; no "?" in the top bar and
 *               no "דווחו על תקלה" line. Without access it opens a short menu
 *               (פנייה לתמיכה first).
 *     bot       a press opens the conversation: the question goes to
 *               support-bot with the screen and the session's JWT; an answer
 *               with handoff offers "להעביר לצוות"; sending it goes to
 *               report-problem with the event's cloud id and the conversation
 *               (read off the wire). On another screen, after a reload, the
 *               conversation is there.
 *     beside    (31.12) the window is beside the work: on every event screen
 *               nothing of the page is under it from 1280, no sideways
 *               scroll; a guest is added in the page while it is open (read
 *               from localStorage); it follows to the next screen; on a phone
 *               touching a field leaves a strip with the answer.
 *               SL_ONLY=beside runs this part alone.
 *     account   one small line "פנייה לתמיכה"; the old words gone.
 *     leads     signed out, /feedback is "פנייה לתמיכה"; with a contact it goes
 *               to submit-lead (source form) — and to the submit_lead RPC when
 *               the function is not deployed (404). On /pricing the package
 *               chat, after a hand-off, offers a call back: a phone + the
 *               consent box → submit-lead (source bot, consent, the chat).
 *               No "?" menu on the public pages.
 *   admin     (the admin build against qa/fixtures/adminRpc.js)
 *     /admin/leads: the three sources, the summary, a status set and read
 *     back from the fixture's state, the source filter, the nav item.
 *
 *   Each screen: no sideways scroll (scrollTo -1e5, then scrollX), the new
 *   controls ≥ 44×44 on touch and hit at their centre, text contrast ≥ 4.5
 *   against its painted ground, no class="undefined", no console errors.
 *
 *   node qa/supportLeadsUi.mjs        (SL_OUT=<dir> reuses a customer build)
 */
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
import { buildAdmin, siteHeaders, serveAdmin, makeOpenPage, hScroll } from './lib/adminMock.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');
const PORT = Number(process.env.SL_PORT || 5891);
const SUPA = 'http://127.0.0.1:5899';
const ADMIN_OUT = process.env.SL_ADMIN_OUT || '/tmp/n4leads-admin-dist';
const SHOTS = process.env.SL_SHOTS || join(tmpdir(), 'supportleads-shots');
mkdirSync(SHOTS, { recursive: true });

let fails = 0, total = 0;
const ok = (c, what, detail = '') => { total++; if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + String(detail).slice(0, 300) : ''}`); };
const MAIN = ['iPhone 13', '1440×900'];
const VIEWPORTS = { 'iPhone 13': { ...devices['iPhone 13'] }, '1440×900': { viewport: { width: 1440, height: 900 } },
  '1280×800': { viewport: { width: 1280, height: 800 } }, '1862×830': { viewport: { width: 1862, height: 830 } }, '1024×768': { viewport: { width: 1024, height: 768 } } };

// ── shared page checks (as qa/supportUi.mjs) ─────────────────────────────────
const tappable = (p, sel, min) => p.evaluate(({ sel, min }) => {
  const bad = [];
  const roots = [...document.querySelectorAll(sel)];
  const targets = roots.flatMap((r) => [r, ...r.querySelectorAll('*')]).filter((el) => el.matches('button, a[href], input, select, textarea, summary, label:has(input[type="checkbox"])'));
  for (const b of new Set(targets)) {
    if (b.tagName === 'A' && getComputedStyle(b).display === 'inline') continue;
    if (b.tagName === 'INPUT' && b.type === 'checkbox') continue;   // its label is the target
    b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const name = (b.textContent.trim() || b.getAttribute('aria-label') || b.tagName).slice(0, 30);
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!(hit && (hit === b || b.contains(hit) || hit.contains(b)))) bad.push(`${name} covered`);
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
      if (cs.visibility === 'hidden' || cs.display === 'none' || el.closest('[disabled],[aria-disabled="true"]') || el.closest('.sr-only')) continue;
      const a = lum(rgb(cs.color)), b = lum(ground(el));
      const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (r < 4.5) low.push(`${el.textContent.trim().slice(0, 24)} ${r.toFixed(2)}`);
    }
  }
  return low;
}, sel);
const undefinedClass = (p) => p.evaluate(() => document.querySelectorAll('[class~="undefined"]').length);
const insideViewport = (p, sel) => p.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return 'missing';
  const r = el.getBoundingClientRect();
  return r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5 ? 'inside' : `${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)} in ${innerWidth}×${innerHeight}`;
}, sel);
async function pageChecks(p, label, sel, errs, { touch = false } = {}) {
  ok((await hScroll(p)) === 0, `${label}: no sideways scroll`);
  const small = await tappable(p, sel, touch ? { h: 44, w: 44 } : { h: 0, w: 0 });
  ok(small.length === 0, `${label}: controls ${touch ? '≥ 44×44' : 'not covered'} and hit at their centre`, small.join(' · '));
  const low = await contrasts(p, sel);
  ok(low.length === 0, `${label}: text contrast ≥ 4.5 on its own ground`, low.join(' · '));
  ok((await undefinedClass(p)) === 0, `${label}: no class="undefined"`);
  ok(errs.length === 0, `${label}: no console errors`, errs.join(' | '));
}
const rtl = (p) => p.evaluate(() => document.documentElement.dir);

// ═════════════════════════════════════════════════════════════════════════════
// customer
// ═════════════════════════════════════════════════════════════════════════════
const OUT = process.env.SL_OUT || mkdtempSync(join(tmpdir(), 'supportleads-'));
if (!process.env.SL_OUT || !existsSync(join(OUT, 'index.html'))) {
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
  guests: [{ id: 'g1', name: 'רונית', count: 2, rsvp: 'pending' }, ...Array.from({ length: 40 }, (_, i) => ({ id: 'x' + i, name: 'אורח ' + i, count: 1, rsvp: 'confirmed' }))], tables: [{ id: 't1', name: 'שולחן 1', capacity: 10 }], seating: {}, constraints: [],
  tokens: { rsvp: 'r1', invite: 'i1', gift: 'g1', album: 'a1', hostess: 'h1', collab: 'c1' },
  createdAt: 1700000000000, updatedAt: 1700000000000, version: 1, syncedVersion: 1,
});
const row = (ev) => ({
  id: CLOUD, user_id: 'u-host', name: ev.name, type: ev.type, date: ev.date, version: 1,
  rsvp_token: 'r1', invite_token: 'i1', gift_token: 'g1', hostess_token: 'h1', collab_token: 'c1',
  created_at: new Date(1700000000000).toISOString(), updated_at: new Date(1700000000000).toISOString(), payload: { ...ev, localId: 'e1' },
});

async function context(vp, { signedIn = true, lead = 'ok', bot = 'handoff', access = true } = {}) {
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
    if (u.pathname === '/rest/v1/events') return req.method() !== 'GET' ? j([row(ev)]) : (req.headers()['accept'] || '').includes('vnd.pgrst.object') ? j(row(ev)) : j([row(ev)]);
    if (u.pathname === '/functions/v1/support-bot') {
      wire.push({ fn: 'support-bot', body: body(), auth: req.headers()['authorization'] || '' });
      return bot === 'handoff'
        ? j({ answer: 'את זה אנחנו לא יודעים לענות כאן בוודאות. רוצים שנעביר את השיחה לצוות? נחזור אליכם למייל של החשבון.', handoff: true })
        : j({ answer: 'במסך "הושבה" לוחצים "לחצו להושבה אוטומטית".', handoff: false });
    }
    if (u.pathname === '/functions/v1/report-problem') { wire.push({ fn: 'report-problem', body: body() }); return j({ ok: true, id: 'f-1', mail: { support: 'skipped', customer: 'skipped' } }); }
    if (u.pathname === '/functions/v1/submit-lead') {
      wire.push({ fn: 'submit-lead', body: body() });
      return lead === 'ok' ? j({ ok: true, id: 'l-1', mail: 'skipped' }) : j({ code: 'NOT_FOUND', message: 'Requested function was not found' }, 404);
    }
    if (u.pathname === '/functions/v1/package-advisor') {
      wire.push({ fn: 'package-advisor', body: body() });
      return j({ answer: 'על הנחות נשמח לענות בוואטסאפ.', package: 'none', handoff: true });
    }
    const rpc = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpc === 'my_support_bot_access') return j({ allowed: access });
    if (rpc === 'submit_lead') { wire.push({ rpc, args: body() }); return j({ ok: true, id: 'l-2', fresh: true }); }
    if (rpc) { wire.push({ rpc, args: rpc === 'submit_feedback' ? body() : undefined }); return j(null); }
    return j(req.method() === 'GET' ? [] : {});
  });
  await ctx.route((url) => !/^(127\.0\.0\.1|localhost)$/.test(new URL(url).hostname), (r) => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|WebSocket connection to 'ws:\/\/127\.0\.0\.1/.test(m.text())) errs.push(m.text()); });
  await p.goto(server.base + '/app');
  await waitForMount(p);
  // The app writes its own empty list as it mounts; on a busy machine that can
  // land after the seed. Seed again then — and still fail if it never holds.
  for (let tries = 0; signedIn && tries < 4; tries++) {
    await p.evaluate(({ ev, key }) => {
      const year = Math.floor(Date.now() / 1000) + 31536000;
      localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
        user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'host@example.com', app_metadata: {}, user_metadata: {} } }));
      localStorage.setItem(key, JSON.stringify({ events: [ev], activeEventId: 'e1' }));
      // The guided tours would open by themselves on a first visit.
      for (const k of ['seating', 'guests', 'hub', 'dashboard', 'tables']) localStorage.setItem(`kochav_tour_seen_${k}`, '1');
    }, { ev, key: USER_KEY });
    const held = await assertSeedHeld(p, [USER_KEY]).then(() => true, (e) => { if (tries === 3) throw e; return false; });
    if (held) break;
    await p.waitForTimeout(400);
  }
  return { ctx, p, wire, errs };
}
// The tour's blocker outlives the skip click by its closing transition: a
// click on the "?" right after it was intercepted (seen 3 runs in 4, 30.12).
// `wait`: the tour was just asked for — its skip button may not be drawn yet.
const closeTour = async (p, wait = 0) => {
  const skip = p.getByRole('button', { name: 'דלגו על ההסבר' });
  if (wait) await skip.first().waitFor({ state: 'visible', timeout: wait }).catch(() => {});
  if (!(await skip.count())) return;
  await skip.first().click().catch(() => {});
  await skip.first().waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  await p.waitForTimeout(400);
};

// ── the window beside the work (31.12) ───────────────────────────────────────
const SCREENS = ['setup', 'guests', 'tables', 'constraints', 'seating', 'rsvps', 'collab', 'tasks', 'costs', 'quotes', 'vendors', 'announce', 'site', 'share', 'messages', 'history', 'nametags'];
async function beside(vp) {
  const phone = vp === 'iPhone 13', overlay = VIEWPORTS[vp].viewport.width < 1280, wide = VIEWPORTS[vp].viewport.width >= 1280, tag = vp.replace(/\W/g, '');
  const { ctx, p, errs } = await context(vp, { bot: 'answer' });
  const say = (c, what, d) => ok(c, `[beside ${vp}] ${what}`, d);
  try {
    await p.goto(server.base + '/events/e1/guests');
    await p.locator('[data-help-buddy]').waitFor(); await p.waitForTimeout(500); await closeTour(p);
    await p.locator('[data-help-buddy] button').click();
    const win = p.getByTestId('support-bot');
    await win.waitFor();
    await win.getByRole('textbox', { name: 'ההודעה שלכם' }).fill('איך מושיבים?');
    await win.getByRole('button', { name: 'שליחה' }).click();
    await win.getByText('לחצו להושבה אוטומטית', { exact: false }).waitFor();
    await p.screenshot({ path: join(SHOTS, `beside-guests-${tag}.png`) });
    say((await insideViewport(p, '[data-testid="support-bot"]')) === 'inside', 'the window is inside the screen', await insideViewport(p, '[data-testid="support-bot"]'));
    const small = await p.evaluate(() => [...document.querySelectorAll('[data-testid="support-bot"] button, [data-testid="support-bot"] a, [data-testid="support-bot"] input')].map(e => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.width < 44 || r.height < 44)).map(([e, r]) => `${e.textContent || e.ariaLabel} ${r.width}x${r.height}`));
    say(!phone || !small.length, 'its controls are ≥ 44×44', small.join(' · '));
    // Work in the page with the window there.
    const field = p.locator('main input[type="text"], main input:not([type])').first();
    await field.scrollIntoViewIfNeeded();
    await p.evaluate(() => { const f = document.querySelector('main input[type="text"], main input:not([type])'); f.scrollIntoView({ block: 'start', behavior: 'instant' }); window.scrollBy({ top: -190, behavior: 'instant' }); });
    const label = await field.evaluate(e => e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.placeholder);
    await field.click({ timeout: 4000 }).then(() => field.pressSequentially('דנה בדיקה')).catch(e => say(false, 'a field of the page can be pressed', e.message.slice(0, 200)));
    say((await field.inputValue()) === 'דנה בדיקה', `typing in the page ("${label}") works with the window there`, await field.inputValue());
    if (overlay) {
      const strip = p.locator('[data-bot-window="mini"]');
      say(await strip.count() === 1 && /לחצו להושבה אוטומטית/.test(await strip.innerText()) && !(await win.isVisible()), 'touching a field leaves a strip with the answer', await strip.innerText().catch(() => 'no strip'));
      await p.screenshot({ path: join(SHOTS, `beside-strip-${tag}.png`) });
    } else say(await win.isVisible(), 'the window stays while the page is worked on');
    // To another screen by the page's own tabs: it follows, and without the focus.
    await p.locator('[data-nav="tables"]').click();
    await p.waitForURL(/\/tables$/); await p.waitForTimeout(400);
    say(await p.locator('[data-bot-window]').count() === 1 && !(await p.evaluate(() => !!document.activeElement.closest('[data-bot-window]'))), 'it follows to the next screen, without taking the focus');
    if (overlay) await p.getByRole('button', { name: 'להמשיך בשיחה' }).click();
    for (const s of SCREENS) {
      await p.goto(server.base + '/events/e1/' + s);
      if (!(await p.locator('[data-bot-window="open"]').waitFor({ timeout: 8000 }).then(() => true, () => false))) { say(false, `/${s}: the window is there after a reload`); continue; }
      await p.waitForTimeout(300); await closeTour(p);
      const x = await hScroll(p);
      // Twice: a screen that is still building grows under the first scroll.
      for (let i = 0; i < 2; i++) { await p.evaluate(() => window.scrollTo({ top: 1e6, behavior: 'instant' })); await p.waitForTimeout(150); }
      await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      const r = await p.evaluate(() => {
        const w = document.querySelector('[data-bot-window]').getBoundingClientRect();
        const seen = (e) => { const c = getComputedStyle(e); return e.checkVisibility() && c.visibility !== 'hidden' && c.opacity !== '0'; };
        const ctl = () => [...document.querySelectorAll('main button, main a[href], main input, main select, main textarea')].filter(seen).map(e => [e, e.getBoundingClientRect()]).filter(([, q]) => q.width > 1 && q.height > 1);
        const under = ctl().filter(([e, q]) => q.right > w.left + 1 && q.left < w.right && !e.closest('dialog')).map(([e]) => (e.textContent || e.ariaLabel || e.tagName).trim().slice(0, 24));
        window.scrollTo({ top: 1e6, behavior: 'instant' });
        const w2 = document.querySelector('[data-bot-window]').getBoundingClientRect();
        const last = ctl().filter(([e, q]) => getComputedStyle(e).position !== 'fixed' && !e.closest('[data-bottom-bar],[data-sticky-actions]') && q.bottom > w2.top + 1 && q.top < w2.bottom && q.right > w2.left && q.left < w2.right).map(([e]) => (e.textContent || e.ariaLabel || e.tagName).trim().slice(0, 24));
        return { under, last };
      });
      say(x === 0, `/${s}: no sideways scroll`, String(x));
      if (wide) say(!r.under.length, `/${s}: nothing to press is under the window`, r.under.slice(0, 6).join(' · '));
      if (phone) say(!r.last.length, `/${s}: the end of the page scrolls clear of the window`, r.last.slice(0, 6).join(' · '));
      if (['seating', 'setup', 'tables', 'costs'].includes(s)) { await p.evaluate(() => window.scrollTo(0, 0)); await p.screenshot({ path: join(SHOTS, `beside-${s}-${tag}.png`) }); }
      if (phone && ['seating', 'setup', 'nametags', 'site'].includes(s)) {
        await p.getByRole('button', { name: /^מזעור/ }).click();
        const over = await p.evaluate(() => { const w = document.querySelector('[data-bot-window="mini"]'), b = w.getBoundingClientRect();
          return [...document.querySelectorAll('body *')].filter(e => !w.contains(e) && !e.contains(w) && /^(fixed|sticky)$/.test(getComputedStyle(e).position)).map(e => [e, e.getBoundingClientRect()]).filter(([, q]) => q.width && q.height && q.height < 200 && q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top).map(([e]) => String(e.className).slice(0, 40)); });
        say(!over.length, `/${s}: the strip is clear of every bar and floating button`, over.join(' '));
        await p.screenshot({ path: join(SHOTS, `strip-${s}-${tag}.png`) });
        await p.getByRole('button', { name: 'להמשיך בשיחה' }).click();
      }
    }
    say(errs.length === 0, 'no console errors', errs.join(' | '));
  } catch (e) { say(false, 'ran to the end', e.message.slice(0, 300)); }
  await ctx.close();
}

try {
  await Promise.all(Object.keys(VIEWPORTS).map(beside));
  await Promise.all((process.env.SL_ONLY === 'beside' ? [] : MAIN).map(async (vp) => {
    const touch = vp === 'iPhone 13';
    const tag = vp.replace(/\W/g, '');

    console.log(`\n── customer: the floating character @ ${vp}`);
    {
      const { ctx, p, errs } = await context(vp);
      for (const path of ['/app', '/events/e1', '/events/e1/seating', '/events/e1/guests']) {
        await p.goto(server.base + path);
        await p.getByRole('button', { name: 'עזרה ותמיכה' }).waitFor({ timeout: 10000 });
        await p.waitForTimeout(600);
        await closeTour(p);
        const foot = await p.evaluate(() => /משהו לא עובד\?|דווחו על תקלה/.test(document.body.innerText));
        ok(!foot, `${path}: no "משהו לא עובד? דווחו על תקלה" line`);
      }
      ok((await rtl(p)) === 'rtl', 'the page is RTL');
      // The bot's character (31.12): bottom right, on every screen, ≥ 44px, and
      // nothing that stays on the screen — a sticky bar, another floating
      // button — under or over it, at the top, middle and end of the page.
      ok(await p.locator('header button[aria-label*="עזרה ותמיכה"]').count() === 0, 'no "?" in the top bar');
      for (const path of ['/app', '/account', '/events/e1', ...['setup', 'guests', 'tables', 'constraints', 'seating', 'rsvps', 'collab', 'tasks', 'costs', 'quotes', 'vendors', 'announce', 'site', 'share', 'messages', 'history', 'nametags'].map(x => '/events/e1/' + x)]) {
        await p.goto(server.base + path);
        if (!(await p.locator('[data-help-buddy]').waitFor({ timeout: 8000 }).then(() => true, () => false))) { ok(false, `${path}: the character is there`, 'missing'); continue; }
        await p.waitForTimeout(350); await closeTour(p);
        const hits = [];
        let box = null;
        for (const at of [0, 0.5, 1]) {
          const r = await p.evaluate((at) => {
            window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * at, behavior: 'instant' });
            const root = document.querySelector('[data-help-buddy]'), b = root.querySelector('button').getBoundingClientRect();
            const stuck = [...document.querySelectorAll('body *')].filter(e => !root.contains(e) && !e.contains(root) && /^(fixed|sticky)$/.test(getComputedStyle(e).position) && getComputedStyle(e).visibility !== 'hidden')
              .map(e => [e, e.getBoundingClientRect()]).filter(([, q]) => q.width && q.height && q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top)
              // a tall sticky column scrolls under it like any page; a BAR is the problem
              .filter(([, q]) => q.height < 200).map(([e]) => String(e.className).slice(0, 40));
            return { stuck, box: { right: Math.round(innerWidth - b.right), bottom: Math.round(innerHeight - b.bottom), w: b.width, h: b.height } };
          }, at);
          box = r.box; for (const h of r.stuck) hits.push(`${at}:${h}`);
        }
        ok(hits.length === 0 && box.w >= 44 && box.h >= 44 && box.right < 40 && box.bottom < (/setup|nametags/.test(path) ? 110 : 40), `${path}: the character, bottom right, clear of every bar`, hits.length ? hits.join(' ') : '');
        if (['/events/e1/seating', '/events/e1/guests', '/app'].includes(path)) await p.screenshot({ path: join(SHOTS, `buddy-${path.split('/').pop()}-${tag}.png`) });
      }
      await p.goto(server.base + '/events/e1/seating');
      await p.locator('[data-help-buddy]').waitFor(); await p.waitForTimeout(600); await closeTour(p);
      // With access (this customer has it) the tour is inside the conversation.
      await p.getByRole('button', { name: 'עזרה ותמיכה' }).click();
      const chat = p.getByTestId('support-bot');
      await chat.waitFor();
      ok(/היי, כאן מיקה[\s\S]*מיקה היא עוזרת דיגיטלית\./.test(await chat.innerText()), 'a press opens the conversation; the bot says who it is');
      await chat.getByRole('button', { name: 'סיור במסך' }).click();
      ok(await p.getByRole('button', { name: 'דלגו על ההסבר' }).first().waitFor({ timeout: 5000 }).then(() => true, () => false), 'סיור במסך opens the tour');
      await closeTour(p, 5000);
      // מדריך שימוש
      await p.getByRole('button', { name: 'עזרה ותמיכה' }).click();
      await p.getByTestId('support-bot').getByRole('link', { name: 'מדריך שימוש' }).click();
      await p.waitForURL(/\/help$/);
      await p.getByRole('link', { name: 'פנייה לתמיכה' }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(/שלחו\s*פנייה לתמיכה/.test(await p.locator('main').innerText()) && !/ספרו לנו/.test(await p.locator('main').innerText()), 'the guide: "פנייה לתמיכה", never "ספרו לנו"');
      await ctx.close();
    }

    console.log(`\n── customer: the character without access to the assistant @ ${vp}`);
    {
      const { ctx, p, errs } = await context(vp, { access: false });
      await p.goto(server.base + '/events/e1/guests');
      await p.locator('[data-help-buddy]').waitFor(); await p.waitForTimeout(600); await closeTour(p);
      await p.getByRole('button', { name: 'עזרה ותמיכה' }).click();
      const menu = p.getByRole('menu', { name: 'עזרה ותמיכה' });
      await menu.waitFor();
      const items = await menu.getByRole('menuitem').allInnerTexts();
      ok(JSON.stringify(items) === JSON.stringify(['פנייה לתמיכה', 'מדריך שימוש', 'סיור במסך הזה']), 'support first, the guide, the tour — no chat', JSON.stringify(items));
      ok((await insideViewport(p, '[role="menu"]')) === 'inside', 'the menu is inside the screen', await insideViewport(p, '[role="menu"]'));
      await p.screenshot({ path: join(SHOTS, `menu-${tag}.png`) });
      await pageChecks(p, 'the menu', '[data-help-buddy]', errs, { touch });
      await p.keyboard.press('Escape');
      ok(await p.getByRole('menu').count() === 0 && await p.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'דברו איתי — עזרה ותמיכה', 'Escape closes it, focus back on the character');
      await ctx.close();
    }

    console.log(`\n── customer: the assistant and the hand-off @ ${vp}`);
    {
      const { ctx, p, wire, errs } = await context(vp);
      await p.goto(server.base + '/events/e1/seating');
      await p.getByRole('button', { name: 'עזרה ותמיכה' }).waitFor();
      await p.waitForTimeout(600);
      await closeTour(p);
      await p.getByRole('button', { name: 'עזרה ותמיכה' }).click();
      const panel = p.getByTestId('support-bot');
      await panel.waitFor();
      await p.getByRole('textbox', { name: 'ההודעה שלכם' }).fill('למה השולחנות נעלמו?');
      await panel.getByRole('button', { name: 'שליחה' }).click();
      await panel.getByText('את זה אנחנו לא יודעים לענות כאן', { exact: false }).waitFor();
      const asked = wire.find((w) => w.fn === 'support-bot');
      ok(asked && asked.body.screen === 'הושבה' && asked.body.messages.length === 1 && asked.body.messages[0].text === 'למה השולחנות נעלמו?' && /^Bearer /.test(asked.auth),
        'support-bot got the question, the screen and the session\'s JWT', JSON.stringify({ ...asked, auth: asked?.auth?.slice(0, 7) }));
      ok((await insideViewport(p, '[data-testid="support-bot"]')) === 'inside', 'the panel is inside the screen', await insideViewport(p, '[data-testid="support-bot"]'));
      await p.screenshot({ path: join(SHOTS, `bot-${tag}.png`) });
      await pageChecks(p, 'the assistant', '[data-testid="support-bot"]', errs, { touch });
      ok(await p.evaluate(() => { const l = document.querySelector('[data-testid="support-bot"] [role="log"]'); return l.scrollWidth <= l.clientWidth + 1; }), 'nothing sideways inside the chat');
      await panel.getByRole('button', { name: 'להעביר לצוות' }).click();
      const confirm = p.getByTestId('handoff-confirm');
      ok((await confirm.innerText()).includes('החתונה של משפחת אלכסנדרוביץ׳-רוזנבלום'), 'the hand-off says the event goes with it');
      await pageChecks(p, 'the hand-off', '[data-testid="handoff-confirm"]', errs, { touch });
      await panel.getByRole('button', { name: 'שליחה לצוות' }).click();
      await panel.getByRole('status').waitFor();
      const rep = wire.find((w) => w.fn === 'report-problem')?.body;
      ok(rep && rep.event_id === CLOUD && rep.kind === 'other' && rep.message.includes('הלקוח: למה השולחנות נעלמו?') && rep.message.includes('העוזר: את זה אנחנו לא יודעים') && /seating/.test(rep.route),
        'the hand-off created a report with the event and the conversation', JSON.stringify(rep).slice(0, 260));
      ok(/שלחנו לצוות/.test(await panel.getByRole('status').innerText()), '"שלחנו לצוות" shown');
      await pageChecks(p, 'the receipt', '[data-testid="support-bot"]', errs, { touch });
      await panel.getByRole('button', { name: 'סגירה' }).click();
      await p.getByTestId('support-bot').waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
      ok(await p.getByTestId('support-bot').count() === 0, 'the panel closes');
      // Another screen, a reload: the conversation is where it was.
      await p.goto(server.base + '/events/e1/guests');
      await p.locator('[data-help-buddy]').waitFor(); await p.waitForTimeout(600); await closeTour(p);
      await p.getByRole('button', { name: 'עזרה ותמיכה' }).click();
      await panel.waitFor();
      ok((await panel.innerText()).includes('למה השולחנות נעלמו?'), 'on another screen, after a reload: the history is there');
      await p.screenshot({ path: join(SHOTS, `history-${tag}.png`) });
      await ctx.close();
    }

    console.log(`\n── customer: the account screen @ ${vp}`);
    {
      const { ctx, p, errs } = await context(vp);
      await p.goto(server.base + '/account');
      const link = p.getByRole('link', { name: 'פנייה לתמיכה' });
      await link.waitFor();
      ok(!(await p.evaluate(() => /שלחו משוב|דווחו על בעיה/.test(document.body.innerText))), 'the old words are gone');
      await link.click();
      await p.waitForURL(/\/feedback$/);
      await p.locator('h1', { hasText: 'פנייה לתמיכה' }).waitFor({ timeout: 5000 }).catch(() => {});
      ok((await p.locator('h1').first().innerText()) === 'פנייה לתמיכה', '/feedback is "פנייה לתמיכה"');
      ok(errs.length === 0, 'no console errors', errs.join(' | '));
      await ctx.close();
    }

    console.log(`\n── visitor: leads @ ${vp}`);
    for (const lead of ['ok', 'notDeployed']) {
      const { ctx, p, wire, errs } = await context(vp, { signedIn: false, lead });
      await p.goto(server.base + '/feedback');
      ok((await p.locator('h1').innerText()) === 'פנייה לתמיכה', `/feedback (${lead}): "פנייה לתמיכה"`);
      await p.getByLabel('מה קרה?').fill('מתכננים חתונה ל־400 איש, אפשר לדבר?');
      await p.getByLabel('איך לחזור אליכם? (לא חובה)').fill('michal@example.com');
      await pageChecks(p, `the form (${lead})`, 'main', errs, { touch });
      await p.getByRole('button', { name: 'שליחה' }).click();
      const st = await p.getByRole('status').innerText();
      const sent = wire.find((w) => w.fn === 'submit-lead')?.body;
      ok(sent && sent.source === 'form' && sent.contact === 'michal@example.com' && sent.context?.route === '/feedback', `(${lead}) submit-lead got a form lead`, JSON.stringify(sent));
      ok(!wire.some((w) => w.rpc === 'submit_feedback'), `(${lead}) not feedback`);
      if (lead === 'notDeployed') ok(wire.some((w) => w.rpc === 'submit_lead' && w.args?.p_source === 'form'), '404 → the submit_lead RPC stored it');
      ok(/נחזור אליכם/.test(st), `(${lead}) "נחזור אליכם"`, st.replace(/\n/g, ' '));
      await ctx.close();
    }
    {
      // Review of 30.12 #7: a contact that is neither an address nor a phone
      // is not a lead — saved as anonymous feedback, the text kept.
      const { ctx, p, wire, errs } = await context(vp, { signedIn: false, lead: 'ok' });
      await p.goto(server.base + '/feedback');
      await p.getByLabel('מה קרה?').fill('שאלה קטנה');
      await p.getByLabel('איך לחזור אליכם? (לא חובה)').fill('בבית');
      await p.getByRole('button', { name: 'שליחה' }).click();
      const st = await p.getByRole('status').innerText();
      const fb = wire.find((w) => w.rpc === 'submit_feedback')?.args;
      ok(!wire.some((w) => w.fn === 'submit-lead' || w.rpc === 'submit_lead'), '"בבית" is not sent as a lead');
      ok(fb && fb.p_contact === 'בבית' && fb.p_message === 'שאלה קטנה', '…it is saved as feedback, the contact kept as text', JSON.stringify(fb));
      ok(/השאירו בפעם הבאה מייל או מספר טלפון/.test(st), '…and the page asks for an email or a phone next time', st.replace(/\n/g, ' '));
      ok(errs.length === 0, 'no console errors (feedback fallback)', errs.join(' | '));
      await ctx.close();
    }
    {
      const { ctx, p, wire, errs } = await context(vp, { signedIn: false });
      await p.goto(server.base + '/pricing');
      await p.getByRole('button', { name: 'לשיחה עם מיקה ←' }).first().click();
      ok(await p.getByRole('button', { name: 'עזרה ותמיכה' }).count() === 0, 'no "?" menu on a public page');
      const dlg = p.locator('dialog[open]');
      await dlg.getByRole('textbox', { name: 'ההודעה שלכם' }).fill('יש הנחה?');
      await dlg.getByRole('button', { name: 'שליחה', exact: true }).click();
      await dlg.getByRole('button', { name: 'רוצים שנחזור אליכם בטלפון?' }).click();
      const form = dlg.getByTestId('callback-form');
      await form.getByLabel('מספר טלפון').fill('052-7654321');
      ok(await form.getByRole('button', { name: 'שנחזור אליכם' }).isDisabled(), 'the call back is off until the consent box is ticked');
      await form.getByRole('checkbox').check();
      await pageChecks(p, 'the call back', '[data-testid="callback-form"]', errs, { touch });
      await p.screenshot({ path: join(SHOTS, `callback-${tag}.png`) });
      await form.getByRole('button', { name: 'שנחזור אליכם' }).click();
      await dlg.getByRole('status').waitFor();
      const sent = wire.find((w) => w.fn === 'submit-lead')?.body;
      ok(sent && sent.source === 'bot' && sent.consent === true && sent.contact === '052-7654321' && /אתם: יש הנחה\?/.test(sent.context?.transcript || ''),
        'submit-lead got a bot lead: phone, consent, the chat', JSON.stringify(sent));
      ok(!JSON.stringify(wire.filter((w) => w.fn === 'package-advisor')).includes('052-7654321'), 'the phone never went to the chat\'s model');
      ok(errs.length === 0, 'no console errors', errs.join(' | '));
      await ctx.close();
    }
  }));
} finally {
  await server.stop();
}
if (process.env.SL_ONLY === 'beside') { await browser.close(); console.log(fails ? `\n${fails} of ${total} FAILED — ${SHOTS}` : `\nall ${total} passed — ${SHOTS}`); process.exit(fails ? 1 : 0); }

// ═════════════════════════════════════════════════════════════════════════════
// admin
// ═════════════════════════════════════════════════════════════════════════════
buildAdmin({ out: ADMIN_OUT, reuse: !!process.env.SL_ADMIN_REUSE });
const admin = await serveAdmin(ADMIN_OUT, siteHeaders());
const openPage = makeOpenPage(admin.base);
const ready = async (page, path) => { await page.goto(admin.base + path); await page.locator('h1').first().waitFor(); await page.waitForLoadState('networkidle'); };
try {
  for (const [vp, opts] of [['iPhone 13', { device: 'iPhone 13' }], ['1440×900', { viewport: { width: 1440, height: 900 } }]]) {
    console.log(`\n── admin: לידים @ ${vp}`);
    const touch = vp === 'iPhone 13';
    const { page, context: ctx, log, state } = await openPage(browser, opts);
    const errs = log.console;
    await ready(page, '/admin/leads');
    await page.getByTestId('lead-item').first().waitFor();
    ok((await page.locator('h1').first().innerText()).includes('לידים'), 'the screen is "לידים"');
    const cards = await page.getByTestId('lead-item').allInnerTexts();
    ok(cards.length === 3 && cards.some(t => t.includes('טופס באתר') && t.includes('michal.l@example.com')) && cards.some(t => t.includes('בוט החבילות') && t.includes('אישרו שנחזור אליהם'))
      && cards.some(t => t.includes('נרשמו ולא סיימו') && t.includes('יש אורחים, לא רכשו חבילה')), 'the three sources, each with what it asked / where it stopped', cards.map(t => t.split('\n')[0]).join(' · '));
    ok(/חדשים: 2 · בטיפול: 1 · נסגרו: 0 · לא רלוונטיים: 0/.test(await page.getByTestId('lead-summary').innerText()), 'the summary counts');
    ok(/Resend/.test(await page.getByTestId('lead-item').first().innerText()), 'a lead whose mail was skipped says why');
    // The checks before the screenshot: a full-page shot resizes the page.
    await pageChecks(page, 'leads', 'main [data-testid="lead-item"], main [data-testid="lead-summary"]', errs, { touch });
    await page.screenshot({ path: join(SHOTS, `admin-leads-${vp.replace(/\W/g, '')}.png`), fullPage: true });
    const form = page.getByTestId('lead-item').filter({ hasText: 'michal.l@example.com' });
    await form.getByRole('button', { name: 'בטיפול' }).click();
    await page.getByTestId('lead-summary').filter({ hasText: 'בטיפול: 2' }).waitFor();
    ok(state.leadStatus['1ead0000-0000-4000-8000-000000000001'] === 'in_progress', 'בטיפול is saved (fixture state read back)');
    await page.getByRole('combobox', { name: 'מקור' }).selectOption('bot');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="lead-item"]').length === 1, null, { timeout: 5000 }).catch(() => {});
    const botOnly = await page.getByTestId('lead-item').allInnerTexts();
    ok(botOnly.length === 1 && botOnly[0].includes('בוט החבילות') && log.rpc.some(r => r.name === 'admin_list_leads' && r.args?.p_source === 'bot'), 'the source filter asks for p_source bot and shows only it',
      `${botOnly.length} cards · ${JSON.stringify(log.rpc.filter(r => r.name === 'admin_list_leads').map(r => r.args))}`);
    // On a phone the nav is behind the menu button; the link is in the page either way.
    if (!touch) ok(await page.locator('a[href="/admin/leads"]').count() >= 1, 'the nav has "לידים"', String(await page.locator('a[href="/admin/leads"]').count()));
    ok(log.unmocked.length === 0, 'every RPC the screen called has a fixture', log.unmocked.join(', '));
    await ctx.close();
  }
} finally {
  await admin.close?.();
  await browser.close();
}

console.log(fails ? `\n${fails} of ${total} FAILED` : `\nall ${total} passed`);
console.log(`screenshots: ${SHOTS}`);
process.exit(fails ? 1 : 0);
