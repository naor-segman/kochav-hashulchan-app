// Decisions 13b–13c (owner 29–30.12) — a paid event cannot be deleted by the
// customer, in a real browser, on an iPhone 13 and at 1440×900. Built with
// VITE_SUPABASE_URL pointed at a host this harness answers itself (the
// qa/eventHistory195.mjs way).
//
//   paid     the dashboard shows a lock where the delete was; tapping it says
//            why, links the refund policy and support, "הבנתי" closes it, and
//            NO delete is sent; the event is still in localStorage
//   free     delete → the bin dialog (no package line) → "אירועים שנמחקו (1)"
//   refused  the purchases have not reached this device (the list says free)
//            and the server refuses the DELETE as 20261230100100 does: the
//            event comes straight back, the server's Hebrew reason is shown,
//            and the delete is not kept to be re-sent
//   legal    /terms, /refunds, /privacy carry the new lines
//   each: no sideways scroll (RTL way), 44px targets hit at their centre,
//   text contrast on its own ground, no class="undefined", no page errors
//
//   node qa/paidEventLock195.mjs            (PL_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount } from './lib/seed.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.PL_PORT || 5871);
const SUPA = 'http://127.0.0.1:5879';     // never served — every request to it is answered below

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const OUT = process.env.PL_OUT || mkdtempSync(join(tmpdir(), 'paidlock-'));
if (!process.env.PL_OUT) {
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit',
    env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' },
  });
}
const server = await startPreview(PORT, ROOT, ['--outDir', OUT]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

const VIEWPORTS = {
  'iPhone 13': { ...devices['iPhone 13'] },
  '1440×900': { viewport: { width: 1440, height: 900 } },
};
const hscroll = (p) => p.evaluate(() => {
  window.scrollTo({ left: -1e5, behavior: 'instant' });
  const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x;
});
/* 44px on a touch screen. The small icon buttons (the card's ×/lock, the
   dialog's ×) are drawn small and reach 44px through a ::after hit area under
   (pointer: coarse) — measured here as the larger of the box and its ::after.
   With a mouse (1440×900) the size rule does not apply; "hit at its centre"
   still does. */
const tappable = (p, sel) => p.evaluate((sel) => {
  const bad = [];
  const coarse = matchMedia('(pointer: coarse)').matches;
  for (const b of document.querySelectorAll(sel)) {
    b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!(hit && (hit === b || b.contains(hit)))) bad.push('covered: ' + (b.textContent.trim() || b.getAttribute('aria-label')));
    if (!coarse) continue;
    const a = getComputedStyle(b, '::after');
    const w = Math.max(r.width, a.content !== 'none' ? parseFloat(a.width) || 0 : 0);
    const h = Math.max(r.height, a.content !== 'none' ? parseFloat(a.height) || 0 : 0);
    if (h < 44 || w < 44) bad.push(`${b.textContent.trim() || b.getAttribute('aria-label')} ${Math.round(w)}×${Math.round(h)}`);
  }
  return bad;
}, sel);
const contrasts = (p, sel) => p.evaluate((sel) => {
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ground = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; } return [255, 255, 255]; };
  const out = [];
  for (const el of document.querySelectorAll(`${sel} *`)) {
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const a = lum(rgb(getComputedStyle(el).color)), b = lum(ground(el));
    out.push({ t: el.textContent.trim().slice(0, 30), r: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) });
  }
  return out;
}, sel);
const lowContrast = (list) => list.filter(c => c.r < 4.5).map(c => `${c.t} ${c.r.toFixed(2)}`);
const undefinedClasses = (p) => p.evaluate(() => document.querySelectorAll('[class*="undefined"]').length);

const HINT = 'לאירוע הזה נרכשה חבילה, ולכן אי אפשר למחוק אותו. אפשר לשנות בו הכל. רוצים לבטל את העסקה? כתבו לנו, ונטפל בזה לפי מדיניות הביטול.';
const mkEv = () => ({
  id: 'e1', cloudId: 'CLOUD-1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', venue: 'אולם ראשון',
  guests: [{ id: 'g1', name: 'אורח', count: 1, rsvp: 'pending' }], tables: [{ id: 't1', name: 'שולחן 1', capacity: 10, shape: 'round' }],
  seating: {}, constraints: [], createdAt: 1700000000000, updatedAt: 1700000000000, version: 4, syncedVersion: 4,
});
const row = () => {
  const ev = mkEv();
  return { id: 'CLOUD-1', user_id: 'u-host', name: ev.name, type: ev.type, date: ev.date, venue: ev.venue, version: 4,
    guest_count: 1, table_count: 1, seated_pct: 0, created_at: new Date(1700000000000).toISOString(),
    updated_at: new Date(1700000000000).toISOString(), payload: { ...ev, localId: 'e1', version: 4 } };
};

/* `paid` — what the purchases list says; `serverLocked` — what the server
   enforces (20261230100100). They differ in "refused". */
async function open(vp, path, { paid, serverLocked }) {
  const st = { deleted: null, wire: [] };
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  await ctx.route(SUPA + '/**', async r => {
    const req = r.request(); const u = new URL(req.url());
    const j = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    const method = req.method();
    if (u.pathname.startsWith('/auth/v1/user')) return j({ id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} });
    if (u.pathname === '/rest/v1/subscriptions') {
      return j(paid ? [{ plan: 'pro', event_id: 'CLOUD-1', status: 'active', expires_at: null, started_at: '2026-12-01T10:00:00Z', is_manually_managed: false }] : []);
    }
    if (u.pathname === '/rest/v1/events') {
      const live = st.deleted ? [] : [row()];
      if (method === 'GET') return (req.headers()['accept'] || '').includes('vnd.pgrst.object') ? (live[0] ? j(live[0]) : j(null)) : j(live);
      if (method === 'PATCH') return j([{ version: 5 }]);
      if (method === 'DELETE') {
        st.wire.push('DELETE events');
        if (serverLocked) {
          // What PostgREST answers when the trigger raises (P0001 → 400).
          return j({ code: 'P0001', details: null, hint: HINT, message: 'paid_event_locked: an event with a live package is not deleted by the customer' }, 400);
        }
        st.deleted = { id: 'CLOUD-1', local_id: 'e1', name: mkEv().name, type: 'חתונה', date: '2027-06-01', guest_count: 1, table_count: 1,
          deleted_at: new Date().toISOString(), purge_at: new Date(Date.now() + 30 * 864e5).toISOString() };
        return r.fulfill({ status: 204, body: '' });
      }
    }
    const rpcName = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpcName) {
      st.wire.push(`RPC ${rpcName}`);
      if (rpcName === 'my_deleted_events') return j(st.deleted ? [st.deleted] : []);
      if (rpcName === 'shared_event_plans') return j([]);
      return j(null);
    }
    return j(method === 'GET' ? [] : {});
  });
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|WebSocket connection to 'ws:\/\/127\.0\.0\.1:5879/.test(m.text())) errs.push(m.text()); });
  // Seeded before the app's first script runs, once per tab: a seed written
  // into a running signed-out page raced its own store write (seen once at
  // 1440×900 — assertSeedHeld caught it).
  await p.addInitScript((ev) => {
    if (sessionStorage.getItem('qa-seeded')) return;
    sessionStorage.setItem('qa-seeded', '1');
    const year = Math.floor(Date.now() / 1000) + 31536000;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
      user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} } }));
    localStorage.setItem('kochav_hashulchan_v1::u_u-host', JSON.stringify({ events: [ev], activeEventId: 'e1' }));
  }, mkEv());
  await p.goto(server.base + path);
  await waitForMount(p);
  return { ctx, p, errs, st };
}
const stored = (p) => p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host') || '{}');
  return (s.events || []).find(e => e.id === 'e1') || null;
});
const pending = (p) => p.evaluate(() => localStorage.getItem('kh_pending_event_deletes:u-host'));

try {
  for (const vp of Object.keys(VIEWPORTS)) {
    // ── paid ─────────────────────────────────────────────────────────────────
    console.log(`\n── אירוע ששולם @ ${vp}`);
    {
      const { ctx, p, errs, st } = await open(vp, '/app', { paid: true, serverLocked: true });
      const lock = p.getByTestId('paid-lock');
      await lock.waitFor({ timeout: 8000 });
      ok(await p.getByRole('button', { name: /^מחקו אירוע: / }).count() === 0, 'no delete button on the paid event');
      ok(/נרכשה לו חבילה/.test(await lock.getAttribute('aria-label')), 'the lock says why to a screen reader', await lock.getAttribute('aria-label'));
      const lb = await tappable(p, '[data-testid="paid-lock"]');
      ok(lb.length === 0, 'the lock is hit at its centre (and 44px on touch)', lb.join(' | '));
      await lock.click();
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      const text = (await dlg.textContent()).replace(/\s+/g, ' ');
      ok(/לאירוע הזה נרכשה חבילה, ולכן אי אפשר למחוק אותו/.test(text) && /אפשר לשנות בו הכל/.test(text) && /מדיניות הביטול/.test(text),
        'the explanation, the edit line and the refund policy', text.slice(0, 160));
      const refunds = dlg.locator('a[href="/refunds"]');
      const mail = dlg.locator('a[href*="subject="]');
      ok(await refunds.count() === 1 && await mail.count() === 1, 'links: the refund policy and a mail to support');
      ok(/^mailto:plansupport@/.test(await mail.getAttribute('href') || ''), 'the mail goes to support', (await mail.getAttribute('href') || '').slice(0, 60));
      const db = await tappable(p, '[role="alertdialog"] button');
      ok(db.length === 0, 'the dialog\'s buttons are hit at their centre (and 44px on touch)', db.join(' | '));
      const low = lowContrast(await contrasts(p, '[role="alertdialog"]'));
      ok(low.length === 0, 'text contrast ≥ 4.5 on its own ground (links included)', low.slice(0, 4).join(' | '));
      ok(await dlg.getByRole('button').count() === 2, 'one way out ("הבנתי") besides the ×');
      ok(await hscroll(p) === 0, 'no sideways scroll with the dialog open');
      await dlg.getByRole('button', { name: 'הבנתי' }).click();
      await p.waitForTimeout(400);
      ok(await p.getByRole('alertdialog').count() === 0, '"הבנתי" closes it');
      ok(!st.wire.includes('DELETE events'), 'no DELETE was sent');
      ok((await stored(p))?.cloudId === 'CLOUD-1', 'the event is still in localStorage');
      await lock.click();
      await p.getByRole('alertdialog').locator('a[href="/refunds"]').click();
      await p.waitForURL(/\/refunds$/, { timeout: 6000 });
      const sec = await p.waitForFunction(() => /רוצים למחוק אירוע ששולם/.test(document.body.textContent), null, { timeout: 6000 }).then(() => true, () => false);
      ok(sec, 'the link opens the refund policy, with the new section');
      ok(await undefinedClasses(p) === 0, 'no class="undefined"');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── free ─────────────────────────────────────────────────────────────────
    console.log(`\n── אירוע חינמי @ ${vp}`);
    {
      const { ctx, p, errs, st } = await open(vp, '/app', { paid: false, serverLocked: false });
      const del = p.getByRole('button', { name: /^מחקו אירוע: / });
      await del.waitFor({ timeout: 8000 });
      ok(await p.getByTestId('paid-lock').count() === 0, 'no lock on a free event');
      await del.click();
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      const text = await dlg.textContent();
      ok(/אירועים שנמחקו/.test(text) && /30 יום/.test(text) && !/חבילה/.test(text), 'the bin dialog, no package line', text.replace(/\s+/g, ' ').slice(0, 160));
      await dlg.getByRole('button', { name: 'מחקו', exact: true }).click();
      await p.waitForTimeout(500);
      ok(st.wire.includes('DELETE events') && st.deleted, 'the delete reached the server');
      const toggle = p.getByRole('button', { name: /אירועים שנמחקו \(1\)/ });
      await toggle.waitFor({ timeout: 8000 });
      ok(true, '"אירועים שנמחקו (1)" appears under the list');
      ok(await hscroll(p) === 0, 'no sideways scroll');
      ok(await undefinedClasses(p) === 0, 'no class="undefined"');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── refused ──────────────────────────────────────────────────────────────
    console.log(`\n── השרת מסרב (הרכישה עוד לא הגיעה למכשיר) @ ${vp}`);
    {
      const { ctx, p, errs, st } = await open(vp, '/app', { paid: false, serverLocked: true });
      const del = p.getByRole('button', { name: /^מחקו אירוע: / });
      await del.waitFor({ timeout: 8000 });
      await del.click();
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      await dlg.getByRole('button', { name: 'מחקו', exact: true }).click();
      await p.waitForFunction((h) => document.body.textContent.includes(h.slice(0, 40)), HINT, { timeout: 6000 }).catch(() => {});
      ok(st.wire.includes('DELETE events'), 'the DELETE went out');
      ok((await p.textContent('body')).includes('לאירוע הזה נרכשה חבילה, ולכן אי אפשר למחוק אותו'), 'the server\'s reason is shown');
      ok(await p.getByRole('button', { name: /^מחקו אירוע: החתונה/ }).count() === 1, 'the event is back on the list');
      ok((await stored(p))?.cloudId === 'CLOUD-1', 'and in localStorage');
      ok(!(await pending(p) || '').includes('CLOUD-1'), 'the delete is not kept to be re-sent', String(await pending(p)));
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── legal ────────────────────────────────────────────────────────────────
    console.log(`\n── המסמכים @ ${vp}`);
    for (const [path, want] of [['/terms', /אירוע שנרכשה לו חבילה לא נמחק מתוך האפליקציה/], ['/refunds', /רוצים למחוק אירוע ששולם/],
      ['/privacy', /בעלי האירוע יכולים להוסיף מנהל נוסף אחד/]]) {
      const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL' });
      await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
      const p = await ctx.newPage();
      const errs = [];
      p.on('pageerror', e => errs.push(e.message));
      await p.goto(server.base + path);
      await waitForMount(p);
      await p.waitForSelector('main', { timeout: 6000 });
      const body = (await p.textContent('main')).replace(/\s+/g, ' ');
      ok(want.test(body) && /עודכן לאחרונה: 3[01] בדצמבר 2026/.test(body), `${path}: the new line and the 30.12 date`);
      ok(await hscroll(p) === 0, `${path}: no sideways scroll`);
      const low = lowContrast(await contrasts(p, 'main'));
      ok(low.length === 0, `${path}: text contrast ≥ 4.5`, low.slice(0, 3).join(' | '));
      ok(await undefinedClasses(p) === 0 && errs.length === 0, `${path}: no class="undefined", no page errors`, errs.join(' | '));
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
