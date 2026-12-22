// 195.7a — the event's earlier versions and the recycle bin, in a real
// browser, on an iPhone 13 and at 1440×900. Built with VITE_SUPABASE_URL
// pointed at a host this harness answers itself (the qa/dailySummary166.mjs
// way), with a small STATEFUL server: the events row honours the version
// predicate the way PostgREST + the monotone trigger do, so a stale save is
// refused exactly as in production.
//
//   history  /events/e1/history: the list read from the server, the restore
//            through the confirm dialog, the restored copy read back out of
//            localStorage, and NO save sent after it
//   stale    the admin restores while this device edits the venue: the save
//            goes out on the old base, is refused, and the restored copy wins
//            on the device and stays on the server
//   bin      the dashboard: delete → "אירועים שנמחקו (1)" → "החזירו" → back on
//            the list and in localStorage
//   each: no sideways scroll (RTL way), 44px targets hit at their centre,
//   text contrast on its own ground, no class="undefined", no page errors
//
//   node qa/eventHistory195.mjs            (EH_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.EH_PORT || 5861);
const SUPA = 'http://127.0.0.1:5869';     // never served — every request to it is answered below

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const OUT = process.env.EH_OUT || mkdtempSync(join(tmpdir(), 'eventhistory-'));
if (!process.env.EH_OUT) {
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
const tappable = (p, sel) => p.evaluate((sel) => {
  const bad = [];
  for (const b of document.querySelectorAll(`${sel} button`)) {
    b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!(hit && (hit === b || b.contains(hit)))) bad.push('covered: ' + (b.textContent.trim() || b.getAttribute('aria-label')));
    if (r.height < 44 || r.width < 44) bad.push(`${b.textContent.trim() || b.getAttribute('aria-label')} ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  return bad;
}, sel);
/** Every text element in `sel`: contrast of its colour on the nearest painted ground. */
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

// ── the event and the fake server ────────────────────────────────────────────
const TOKENS = { rsvp: 'rsvp-tok-1', invite: 'inv-tok-1', gift: 'gift-tok-1', album: 'alb-tok-1', hostess: 'hos-tok-1', collab: 'col-tok-1' };
const guests = (n) => Array.from({ length: n }, (_, i) => ({ id: 'g' + (i + 1), name: 'אורח ' + (i + 1), count: 1, side: 'bride', rsvp: 'pending' }));
const mkEv = (n = 3) => ({
  id: 'e1', cloudId: 'CLOUD-1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', venue: 'אולם ראשון',
  guests: guests(n), tables: [{ id: 't1', name: 'שולחן 1', capacity: 10, shape: 'round' }], seating: {}, constraints: [],
  tokens: { ...TOKENS }, createdAt: 1700000000000, updatedAt: 1700000000000, version: 4, syncedVersion: 4,
});
const toRow = (payload, version, extra = {}) => ({
  id: 'CLOUD-1', user_id: 'u-host', name: payload.name, type: payload.type, date: payload.date, venue: payload.venue ?? null, version,
  guest_count: (payload.guests || []).length, table_count: (payload.tables || []).length, seated_pct: 0,
  rsvp_token: TOKENS.rsvp, invite_token: TOKENS.invite, gift_token: TOKENS.gift, hostess_token: TOKENS.hostess, collab_token: TOKENS.collab,
  created_at: new Date(1700000000000).toISOString(), updated_at: new Date(payload.updatedAt || 1700000000000).toISOString(),
  payload: { ...payload, localId: 'e1', version }, ...extra,
});
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();

function makeServer() {
  const st = {
    row: toRow(mkEv(3), 4), deleted: null, wire: [], nextVersionId: 800,
    versions: [
      { id: 702, created_at: hoursAgo(1), reason: 'deletion', actor: 'system', guest_count: 5, guest_rows: 5, table_count: 1, seated_rows: 0, payload: { ...mkEv(5), localId: 'e1' } },
      { id: 701, created_at: hoursAgo(26), reason: 'auto', actor: 'system', guest_count: 4, guest_rows: 4, table_count: 1, seated_rows: 0, payload: { ...mkEv(4), localId: 'e1' } },
    ],
  };
  st.restore = (v, actor) => {
    const now = Date.now();
    st.versions.unshift({ id: st.nextVersionId++, created_at: new Date().toISOString(), reason: 'before_restore', actor, guest_count: st.row.guest_count,
      guest_rows: (st.row.payload.guests || []).length, table_count: st.row.table_count, seated_rows: 0, payload: st.row.payload });
    const version = st.row.version + 1;
    st.row = toRow({ ...v.payload, tokens: st.row.payload.tokens, restoredAt: now, updatedAt: now }, version);
    return { event_id: 'CLOUD-1', version, restored_at: now };
  };
  return st;
}

async function open(vp, path, st) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  await ctx.route(SUPA + '/**', async r => {
    const req = r.request(); const u = new URL(req.url());
    const j = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    const method = req.method();
    if (u.pathname.startsWith('/auth/v1/user')) return j({ id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} });
    if (u.pathname === '/rest/v1/events') {
      const live = st.row && !st.deleted ? [st.row] : [];
      if (method === 'GET') {
        st.wire.push('GET events');
        return (req.headers()['accept'] || '').includes('vnd.pgrst.object') ? (live[0] ? j(live[0]) : j(null)) : j(live);
      }
      if (method === 'PATCH') {
        const base = (u.searchParams.get('version') || '').replace(/^eq\./, '');
        const body = JSON.parse(req.postData() || '{}');
        st.wire.push(`PATCH base=${base} guests=${(body.payload?.guests || []).length} venue=${body.venue}`);
        if (!live[0] || (base && Number(base) !== st.row.version)) return j([]);
        const version = Math.max(Number(body.version) || 0, st.row.version + 1);
        st.row = { ...st.row, ...body, id: 'CLOUD-1', version, payload: { ...body.payload } };
        return j([{ version }]);
      }
      if (method === 'DELETE') {
        st.wire.push('DELETE events');
        if (live[0]) st.deleted = { id: 'CLOUD-1', local_id: 'e1', name: st.row.name, type: st.row.type, date: st.row.date,
          guest_count: st.row.guest_count, table_count: st.row.table_count, deleted_at: new Date().toISOString(),
          purge_at: new Date(Date.now() + 30 * 864e5).toISOString() };
        return r.fulfill({ status: 204, body: '' });
      }
    }
    if (u.pathname === '/rest/v1/event_versions') {
      st.wire.push('GET versions');
      return j(st.deleted ? [] : st.versions.map(({ payload, ...v }) => v));
    }
    const rpcName = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpcName) {
      const args = JSON.parse(req.postData() || '{}');
      st.wire.push(`RPC ${rpcName}`);
      if (rpcName === 'restore_event_version') {
        const v = st.versions.find(x => x.id === args.p_version);
        if (!v) return j({ code: 'P0002', message: 'not found' }, 404);
        return j(st.restore(v, 'owner'));
      }
      if (rpcName === 'my_deleted_events') return j(st.deleted ? [st.deleted] : []);
      if (rpcName === 'restore_deleted_event') {
        if (!st.deleted) return j({ code: 'P0002', message: 'not found' }, 404);
        st.deleted = null;
        st.row = { ...st.row, version: st.row.version + 1 };
        return j({ event_id: 'CLOUD-1', local_id: 'e1' });
      }
      return j(null);
    }
    return j(method === 'GET' ? [] : {});
  });
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  // The realtime socket to the stand-in host has nobody to answer it (the
  // shared table subscribes) — the harness's limit, not the page's.
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|WebSocket connection to 'ws:\/\/127\.0\.0\.1:5869/.test(m.text())) errs.push(m.text()); });
  await p.goto(server.base + '/app');
  await waitForMount(p);
  await p.evaluate((ev) => {
    const year = Math.floor(Date.now() / 1000) + 31536000;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
      user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} } }));
    localStorage.setItem('kochav_hashulchan_v1::u_u-host', JSON.stringify({ events: [ev], activeEventId: 'e1' }));
  }, mkEv(3));
  await assertSeedHeld(p, ['kochav_hashulchan_v1::u_u-host']);
  await p.goto(server.base + path);
  await waitForMount(p);
  return { ctx, p, errs };
}
const stored = (p) => p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host') || '{}');
  return (s.events || []).find(e => e.id === 'e1') || null;
});

try {
  for (const vp of Object.keys(VIEWPORTS)) {
    // ── history ──────────────────────────────────────────────────────────────
    console.log(`\n── גרסאות קודמות @ ${vp}`);
    {
      const st = makeServer();
      const { ctx, p, errs } = await open(vp, '/events/e1/history', st);
      await p.waitForSelector('[data-testid="version-list"] li', { timeout: 8000 });
      const rows = await p.$$eval('[data-testid="version-list"] li', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
      ok(rows.length === 2 && /לפני מחיקה · 5 רשומות · שולחן אחד/.test(rows[0]) && /שמירה אוטומטית · 4 רשומות/.test(rows[1]),
        'the server\'s two versions, newest first, in words', JSON.stringify(rows));
      ok(/\d{2}\.\d{2}\.\d{4} · \d{2}:\d{2}/.test(rows[0]), 'a local date and time on each', rows[0].slice(0, 30));
      const now = await p.textContent('main');
      ok(/אורח שנמחק — אפשר להחזיר מגרסה קודמת/.test(now) && /עכשיו באירוע: 3 רשומות · שולחן אחד/.test(now), 'the guest line and today\'s counts are said');
      ok(await hscroll(p) === 0, 'no sideways scroll');
      const bad = await tappable(p, '[data-testid="version-list"]');
      ok(bad.length === 0, 'every restore button is 44px and hit at its centre', bad.join(' | '));
      const low = lowContrast(await contrasts(p, 'main'));
      ok(low.length === 0, 'text contrast ≥ 4.5 on its own ground', low.slice(0, 4).join(' | '));
      ok(await undefinedClasses(p) === 0, 'no class="undefined"');
      // Restore the 5-guest version.
      await p.locator('[data-testid="version-list"] li').first().getByRole('button', { name: 'שחזור לגרסה הזו' }).click();
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      ok(/5 רשומות · שולחן אחד/.test(await dlg.textContent()), 'the confirm says what comes back');
      const wireBefore = st.wire.length;
      await dlg.getByRole('button', { name: 'שחזור לגרסה הזו' }).click();
      await p.waitForFunction(() => /שוחזר לגרסה/.test(document.body.textContent), null, { timeout: 6000 });
      const ev = await stored(p);
      ok(ev?.guests?.length === 5 && Number.isFinite(ev?.restoredAt) && ev.version === ev.syncedVersion && ev.syncedVersion === st.row.version,
        'the device holds the restored copy, in step with the server', JSON.stringify({ n: ev?.guests?.length, r: ev?.restoredAt, v: ev?.version, s: ev?.syncedVersion, server: st.row.version }));
      await p.waitForTimeout(3000);
      const after = st.wire.slice(wireBefore);
      ok(after.includes('RPC restore_event_version') && !after.some(w => w.startsWith('PATCH')), 'no save was sent after the restore', after.join(', '));
      ok((st.row.payload.guests || []).length === 5, 'the server still holds the restore');
      await p.waitForSelector('[data-testid="version-list"] li:nth-child(3)', { timeout: 6000 });
      ok(/לפני שחזור/.test(await p.textContent('[data-testid="version-list"] li')), 'the list now starts with "לפני שחזור" — the way back');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── a stale save after an admin restore ──────────────────────────────────
    console.log(`\n── a save from an older copy after the admin's restore @ ${vp}`);
    {
      const st = makeServer();
      const { ctx, p, errs } = await open(vp, '/events/e1/setup', st);
      await p.waitForSelector('input[placeholder^="לדוגמה: אולמי"]', { timeout: 8000 });
      await p.waitForTimeout(800);
      st.restore(st.versions.find(v => v.id === 702), 'admin');           // the admin, on the phone with the host
      await p.fill('input[placeholder^="לדוגמה: אולמי"]', 'אולם מהעותק הישן');
      await p.getByRole('button', { name: /שמרו בלבד/ }).click();
      await p.waitForTimeout(4500);
      const ev = await stored(p);
      const patches = st.wire.filter(w => w.startsWith('PATCH'));
      ok(patches.length === 1 && /^PATCH base=4 /.test(patches[0]), 'the save went out on the old base and was refused', patches.join(', '));
      ok(ev?.guests?.length === 5 && ev.venue === 'אולם ראשון' && ev.version === ev.syncedVersion,
        'the device took the restored copy whole', JSON.stringify({ n: ev?.guests?.length, venue: ev?.venue, v: ev?.version, s: ev?.syncedVersion }));
      ok((st.row.payload.guests || []).length === 5 && st.row.payload.venue === 'אולם ראשון', 'the server still holds the restore');
      ok(/שוחזר לגרסה קודמת/.test(await p.textContent('body')), 'the host is told the event was restored');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── the bin ──────────────────────────────────────────────────────────────
    console.log(`\n── אירועים שנמחקו @ ${vp}`);
    {
      const st = makeServer();
      const { ctx, p, errs } = await open(vp, '/app', st);
      const del = p.getByRole('button', { name: /^מחקו אירוע: / });
      await del.waitFor({ timeout: 8000 });
      await del.click();
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      ok(/אירועים שנמחקו/.test(await dlg.textContent()) && /30 יום/.test(await dlg.textContent()), 'the confirm says where it goes and for how long');
      await dlg.getByRole('button', { name: 'מחקו', exact: true }).click();
      await p.waitForTimeout(500);
      ok(st.wire.includes('DELETE events') && st.deleted, 'the delete reached the server');
      const toggle = p.getByRole('button', { name: /אירועים שנמחקו \(1\)/ });
      await toggle.waitFor({ timeout: 8000 });
      ok(true, '"אירועים שנמחקו (1)" appears under the list');
      await toggle.click();
      const panel = '[data-testid="deleted-events"]';
      ok(/החתונה של דנה ויוסי/.test(await p.textContent(panel)) && /יימחק לצמיתות בעוד (29|30) ימים/.test(await p.textContent(panel)),
        'the event, and how long until it is gone', (await p.textContent(panel)).replace(/\s+/g, ' ').slice(0, 140));
      ok(await hscroll(p) === 0, 'no sideways scroll');
      const bad = await tappable(p, panel);
      ok(bad.length === 0, 'the panel\'s buttons are 44px and hit at their centre', bad.join(' | '));
      const low = lowContrast(await contrasts(p, panel));
      ok(low.length === 0, 'text contrast ≥ 4.5 on its own ground', low.slice(0, 4).join(' | '));
      await p.getByRole('button', { name: /^החזירו את האירוע/ }).click();
      await p.waitForFunction(() => /חזר לרשימת האירועים/.test(document.body.textContent), null, { timeout: 6000 });
      ok(await p.getByRole('button', { name: /^מחקו אירוע: / }).count() === 1, 'the event is back on the list');
      ok((await stored(p))?.cloudId === 'CLOUD-1', 'and in localStorage');
      ok(await undefinedClasses(p) === 0, 'no class="undefined"');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
