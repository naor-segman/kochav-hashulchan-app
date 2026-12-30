// 195 follow-up (owner's decisions 20, 30.12) — the second manager, simpler,
// in a real browser on an iPhone 13 and at 1440×900, against one small
// STATEFUL stand-in for Supabase — REST and the Realtime websocket both
// (Playwright's routeWebSocket speaks the Phoenix protocol, vsn 2.0.0, that
// @supabase/realtime-js uses). Reads and live messages answer by who is
// asking, as RLS does (owner, or a member of event_managers).
//
//   add       the owner, on פרטי האירוע: a bad address refused in words; a good
//             one → "ממתין שיתחבר: p***@example.com", a toast, NO link, NO
//             WhatsApp button; cancel → gone on the server and the card
//   arrive    the partner signs in, no link, no click: the event is on the
//             list with "משותף איתכם" (DOM + localStorage, with its owner),
//             said once; no invitation banner, no accept button
//   live      both open at once (two browser contexts): the owner saves →
//             the partner's open app shows it (DOM + localStorage) within 3 s
//             of the save landing, with "owner@… עדכנ/ה את האירוע"; the
//             owner's own echo reads nothing; then the other way round
//   each: no sideways scroll (RTL way), 44px targets hit at their centre,
//   text contrast on its own ground, no class="undefined", no page errors
//
//   node qa/comanagerSimple195.mjs            (CM_OUT=<dir> reuses a build)
//
// LIMIT: the Realtime server here is this stand-in. It checks the protocol
// the client speaks and the app's handling; that the real Realtime delivers a
// row of event_sync_pings to the second manager under RLS is pinned in SQL
// (qa/comanagerSimpleSql.mjs: the policy, the publication) — not end to end.
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.CM_PORT || 5891);
const SUPA = 'http://127.0.0.1:5899';     // never served — every request to it is answered below

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const OUT = process.env.CM_OUT || mkdtempSync(join(tmpdir(), 'comanager2-'));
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
const checkLook = async (p, sel, label) => {
  ok(await hscroll(p) === 0, `${label}: no sideways scroll`);
  const bad = await tappable(p, sel);
  ok(bad.length === 0, `${label}: buttons 44px, hit at their centre`, bad.join(' | '));
  const low = lowContrast(await contrasts(p, sel));
  ok(low.length === 0, `${label}: text contrast ≥ 4.5 on its own ground`, low.slice(0, 4).join(' | '));
  ok(await undefinedClasses(p) === 0, `${label}: no class="undefined"`);
};

// ── two accounts, one event, a stand-in server ───────────────────────────────
const OWNER = { id: '0a0a0a0a-0000-4000-8000-00000000000a', email: 'owner@example.com' };
const PARTNER = { id: '0b0b0b0b-0000-4000-8000-00000000000b', email: 'partner@example.com' };
const CLOUD = '7c0e8d3a-0000-4000-8000-000000000001';     // a uuid: the live filter takes uuids only
const TOKENS = { rsvp: 'rsvp-tok-1', invite: 'inv-tok-1', gift: 'gift-tok-1', album: 'alb-tok-1', hostess: 'hos-tok-1', collab: 'col-tok-1' };
const mkEv = () => ({
  id: 'e1', cloudId: CLOUD, name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', venue: 'אולם ראשון',
  guests: [{ id: 'g1', name: 'אורח 1', count: 1, side: 'bride', rsvp: 'pending' }], tables: [{ id: 't1', name: 'שולחן 1', capacity: 10, shape: 'round' }],
  seating: {}, constraints: [], tokens: { ...TOKENS }, createdAt: 1700000000000, updatedAt: 1700000000000, version: 4, syncedVersion: 4,
});
const toRow = (ev, version) => ({
  id: CLOUD, user_id: OWNER.id, name: ev.name, type: ev.type, date: ev.date, venue: ev.venue ?? null, version,
  guest_count: ev.guests.length, table_count: ev.tables.length, seated_pct: 0,
  rsvp_token: TOKENS.rsvp, invite_token: TOKENS.invite, gift_token: TOKENS.gift, hostess_token: TOKENS.hostess, collab_token: TOKENS.collab,
  created_at: new Date(1700000000000).toISOString(), updated_at: new Date(ev.updatedAt).toISOString(),
  payload: { ...ev, localId: 'e1', version },
});
const makeServer = ({ member = false, invite = null } = {}) =>
  ({ row: toRow(mkEv(), 4), members: member ? [PARTNER.id] : [], invite, wire: [], sockets: [], landed: [] });
const canSee = (st, uid) => st.row.user_id === uid || st.members.includes(uid);
const shared = (st, uid) => (st.members.length && canSee(st, uid) ? [CLOUD] : []);

// The trigger's ping, delivered as Realtime does: to each socket whose user
// the policy lets read it, on each binding whose filter names the event.
let bindSeq = 1000;
function emitPing(st, updatedBy) {
  if (!st.members.length) return;
  const record = { event_id: CLOUD, version: st.row.version, updated_by: updatedBy, updated_at: new Date().toISOString() };
  for (const s of st.sockets) {
    if (!canSee(st, s.who.id)) continue;
    for (const sub of s.subs) {
      const ids = sub.pcs.filter(pc => pc.table === 'event_sync_pings' && ['UPDATE', '*'].includes(pc.event)
        && /^event_id=in\.\((.*)\)$/.test(pc.filter || '') && pc.filter.slice(13, -1).split(',').includes(CLOUD)).map(pc => pc.id);
      if (!ids.length) continue;
      s.ws.send(JSON.stringify([sub.join_ref, null, sub.topic, 'postgres_changes', { ids, data: {
        schema: 'public', table: 'event_sync_pings', commit_timestamp: record.updated_at, type: 'UPDATE', errors: null,
        columns: [{ name: 'event_id', type: 'uuid' }, { name: 'version', type: 'int4' }, { name: 'updated_by', type: 'uuid' }, { name: 'updated_at', type: 'timestamptz' }],
        record, old_record: { event_id: CLOUD } } }]));
      s.delivered.push(record.version);
    }
  }
}

async function open(vp, who, path, st, { seed = null } = {}) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const sock = { who, ws: null, subs: [], delivered: [], joins: 0 };
  await ctx.routeWebSocket(/\/realtime\/v1\/websocket/, ws => {
    sock.ws = ws;
    st.sockets.push(sock);
    ws.onMessage(raw => {
      let m; try { m = JSON.parse(String(raw)); } catch { return; }
      const [join_ref, ref, topic, event, payload] = m;
      const reply = (response = {}) => ws.send(JSON.stringify([join_ref, ref, topic, 'phx_reply', { status: 'ok', response }]));
      if (topic === 'phoenix' && event === 'heartbeat') return reply();
      if (event === 'phx_join') {
        const pcs = (payload?.config?.postgres_changes || []).map(f => ({ ...f, id: ++bindSeq }));
        sock.subs = sock.subs.filter(s => s.topic !== topic).concat({ topic, join_ref, pcs });
        sock.joins++;
        return reply({ postgres_changes: pcs });
      }
      if (event === 'phx_leave') { sock.subs = sock.subs.filter(s => s.topic !== topic); return reply(); }
      if (event === 'access_token') return undefined;
      return reply();
    });
    ws.onClose(() => { st.sockets = st.sockets.filter(s => s !== sock); });
  });
  await ctx.route(SUPA + '/**', async r => {
    const req = r.request(); const u = new URL(req.url());
    const j = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    const method = req.method();
    const q = (k) => (u.searchParams.get(k) || '');
    if (u.pathname.startsWith('/auth/v1/user')) return j({ id: who.id, aud: 'authenticated', role: 'authenticated', email: who.email, email_confirmed_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} });
    if (u.pathname === '/rest/v1/events') {
      const visible = canSee(st, who.id) ? [st.row] : [];
      if (method === 'GET') {
        st.wire.push(`GET events by=${who.id} ${u.search}`);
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
        st.wire.push(`PATCH by=${who.id} base=${base} venue=${body.venue}`);
        if (!visible[0] || filterOwner !== st.row.user_id || (base && Number(base) !== st.row.version)) return j([]);
        const version = Math.max(Number(body.version) || 0, st.row.version + 1);
        st.row = { ...st.row, ...body, id: CLOUD, version, payload: { ...body.payload } };
        st.landed.push({ by: who.id, version, at: Date.now() });
        await j([{ version }]);
        emitPing(st, who.id);
        return undefined;
      }
    }
    if (u.pathname === '/rest/v1/event_managers') return j(st.members.includes(who.id) ? [{ event_id: CLOUD }] : []);
    const rpcName = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpcName) {
      const a = JSON.parse(req.postData() || '{}');
      st.wire.push(`RPC ${rpcName} by=${who.id}`);
      const nf = () => j({ code: 'P0002', message: 'not found' }, 404);
      const isOwner = st.row.user_id === who.id;
      switch (rpcName) {
        case 'claim_my_manager_invites': {
          const claimed = [];
          if (st.invite && st.invite.email === who.email && !st.members.length && !isOwner) {
            st.members = [who.id]; st.invite = null;
            claimed.push({ event_id: CLOUD, name: st.row.name });
          }
          return j({ claimed, capped: 0, shared: shared(st, who.id) });
        }
        case 'event_managers_of': {
          if (!canSee(st, who.id)) return nf();
          const managers = [{ role: 'owner', email: OWNER.email, is_me: isOwner }];
          if (st.members.length) managers.push({ role: 'manager', email: PARTNER.email, is_me: !isOwner, since: new Date().toISOString() });
          return j({ event_id: CLOUD, i_am_owner: isOwner, managers,
            invite: isOwner && st.invite ? { id: 'inv-1', email: st.invite.email, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), expired: false } : null });
        }
        case 'invite_event_manager':
          if (!isOwner) return nf();
          if (st.members.length) return j({ code: '23505', message: 'manager_limit — an event has at most 2 managers' }, 409);
          st.invite = { email: String(a.p_email).toLowerCase() };
          return j({ invite_id: 'inv-1', email: st.invite.email, expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), token: 'cd'.repeat(32) });
        case 'remove_event_manager': {
          if (!isOwner) return nf();
          const removed = st.members.length; st.members = []; st.invite = null;
          return j({ removed, invites_cancelled: removed ? 0 : 1 });
        }
        default: return j(rpcName.startsWith('my_') || rpcName === 'shared_event_plans' ? [] : null);
      }
    }
    return j(method === 'GET' ? [] : {});
  });
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  await p.goto(server.base + '/app');
  await waitForMount(p);
  const key = `kochav_hashulchan_v1::u_${who.id}`;
  await p.evaluate(({ who, key, seed }) => {
    const year = Math.floor(Date.now() / 1000) + 31536000;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
      user: { id: who.id, aud: 'authenticated', role: 'authenticated', email: who.email, app_metadata: {}, user_metadata: {} } }));
    localStorage.setItem(key, JSON.stringify({ events: seed ? [seed] : [], activeEventId: seed ? seed.id : null }));
  }, { who, key, seed });
  // An empty seed is not asserted: the app may write the same empty bucket
  // back in its own shape once it sees the session (a race, harmless).
  if (seed) await assertSeedHeld(p, [key]);
  await p.goto(server.base + path);
  await waitForMount(p);
  return { ctx, p, errs, key, sock };
}
const stored = (p, key) => p.evaluate((key) => {
  const s = JSON.parse(localStorage.getItem(key) || '{}');
  return (s.events || []).find(e => e.id === 'e1') || null;
}, key);
const bodyHas = (p, re, timeout = 6000) => p.waitForFunction((src) => new RegExp(src).test(document.body.textContent), re.source, { timeout }).then(() => true, () => false);

try {
  for (const vp of Object.keys(VIEWPORTS)) {
    // ── add ──────────────────────────────────────────────────────────────────
    console.log(`\n── the owner adds a second manager @ ${vp}`);
    {
      const st = makeServer();
      const { ctx, p, errs } = await open(vp, OWNER, '/events/e1/setup', st, { seed: { ...mkEv(), ownerId: OWNER.id } });
      const card = '[data-testid="managers-card"]';
      await p.waitForSelector(`${card} [data-testid="managers-list"] li`, { timeout: 8000 });
      await p.fill(`${card} [data-testid="managers-email"]`, 'partner@example');
      await p.click(`${card} [data-testid="managers-invite-btn"]`);
      ok(/כתבו כתובת מייל תקינה/.test(await p.textContent(card)) && !st.wire.some(w => w.startsWith('RPC invite')), 'a bad address is refused in words, nothing sent');
      await p.fill(`${card} [data-testid="managers-email"]`, ' Partner@Example.com ');
      await p.click(`${card} [data-testid="managers-invite-btn"]`);
      await p.waitForSelector('[data-testid="managers-invite"]', { timeout: 6000 });
      const row = (await p.textContent('[data-testid="managers-invite"]')).replace(/\s+/g, ' ');
      ok(/ממתין שיתחבר: p\*\*\*@example\.com/.test(row), 'the card says "ממתין שיתחבר: p***@example.com"', row);
      ok(st.invite?.email === 'partner@example.com', 'the server got the address, trimmed and lower-cased', st.invite?.email);
      ok(await bodyHas(p, /ברגע שייכנסו עם המייל הזה, האירוע יופיע אצלם/), 'a toast says it will appear by itself');
      const text = await p.textContent(card);
      ok(await p.locator('[data-testid="managers-link"], [data-testid="managers-sent"]').count() === 0 && !/וואטסאפ|העתיקו את הקישור|\/join\//.test(text),
        'no link, no copy, no WhatsApp');
      // The masked address reads left-to-right inside the Hebrew line.
      const order = await p.evaluate(() => {
        const b = document.querySelector('[data-testid="managers-invite"] bdi');
        return b ? { dir: b.getAttribute('dir'), text: b.textContent } : null;
      });
      ok(order?.dir === 'ltr' && order.text === 'p***@example.com', 'the address is an LTR island', JSON.stringify(order));
      await checkLook(p, card, 'the card');
      await p.getByRole('button', { name: /^בטלו את ההוספה של p\*\*\*@example\.com/ }).click();
      const dlg = p.getByRole('alertdialog');
      await dlg.waitFor({ timeout: 4000 });
      ok(/לבטל את ההוספה של partner@example\.com/.test(await dlg.textContent()), 'cancel asks first, naming the address');
      await dlg.getByRole('button', { name: 'בטלו' }).click();
      await p.waitForFunction(() => !document.querySelector('[data-testid="managers-invite"]'), null, { timeout: 6000 });
      ok(st.invite === null && st.wire.includes(`RPC remove_event_manager by=${OWNER.id}`), 'cancelled on the server; the waiting row is gone');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── arrive ───────────────────────────────────────────────────────────────
    console.log(`\n── the partner signs in — the event is simply there @ ${vp}`);
    {
      const st = makeServer({ invite: { email: PARTNER.email } });
      const { ctx, p, errs, key } = await open(vp, PARTNER, '/app', st);
      await p.waitForSelector('[data-testid="shared-badge"]', { timeout: 8000 });
      ok(/משותף איתכם/.test(await p.textContent('[data-testid="shared-badge"]')) && /החתונה של דנה ויוסי/.test(await p.textContent('main')),
        'the event is on the list, "משותף איתכם"');
      const ev = await stored(p, key);
      ok(ev?.cloudId === CLOUD && ev?.ownerId === OWNER.id, 'in localStorage, with its owner', JSON.stringify({ c: ev?.cloudId, o: ev?.ownerId }));
      ok(st.members.includes(PARTNER.id) && st.wire.filter(w => w === `RPC claim_my_manager_invites by=${PARTNER.id}`).length >= 1, 'claimed on the read — no link, no click');
      ok(await bodyHas(p, /נוסף לכם אירוע לניהול משותף: "החתונה של דנה ויוסי"/), 'said once, in a toast');
      ok(await p.locator('[data-testid="manager-invites"]').count() === 0 && await p.getByRole('button', { name: 'הצטרפו לניהול' }).count() === 0,
        'no invitation banner, no accept button');
      const toast = lowContrast(await contrasts(p, '[role="status"]'));
      ok(toast.length === 0, 'the toast reads on its ground', toast.join(' | '));
      ok(await hscroll(p) === 0, 'no sideways scroll');
      ok(await undefinedClasses(p) === 0, 'no class="undefined"');
      ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
      await ctx.close();
    }

    // ── live ─────────────────────────────────────────────────────────────────
    console.log(`\n── both open: one saves, the other sees it @ ${vp}`);
    {
      const st = makeServer({ member: true });
      const o = await open(vp, OWNER, '/events/e1/setup', st, { seed: { ...mkEv(), ownerId: OWNER.id } });
      const pa = await open(vp, PARTNER, '/app', st, { seed: { ...mkEv(), ownerId: OWNER.id } });
      await pa.p.waitForFunction(() => document.body.textContent.includes('החתונה של דנה ויוסי'), null, { timeout: 8000 });
      const joined = async (s) => { for (let i = 0; i < 40 && !s.subs.some(x => x.pcs.length); i++) await pa.p.waitForTimeout(100); return s.subs.flatMap(x => x.pcs); };
      const pcsP = await joined(pa.sock), pcsO = await joined(o.sock);
      ok(pcsP.length > 0 && pcsP.every(pc => pc.table === 'event_sync_pings' && pc.filter === `event_id=in.(${CLOUD})`),
        'the partner listens to the pings of the shared event only', JSON.stringify(pcsP.map(x => [x.event, x.table, x.filter])));
      ok(pcsO.length > 0, 'so does the owner');
      ok(!pcsP.concat(pcsO).some(pc => pc.table === 'events'), 'nobody listens to the events table itself');

      // The owner renames the venue and the event and saves.
      await o.p.waitForSelector('input[placeholder^="לדוגמה: אולמי"]', { timeout: 8000 });
      await o.p.fill('input[placeholder^="לדוגמה: אולמי"]', 'אולם הים');
      await o.p.getByLabel(/^שם האירוע/).fill('החתונה של דנה ויוסי — בים');
      const readsBefore = st.wire.filter(w => w.startsWith(`GET events by=${OWNER.id}`) && /[?&]id=eq\./.test(w)).length;
      await o.p.getByRole('button', { name: /שמרו בלבד/ }).click();
      const landed = await (async () => { for (let i = 0; i < 80; i++) { const l = st.landed.find(x => x.by === OWNER.id); if (l) return l; await o.p.waitForTimeout(100); } return null; })();
      ok(!!landed, 'the owner\'s save landed', JSON.stringify(st.wire.filter(w => w.startsWith('PATCH'))));
      const seen = await pa.p.waitForFunction(() => document.body.textContent.includes('החתונה של דנה ויוסי — בים'), null, { timeout: 5000 }).then(() => Date.now(), () => null);
      const ms = seen && landed ? seen - landed.at : null;
      ok(ms !== null && ms <= 3000, 'the partner\'s open app shows it within 3 s of the save landing', ms === null ? 'never' : `${ms} ms`);
      const pev = await stored(pa.p, pa.key);
      ok(pev?.venue === 'אולם הים' && pev?.syncedVersion === landed?.version, 'and holds it in localStorage, in step with the server', JSON.stringify({ v: pev?.venue, sv: pev?.syncedVersion, server: landed?.version }));
      ok(await bodyHas(pa.p, /owner@example\.com עדכנ\/ה את האירוע/), 'the partner is told: "owner@example.com עדכנ/ה את האירוע"');
      await o.p.waitForTimeout(800);
      const readsAfter = st.wire.filter(w => w.startsWith(`GET events by=${OWNER.id}`) && /[?&]id=eq\./.test(w)).length;
      ok(o.sock.delivered.includes(landed?.version) && readsAfter === readsBefore, 'the owner\'s own echo arrived and read nothing', `${readsBefore} → ${readsAfter} ${JSON.stringify(st.wire.filter(w => w.startsWith(`GET events by=${OWNER.id}`) && /[?&]id=eq\./.test(w)))}`);
      ok(!/עדכנ\/ה את האירוע/.test(await o.p.textContent('body')), 'and the owner is not told about their own save');

      // The other way: the partner saves, the owner sees it.
      await o.p.goto(server.base + '/app'); await waitForMount(o.p);
      await pa.p.goto(server.base + '/events/e1/setup'); await waitForMount(pa.p);
      await o.p.waitForFunction(() => document.body.textContent.includes('החתונה של דנה ויוסי — בים'), null, { timeout: 8000 });
      await joined(o.sock);
      await pa.p.waitForSelector('input[placeholder^="לדוגמה: אולמי"]', { timeout: 8000 });
      await pa.p.getByLabel(/^שם האירוע/).fill('החתונה של דנה ויוסי — בים, 300 איש');
      await pa.p.getByRole('button', { name: /שמרו בלבד/ }).click();
      const landed2 = await (async () => { for (let i = 0; i < 80; i++) { const l = st.landed.find(x => x.by === PARTNER.id); if (l) return l; await pa.p.waitForTimeout(100); } return null; })();
      const seen2 = await o.p.waitForFunction(() => document.body.textContent.includes('300 איש'), null, { timeout: 5000 }).then(() => Date.now(), () => null);
      const ms2 = seen2 && landed2 ? seen2 - landed2.at : null;
      ok(ms2 !== null && ms2 <= 3000, 'the owner\'s open app shows the partner\'s save within 3 s', ms2 === null ? 'never' : `${ms2} ms`);
      ok(await bodyHas(o.p, /partner@example\.com עדכנ\/ה את האירוע/), 'the owner is told: "partner@example.com עדכנ/ה את האירוע"');
      ok(st.row.user_id === OWNER.id, 'the event is still the owner\'s');
      const toast = lowContrast(await contrasts(o.p, '[role="status"]'));
      ok(toast.length === 0, 'the note reads on its ground', toast.join(' | '));
      ok(await hscroll(o.p) === 0 && await hscroll(pa.p) === 0, 'no sideways scroll on either');
      ok(o.errs.length === 0 && pa.errs.length === 0, 'no page errors', o.errs.concat(pa.errs).slice(0, 3).join(' | '));
      await o.ctx.close(); await pa.ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
