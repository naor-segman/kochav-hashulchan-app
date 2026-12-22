// 195.7c — a second manager for an event, in a real browser, on an iPhone 13
// and at 1440×900. Two accounts — the owner and the partner — against one
// small STATEFUL stand-in for Supabase (the qa/eventHistory195.mjs way): the
// row honours the version predicate, and every read and write answers by who
// is asking, as RLS does (owner, or a member of event_managers).
//
//   invite    the owner, on פרטי האירוע: a bad address is refused in words; a
//             good one makes an invitation whose /join/<token> link is shown,
//             copied to the clipboard (read back), and the row "מחכה לאישור"
//   join      the partner opens the link, signed in: the event, the masked
//             owner, "הצטרפו לניהול" → the event is in the partner's list
//             (localStorage, with its owner) and opens; the partner's save
//             names the OWNER (filter and body) and lands
//   app       the partner, no link: the invitation waits on the dashboard;
//             accepting puts the event on the list with "משותף איתכם"
//   remove    the owner removes the partner → the card shows the owner only
//   dropped   the partner, after removal: the event leaves the device and the
//             notice says it is no longer shared (not "deleted")
//   leave     the partner leaves from פרטי האירוע → back to /app, gone
//   out       /join/<token> signed out: sign in / open an account, carrying
//             the way back
//   each: no sideways scroll (RTL way), 44px targets hit at their centre,
//   text contrast on its own ground, no class="undefined", no page errors
//
//   node qa/eventComanager195.mjs            (CM_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.CM_PORT || 5871);
const SUPA = 'http://127.0.0.1:5879';     // never served — every request to it is answered below

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const OUT = process.env.CM_OUT || mkdtempSync(join(tmpdir(), 'comanager-'));
if (!process.env.CM_OUT) {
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
  for (const b of document.querySelectorAll(`${sel} button, ${sel} a`)) {
    b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!(hit && (hit === b || b.contains(hit)))) bad.push('covered: ' + (b.textContent.trim() || b.getAttribute('aria-label')));
    if (r.height < 44 || r.width < 44) bad.push(`${b.textContent.trim() || b.getAttribute('aria-label')} ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  return bad;
}, sel);
const contrasts = (p, sel) => p.evaluate((sel) => {
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ground = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; } return [255, 255, 255]; };
  const out = [];
  for (const el of document.querySelectorAll(`${sel}, ${sel} *`)) {
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    if (el.closest('[disabled]')) continue;
    const a = lum(rgb(getComputedStyle(el).color)), b = lum(ground(el));
    out.push({ t: el.textContent.trim().slice(0, 30), r: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) });
  }
  return out;
}, sel);
const lowContrast = (list) => list.filter(c => c.r < 4.5).map(c => `${c.t} ${c.r.toFixed(2)}`);
const undefinedClasses = (p) => p.evaluate(() => document.querySelectorAll('[class*="undefined"]').length);

// ── two accounts, one event, a stand-in server ───────────────────────────────
const OWNER = { id: 'u-owner', email: 'owner@example.com' };
const PARTNER = { id: 'u-partner', email: 'partner@example.com' };
const TOKEN = 'ab'.repeat(32);
const TOKENS = { rsvp: 'rsvp-tok-1', invite: 'inv-tok-1', gift: 'gift-tok-1', album: 'alb-tok-1', hostess: 'hos-tok-1', collab: 'col-tok-1' };
const mkEv = () => ({
  id: 'e1', cloudId: 'CLOUD-1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', venue: 'אולם ראשון',
  guests: [{ id: 'g1', name: 'אורח 1', count: 1, side: 'bride', rsvp: 'pending' }], tables: [{ id: 't1', name: 'שולחן 1', capacity: 10, shape: 'round' }],
  seating: {}, constraints: [], tokens: { ...TOKENS }, createdAt: 1700000000000, updatedAt: 1700000000000, version: 4, syncedVersion: 4,
});
const toRow = (ev, version) => ({
  id: 'CLOUD-1', user_id: OWNER.id, name: ev.name, type: ev.type, date: ev.date, venue: ev.venue ?? null, version,
  guest_count: ev.guests.length, table_count: ev.tables.length, seated_pct: 0,
  rsvp_token: TOKENS.rsvp, invite_token: TOKENS.invite, gift_token: TOKENS.gift, hostess_token: TOKENS.hostess, collab_token: TOKENS.collab,
  created_at: new Date(1700000000000).toISOString(), updated_at: new Date(ev.updatedAt).toISOString(),
  payload: { ...ev, localId: 'e1', version },
});

function makeServer({ member = false, invite = null } = {}) {
  return { row: toRow(mkEv(), 4), members: member ? [PARTNER.id] : [], invite, wire: [] };
}
const canSee = (st, uid) => st.row.user_id === uid || st.members.includes(uid);
const mask = (e) => e[0] + '***' + e.slice(e.indexOf('@'));

async function open(vp, who, path, st, { seed = null, signedIn = true } = {}) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.base });
  await ctx.route(SUPA + '/**', async r => {
    const req = r.request(); const u = new URL(req.url());
    const j = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    const method = req.method();
    const q = (k) => (u.searchParams.get(k) || '');
    if (u.pathname.startsWith('/auth/v1/user')) return j({ id: who.id, aud: 'authenticated', role: 'authenticated', email: who.email, email_confirmed_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} });
    if (u.pathname === '/rest/v1/events') {
      const visible = canSee(st, who.id) ? [st.row] : [];
      if (method === 'GET') {
        st.wire.push(`GET events ${u.search}`);
        let rows = visible;
        if (q('user_id')) rows = rows.filter(x => x.user_id === q('user_id').replace(/^eq\./, ''));
        if (q('id').startsWith('in.')) { const ids = q('id').slice(4, -1).split(','); rows = rows.filter(x => ids.includes(x.id)); }
        if (q('id').startsWith('eq.')) rows = rows.filter(x => x.id === q('id').slice(3));
        return (req.headers()['accept'] || '').includes('vnd.pgrst.object') ? j(rows[0] ?? null) : j(rows);
      }
      if (method === 'PATCH') {
        const base = q('version').replace(/^eq\./, '');
        const filterOwner = q('user_id').replace(/^eq\./, '');
        const body = JSON.parse(req.postData() || '{}');
        st.wire.push(`PATCH by=${who.id} filter=${filterOwner} body=${body.user_id} base=${base} venue=${body.venue}`);
        if (!visible[0] || filterOwner !== st.row.user_id || (base && Number(base) !== st.row.version)) return j([]);
        if (body.user_id && body.user_id !== st.row.user_id) return j({ code: '42501', message: 'owner cannot be changed' }, 403);
        const version = Math.max(Number(body.version) || 0, st.row.version + 1);
        st.row = { ...st.row, ...body, id: 'CLOUD-1', version, payload: { ...body.payload } };
        return j([{ version }]);
      }
      if (method === 'DELETE') { st.wire.push(`DELETE events by=${who.id}`); return r.fulfill({ status: 204, body: '' }); }
    }
    if (u.pathname === '/rest/v1/event_managers') {
      st.wire.push('GET event_managers');
      return j(st.members.includes(who.id) ? [{ event_id: 'CLOUD-1' }] : []);
    }
    const rpcName = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpcName) {
      const a = JSON.parse(req.postData() || '{}');
      st.wire.push(`RPC ${rpcName} by=${who.id}`);
      const nf = () => j({ code: 'P0002', message: 'not found' }, 404);
      const isOwner = st.row.user_id === who.id;
      switch (rpcName) {
        case 'event_managers_of': {
          if (!canSee(st, who.id)) return nf();
          const managers = [{ role: 'owner', email: OWNER.email, is_me: isOwner }];
          if (st.members.length) managers.push({ role: 'manager', email: PARTNER.email, is_me: !isOwner, since: new Date().toISOString() });
          return j({ event_id: 'CLOUD-1', i_am_owner: isOwner, managers,
            invite: isOwner && st.invite ? { id: 'inv-1', email: st.invite.email, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), expired: false } : null });
        }
        case 'invite_event_manager':
          if (!isOwner) return nf();
          if (st.members.length) return j({ code: '23505', message: 'manager_limit — an event has at most 2 managers' }, 409);
          st.invite = { email: String(a.p_email).toLowerCase(), token: TOKEN };
          return j({ invite_id: 'inv-1', email: st.invite.email, expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), token: TOKEN });
        case 'event_manager_invite_peek':
          if (!st.invite || a.p_token !== st.invite.token) return j({ code: 'P0002', message: 'invite_not_found' }, 404);
          return j({ event_name: st.row.name, event_type: st.row.type, event_date: st.row.date, owner_email: mask(OWNER.email),
            email_hint: mask(st.invite.email), state: 'open', email_matches: st.invite.email === who.email, email_confirmed: true, already_manager: canSee(st, who.id) });
        case 'my_manager_invites':
          return j(st.invite && st.invite.email === who.email && !st.members.length
            ? [{ id: 'inv-1', event_name: st.row.name, event_type: st.row.type, event_date: st.row.date, owner_email: OWNER.email, expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }] : []);
        case 'accept_event_manager_invite': {
          const good = st.invite && (a.p_token ? a.p_token === st.invite.token : a.p_invite === 'inv-1');
          if (!good) return j({ code: 'P0002', message: 'invite_not_found' }, 404);
          if (st.invite.email !== who.email) return j({ code: 'P0001', message: 'invite_email_mismatch' }, 400);
          st.members = [who.id]; st.invite = null;
          return j({ event_id: 'CLOUD-1', local_id: 'e1', name: st.row.name, already: false });
        }
        case 'decline_event_manager_invite': st.invite = null; return j(true);
        case 'remove_event_manager': {
          if (!isOwner) return nf();
          const removed = st.members.length; st.members = []; st.invite = null;
          return j({ removed, invites_cancelled: 0 });
        }
        case 'leave_managed_event':
          if (!st.members.includes(who.id)) return nf();
          st.members = []; return j(true);
        default: return j(rpcName.startsWith('my_') || rpcName === 'shared_event_plans' ? [] : null);
      }
    }
    return j(method === 'GET' ? [] : {});
  });
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|WebSocket connection to 'ws:\/\/127\.0\.0\.1:5879/.test(m.text())) errs.push(m.text()); });
  await p.goto(server.base + '/app');
  await waitForMount(p);
  const key = `kochav_hashulchan_v1::u_${who.id}`;
  await p.evaluate(({ who, key, seed, signedIn }) => {
    if (signedIn) {
      const year = Math.floor(Date.now() / 1000) + 31536000;
      localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
        user: { id: who.id, aud: 'authenticated', role: 'authenticated', email: who.email, app_metadata: {}, user_metadata: {} } }));
      localStorage.setItem(key, JSON.stringify({ events: seed ? [seed] : [], activeEventId: seed ? seed.id : null }));
    }
  }, { who, key, seed, signedIn });
  if (signedIn) await assertSeedHeld(p, [key]);
  await p.goto(server.base + path);
  await waitForMount(p);
  return { ctx, p, errs, key };
}
const stored = (p, key) => p.evaluate((key) => {
  const s = JSON.parse(localStorage.getItem(key) || '{}');
  return (s.events || []).find(e => e.id === 'e1') || null;
}, key);
const checkLook = async (p, sel, label) => {
  ok(await hscroll(p) === 0, `${label}: no sideways scroll`);
  const bad = await tappable(p, sel);
  ok(bad.length === 0, `${label}: buttons 44px, hit at their centre`, bad.join(' | '));
  const low = lowContrast(await contrasts(p, sel));
  ok(low.length === 0, `${label}: text contrast ≥ 4.5 on its own ground`, low.slice(0, 4).join(' | '));
  ok(await undefinedClasses(p) === 0, `${label}: no class="undefined"`);
};
const sharedSeed = () => ({ ...mkEv(), ownerId: OWNER.id });

try {
  for (const vp of Object.keys(VIEWPORTS)) {
    // ── invite ───────────────────────────────────────────────────────────────
    console.log(`\n── the owner invites @ ${vp}`);
    {
      const st = makeServer();
      const { ctx, p, errs, key } = await open(vp, OWNER, '/events/e1/setup', st, { seed: { ...mkEv(), ownerId: OWNER.id } });
      const card = '[data-testid="managers-card"]';
      await p.waitForSelector(`${card} [data-testid="managers-list"] li`, { timeout: 8000 });
      ok(/owner@example\.com/.test(await p.textContent(card)) && /זה אתם/.test(await p.textContent(card)), 'the card lists the owner, as "זה אתם"');
      ok(dirOk(await p.getAttribute(`${card} [data-testid="managers-email"]`, 'dir')), 'the address field is LTR');
      await p.fill(`${card} [data-testid="managers-email"]`, 'partner@example');
      await p.click(`${card} [data-testid="managers-invite-btn"]`);
      ok(/כתבו כתובת מייל תקינה/.test(await p.textContent(card)) && !st.wire.some(w => w.startsWith('RPC invite')), 'a bad address is refused in words, nothing sent');
      await p.fill(`${card} [data-testid="managers-email"]`, ' Partner@Example.com ');
      await p.click(`${card} [data-testid="managers-invite-btn"]`);
      await p.waitForSelector('[data-testid="managers-sent"]', { timeout: 6000 });
      const link = await p.inputValue('[data-testid="managers-link"]');
      ok(link === `${server.base}/join/${TOKEN}`, 'the invitation link is shown', link);
      ok(st.invite?.email === 'partner@example.com', 'the server got the address, trimmed and lower-cased', st.invite?.email);
      await p.getByRole('button', { name: 'העתיקו את הקישור' }).click();
      await p.waitForTimeout(300);
      ok(await p.evaluate(() => navigator.clipboard.readText()) === link, 'the copy button puts the link on the clipboard');
      await p.waitForSelector('[data-testid="managers-invite"]', { timeout: 6000 });
      ok(/partner@example\.com/.test(await p.textContent('[data-testid="managers-invite"]')) && /מחכה לאישור/.test(await p.textContent('[data-testid="managers-invite"]')),
        'the invited address is listed as waiting');
      await checkLook(p, card, 'the card');
      ok((await stored(p, key))?.cloudId === 'CLOUD-1', 'the event is untouched on the device');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── join by the link ─────────────────────────────────────────────────────
    console.log(`\n── the partner opens the link @ ${vp}`);
    {
      const st = makeServer({ invite: { email: PARTNER.email, token: TOKEN } });
      const { ctx, p, errs, key } = await open(vp, PARTNER, `/join/${TOKEN}`, st);
      await p.waitForSelector('[data-testid="join-card"]', { timeout: 8000 });
      const text = await p.textContent('[data-testid="join-card"]');
      ok(/החתונה של דנה ויוסי/.test(text) && /o\*\*\*@example\.com/.test(text), 'the event and the masked owner', text.replace(/\s+/g, ' ').slice(0, 120));
      await checkLook(p, '[data-testid="join-card"]', 'the join card');
      await p.click('[data-testid="join-accept"]');
      await p.waitForURL(/\/events\/e1$/, { timeout: 8000 });
      ok(true, 'accepting opens the event');
      const ev = await stored(p, key);
      ok(ev?.cloudId === 'CLOUD-1' && ev?.ownerId === OWNER.id, 'the event is in the partner\'s list, with its owner', JSON.stringify({ c: ev?.cloudId, o: ev?.ownerId }));
      // The partner edits and saves: the save names the owner.
      await p.goto(server.base + '/events/e1/setup');
      await waitForMount(p);
      await p.waitForSelector('input[placeholder^="לדוגמה: אולמי"]', { timeout: 8000 });
      await p.fill('input[placeholder^="לדוגמה: אולמי"]', 'אולם של שנינו');
      await p.getByRole('button', { name: /שמרו בלבד/ }).click();
      await p.waitForTimeout(3500);
      const patch = st.wire.filter(w => w.startsWith('PATCH')).pop() || '';
      ok(/filter=u-owner body=u-owner base=4 venue=אולם של שנינו/.test(patch), 'the partner\'s save names the owner, on the synced base', patch);
      ok(st.row.venue === 'אולם של שנינו' && st.row.user_id === OWNER.id, 'it landed, and the event is still the owner\'s');
      await p.waitForSelector('[data-testid="managers-list"] li:nth-child(2)', { timeout: 6000 });
      const card = await p.textContent('[data-testid="managers-card"]');
      ok(/owner@example\.com/.test(card) && /partner@example\.com/.test(card) && /זה אתם/.test(card) && !/הזמינו/.test(card),
        'the partner sees who manages it, and no invite form', card.replace(/\s+/g, ' ').slice(0, 160));
      await checkLook(p, '[data-testid="managers-card"]', 'the partner\'s card');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── join in the app, no link ─────────────────────────────────────────────
    console.log(`\n── the invitation waits in the app @ ${vp}`);
    {
      const st = makeServer({ invite: { email: PARTNER.email, token: TOKEN } });
      const { ctx, p, errs, key } = await open(vp, PARTNER, '/app', st);
      const banner = '[data-testid="manager-invites"]';
      await p.waitForSelector(banner, { timeout: 8000 });
      ok(/הוזמנתם לנהל את "החתונה של דנה ויוסי"/.test(await p.textContent(banner)) && /owner@example\.com/.test(await p.textContent(banner)), 'the invitation, and from whom');
      await checkLook(p, banner, 'the banner');
      await p.getByRole('button', { name: 'הצטרפו לניהול' }).click();
      await p.waitForSelector('[data-testid="shared-badge"]', { timeout: 8000 });
      ok(/משותף איתכם/.test(await p.textContent('[data-testid="shared-badge"]')), 'the event is on the list, marked "משותף איתכם"');
      ok(await p.locator(banner).count() === 0, 'the banner is gone');
      ok((await stored(p, key))?.ownerId === OWNER.id, 'and in localStorage, with its owner');
      ok(await p.getByRole('button', { name: /^צאו מניהול האירוע: / }).count() === 1 && await p.getByRole('button', { name: /^מחקו אירוע: / }).count() === 0,
        'its card offers leaving, not deleting');
      const badge = lowContrast(await contrasts(p, '[data-testid="shared-badge"]'));
      ok(badge.length === 0, 'the badge reads on its ground', badge.join(' | '));
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── the owner removes the partner ────────────────────────────────────────
    console.log(`\n── the owner removes the partner @ ${vp}`);
    {
      const st = makeServer({ member: true });
      const { ctx, p, errs } = await open(vp, OWNER, '/events/e1/setup', st, { seed: { ...mkEv(), ownerId: OWNER.id } });
      await p.waitForSelector('[data-testid="managers-list"] li:nth-child(2)', { timeout: 8000 });
      ok(/לאירוע יש שני מנהלים/.test(await p.textContent('[data-testid="managers-card"]')) && await p.locator('[data-testid="managers-email"]').count() === 0,
        'with two managers there is no invite form');
      await p.getByRole('button', { name: /^הסירו את partner@example\.com/ }).click();
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      await dlg.getByRole('button', { name: 'הסירו' }).click();
      await p.waitForFunction(() => document.querySelectorAll('[data-testid="managers-list"] li').length === 1, null, { timeout: 6000 });
      ok(st.members.length === 0 && st.wire.includes(`RPC remove_event_manager by=${OWNER.id}`), 'removed on the server; the card lists the owner only');
      ok(await p.locator('[data-testid="managers-email"]').count() === 1, 'the invite form is back');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── the partner, after removal ───────────────────────────────────────────
    console.log(`\n── the partner, after being removed @ ${vp}`);
    {
      const st = makeServer({ member: false });
      const { ctx, p, errs, key } = await open(vp, PARTNER, '/app', st, { seed: sharedSeed() });
      await p.waitForFunction(() => /כבר לא משותף איתכם/.test(document.body.textContent), null, { timeout: 8000 });
      ok(true, 'the partner is told the event is no longer shared');
      ok(!/נמחק במכשיר אחר/.test(await p.textContent('body')), '…not that it was deleted on another device');
      ok(await stored(p, key) === null, 'it left the partner\'s device');
      ok(!st.wire.some(w => w.startsWith('PATCH') || w.startsWith('DELETE')), 'and nothing was written to the owner\'s event');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── the partner leaves ───────────────────────────────────────────────────
    console.log(`\n── the partner leaves @ ${vp}`);
    {
      const st = makeServer({ member: true });
      const { ctx, p, errs, key } = await open(vp, PARTNER, '/events/e1/setup', st, { seed: sharedSeed() });
      await p.waitForSelector('[data-testid="managers-leave"]', { timeout: 8000 });
      await p.click('[data-testid="managers-leave"]');
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      ok(/יישאר אצל מי שיצר אותו/.test(await dlg.textContent()), 'the confirm says the event stays with its owner');
      await dlg.getByRole('button', { name: 'צאו מניהול האירוע' }).click();
      await p.waitForURL(/\/app$/, { timeout: 8000 });
      await p.waitForTimeout(600);
      ok(st.members.length === 0 && !st.wire.some(w => w.startsWith('DELETE')), 'the server let go; no DELETE was sent');
      ok(await stored(p, key) === null, 'the event left the partner\'s device');
      ok(/יצאתם מניהול האירוע/.test(await p.textContent('body')), 'and said so');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── signed out ───────────────────────────────────────────────────────────
    console.log(`\n── the link, signed out @ ${vp}`);
    {
      const st = makeServer({ invite: { email: PARTNER.email, token: TOKEN } });
      const { ctx, p, errs } = await open(vp, PARTNER, `/join/${TOKEN}`, st, { signedIn: false });
      await p.waitForSelector('[data-testid="join-signed-out"]', { timeout: 8000 });
      ok(/היכנסו לחשבון/.test(await p.textContent('[data-testid="join-signed-out"]')), 'asks to sign in or open an account');
      ok(!st.wire.some(w => w.includes('peek') || w.includes('accept')), 'nothing is asked of the server signed out');
      await checkLook(p, '[data-testid="join-signed-out"]', 'signed out');
      await p.getByRole('link', { name: 'כניסה לחשבון' }).click();
      await p.waitForURL(/\/login$/, { timeout: 6000 });
      ok(await p.evaluate(() => window.history.state?.usr?.from) === `/join/${TOKEN}`, 'the sign-in screen carries the way back to the link');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.stop();
}
function dirOk(d) { return d === 'ltr'; }
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
