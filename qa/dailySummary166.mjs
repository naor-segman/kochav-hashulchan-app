// 166 — the host's daily summary in a real browser, on an iPhone 13 and at
// 1440×900. Built with VITE_SUPABASE_URL pointed at a host this harness
// answers itself (the qa/guestLink.mjs way) and a fixed, public test VAPID
// key (nothing secret is involved).
//
//   card    the event's front page, SIGNED IN: today's answers and personal-
//           link views from the (fake) server, today's and tomorrow's tasks;
//           values read from the DOM; no sideways scroll; every button hit at
//           its centre; text contrast against the card's own ground; ✕ closes
//           it until tomorrow (read back from localStorage) and a reload keeps
//           it closed
//   account "סיכום יומי לטלפון": on the iPhone (Safari UA, in a tab) the
//           home-screen steps and no button; at 1440 the real subscribe code
//           with only the browser's push API stood in for — the save RPC read
//           off the wire, then "הפסיקו" and the delete RPC
//   owner   (review of 166) a phone host A subscribed, host B opens the
//           account screen: off, never saved under B, A's subscription let
//           go; the host's own: on and saved again; signing out sends
//           delete_push_subscription before the logout, then unsubscribes
//   worker  the BUILT service worker, really installed: a trusted push
//           delivered through DevTools (ServiceWorker.deliverPushMessage), the
//           notification read back with registration.getNotifications(); a
//           push with a foreign url keeps it on this site
//
//   node qa/dailySummary166.mjs            (DS_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
import { jerusalemDay } from '../supabase/functions/_shared/dailySummary.js';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.DS_PORT || 5841);
const SUPA = 'http://127.0.0.1:5849';     // never served — every request to it is answered below

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

// A VAPID public key for the build — fixed, so a reused build (DS_OUT) and
// this run agree. It is the RFC 8291 example's sender key: a valid P-256
// point, public by definition; the private half is never involved here.
const VAPID = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';

const OUT = process.env.DS_OUT || mkdtempSync(join(tmpdir(), 'dailysummary-'));
if (!process.env.DS_OUT) {
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit',
    env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key', VITE_VAPID_PUBLIC_KEY: VAPID },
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
    if (!(hit && (hit === b || b.contains(hit)))) bad.push(b.textContent.trim() || b.getAttribute('aria-label'));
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

const TODAY = jerusalemDay(new Date());
const plusDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return t.toISOString().slice(0, 10); };
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();

const mkEv = () => ({
  id: 'e1', cloudId: 'CLOUD-1', name: 'החתונה של משפחת אלכסנדרוביץ׳-רוזנבלום', type: 'חתונה', date: plusDays(TODAY, 9),
  guests: [
    { id: 'g1', name: 'רונית', count: 2, rsvp: 'pending' },
    { id: 'g2', name: 'משה', count: 1, rsvp: 'pending' },
    { id: 'g3', name: 'שרה', count: 4, rsvp: 'pending' },
    { id: 'g4', name: 'דוד', count: 3, rsvp: 'confirmed' },
  ],
  tables: [], seating: { g4: 't1' }, constraints: [],
  tasks: [
    { id: 't1', title: 'להתקשר לאולם ולסגור את מספר המנות הסופי', due: TODAY, status: 'todo' },
    { id: 't2', title: 'לאסוף את השמלה', due: plusDays(TODAY, 1), status: 'todo' },
    { id: 't3', title: 'הזמנות נשלחו', status: 'done', doneAt: Date.now() - 3 * 3600e3 },
  ],
  vendors: [{ id: 'v1', name: 'צלם', status: 'booked', price: '8000', paid: '2000', payment: 'deposit' }],
  tokens: { rsvp: 'rsvp-tok-1', invite: 'inv-tok-1', gift: 'gift-tok-1', album: 'alb-tok-1', hostess: 'hos-tok-1', collab: 'col-tok-1' },
  createdAt: 1700000000000, updatedAt: 1700000000000, version: 1, syncedVersion: 1,
});
const row = (ev) => ({
  id: 'CLOUD-1', user_id: 'u-host', name: ev.name, type: ev.type, date: ev.date, version: 1,
  rsvp_token: ev.tokens.rsvp, invite_token: ev.tokens.invite, gift_token: ev.tokens.gift, hostess_token: ev.tokens.hostess, collab_token: ev.tokens.collab,
  created_at: new Date(1700000000000).toISOString(), updated_at: new Date(1700000000000).toISOString(),
  payload: { ...ev, localId: 'e1' },
});
const RESP = [
  { id: 'r1', guest_name: 'רונית', phone: '0501111111', attending: true, guests_count: 2, status: 'yes', companions: [], shuttle_id: null, meal: null, created_at: hoursAgo(2), guest_id: null },
  { id: 'r2', guest_name: 'משה', phone: '0502222222', attending: false, guests_count: 1, status: 'no', companions: [], shuttle_id: null, meal: null, created_at: hoursAgo(5), guest_id: null },
  { id: 'r3', guest_name: 'ישן', phone: '0503333333', attending: true, guests_count: 1, status: 'yes', companions: [], shuttle_id: null, meal: null, created_at: hoursAgo(80), guest_id: null },
];
const VIEWS = [
  { guest_id: 'g1', first_viewed_at: hoursAgo(3), last_viewed_at: hoursAgo(3), views: 1 },
  { guest_id: 'g3', first_viewed_at: hoursAgo(1), last_viewed_at: hoursAgo(1), views: 2 },
  { guest_id: 'g2', first_viewed_at: hoursAgo(100), last_viewed_at: hoursAgo(100), views: 1 },
];

let ownPushRows = [];
/* The browser's push API stood in for, its state kept in localStorage so it
 * survives the navigation a sign-out makes. */
async function stubPush(ctx, existing) {
  await ctx.addInitScript((existing) => {
    const K = 'qa_push_state';
    if (localStorage.getItem(K) === null) localStorage.setItem(K, existing ? 'subscribed' : 'none');
    const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/qa-device', toJSON: () => ({ endpoint: sub.endpoint, keys }),
      unsubscribe: async () => { localStorage.setItem(K, 'unsubscribed'); return true; } };
    const pushManager = {
      getSubscription: async () => (localStorage.getItem(K) === 'subscribed' ? sub : null),
      subscribe: async () => { localStorage.setItem(K, 'subscribed'); return sub; },
    };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager }), register: () => new Promise(() => {}), addEventListener() {}, removeEventListener() {}, getRegistrations: async () => [] } });
    window.PushManager = window.PushManager || function () {};
    window.Notification.requestPermission = async () => 'granted';
  }, existing);
}

async function signedIn(vp, extra = {}) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem', ...extra });
  const ev = mkEv();
  const wire = [];
  await ctx.route(SUPA + '/**', r => {
    const req = r.request(); const u = new URL(req.url());
    const j = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.pathname.startsWith('/auth/v1/user')) return j({ id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} });
    if (u.pathname === '/rest/v1/guest_link_views') return j(VIEWS);
    if (u.pathname === '/rest/v1/rsvp_responses') return j(RESP);
    if (u.pathname === '/rest/v1/events') {
      if (req.method() !== 'GET') return j([row(ev)]);
      return (req.headers()['accept'] || '').includes('vnd.pgrst.object') ? j(row(ev)) : j([row(ev)]);
    }
    if (u.pathname.startsWith('/auth/v1/logout')) { wire.push({ auth: 'logout' }); return r.fulfill({ status: 204, body: '' }); }
    if (u.pathname === '/rest/v1/push_subscriptions') {
      // As the signed-in account sees it (RLS: its own rows) — set per test.
      wire.push({ read: 'push_subscriptions', q: u.search });
      return j(ownPushRows);
    }
    const rpcName = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpcName === 'save_push_subscription' || rpcName === 'delete_push_subscription') {
      wire.push({ rpc: rpcName, args: JSON.parse(req.postData() || '{}') });
      return j(null);
    }
    return j(req.method() === 'GET' ? [] : (u.pathname.startsWith('/rest/v1/rpc/') ? null : {}));
  });
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(server.base + '/app');
  await waitForMount(p);
  await p.evaluate((ev) => {
    const year = Math.floor(Date.now() / 1000) + 31536000;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
      user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} } }));
    localStorage.setItem('kochav_hashulchan_v1::u_u-host', JSON.stringify({ events: [ev], activeEventId: 'e1' }));
  }, ev);
  await assertSeedHeld(p, ['kochav_hashulchan_v1::u_u-host']);
  return { ctx, p, wire, errs };
}

try {
  // ── the card ──────────────────────────────────────────────────────────────
  for (const vp of Object.keys(VIEWPORTS)) {
    console.log(`\n── the card on the event's page @ ${vp}`);
    const { ctx, p, errs } = await signedIn(vp);
    await p.goto(`${server.base}/events/e1`, { waitUntil: 'networkidle' });
    const card = p.getByTestId('daily-summary');
    await card.waitFor({ timeout: 8000 });
    const v = await card.evaluate((c) => Object.fromEntries([...c.querySelectorAll('[data-key]')].map(li => [li.dataset.key, li.innerText.replace(/\s+/g, ' ').trim()])));
    ok(v.yes === '1 אישרו הגעה 2 אורחים', 'today\'s "yes" (the 80-hour-old one left out)', v.yes);
    ok(v.no === '1 לא מגיעים', 'today\'s "no"', v.no);
    ok(v.views === '2 פתחו את הקישור האישי', 'two personal links opened today (the old open left out)', v.views);
    ok(v.done === '1 משימות שסומנו כבוצעו', 'the task done today', v.done);
    ok(v['due:0'] === 'היום: להתקשר לאולם ולסגור את מספר המנות הסופי' && v['due:1'] === 'מחר: לאסוף את השמלה', 'today\'s and tomorrow\'s tasks, in order', `${v['due:0']} | ${v['due:1']}`);
    ok(v.pending === 'עוד לא ענו 3 7 אורחים', 'still to answer, rows and guests', v.pending);
    ok(v.owed === 'ספק אחד עם יתרה לתשלום', 'a vendor balance, nine days out', v.owed);
    ok(await hscroll(p) === 0, 'no sideways scroll (a long event name, a long task)');
    const bad = await tappable(p, '[data-testid="daily-summary"]');
    ok(bad.length === 0, 'every button is hit at its centre and is at least 44px', bad.join(' | '));
    const low = (await contrasts(p, '[data-testid="daily-summary"]')).filter(x => x.r < 4.5);
    ok(low.length === 0, 'every text in the card ≥ 4.5:1 on its own ground', low.map(x => `${x.t} ${x.r.toFixed(2)}`).join(' | '));
    const resume = await p.evaluate(() => {
      const c = document.querySelector('[data-testid="daily-summary"]');
      const r = [...document.querySelectorAll('button')].find(b => b.innerText.includes('המשיכו מכאן'));
      return !r || !!(c.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    ok(resume, 'above "המשיכו מכאן"');
    if (vp === 'iPhone 13') {
      const top = await card.evaluate((c) => { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); return c.getBoundingClientRect().top; });
      ok(top >= 0 && top < 844 * 1.6, 'reached within about a screen and a half on the phone', `${Math.round(top)}px from the top`);
    }
    await card.getByRole('button', { name: 'למשימות' }).click();
    await p.waitForURL(/\/events\/e1\/tasks$/, { timeout: 5000 }).catch(() => {});
    ok(/\/events\/e1\/tasks$/.test(p.url()), '"למשימות" opens the tasks screen', p.url());
    await p.goto(`${server.base}/events/e1`, { waitUntil: 'networkidle' });
    await card.waitFor({ timeout: 8000 });
    await card.getByRole('button', { name: 'סגרו את הסיכום עד מחר' }).click();
    ok(await card.count() === 0, '✕ closes it');
    const stored = await p.evaluate(() => localStorage.getItem('unica_daily_summary_closed_v1'));
    ok(JSON.parse(stored || '{}').e1 === TODAY,
      'closed for Israel\'s today (localStorage)', stored);
    await p.reload({ waitUntil: 'networkidle' });
    await p.waitForTimeout(800);
    ok(await p.getByTestId('daily-summary').count() === 0, 'a reload keeps it closed today');
    await p.evaluate((day) => localStorage.setItem('unica_daily_summary_closed_v1', JSON.stringify({ e1: day })), plusDays(TODAY, -1));
    await p.reload({ waitUntil: 'networkidle' });
    await p.getByTestId('daily-summary').waitFor({ timeout: 8000 }).catch(() => {});
    ok(await p.getByTestId('daily-summary').count() === 1, 'closed yesterday: back today');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }

  // ── the account screen ────────────────────────────────────────────────────
  console.log('\n── "סיכום יומי לטלפון" @ iPhone 13 (Safari, in a tab)');
  {
    const { ctx, p, errs } = await signedIn('iPhone 13');
    await p.goto(`${server.base}/account`, { waitUntil: 'networkidle' });
    const s = p.getByTestId('daily-push');
    await s.waitFor({ timeout: 8000 });
    const t = (await s.innerText()).replace(/\s+/g, ' ');
    ok(/באייפון, קודם מוסיפים את האתר למסך הבית/.test(t) && /הוספה למסך הבית/.test(t), 'the home-screen steps', t.slice(0, 160));
    ok(await s.getByRole('button').count() === 0, 'no button that cannot work in a Safari tab');
    ok(await hscroll(p) === 0, 'no sideways scroll');
    const low = (await contrasts(p, '[data-testid="daily-push"]')).filter(x => x.r < 4.5);
    ok(low.length === 0, 'every text ≥ 4.5:1 on its ground', low.map(x => `${x.t} ${x.r.toFixed(2)}`).join(' | '));
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
  console.log('\n── "סיכום יומי לטלפון" @ 1440×900 (the push API stood in for, the rest real)');
  {
    const { ctx, p, wire, errs } = await signedIn('1440×900');
    await ctx.addInitScript(() => {
      const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
      let current = null;
      window.__subscribeArgs = null;
      const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/qa-device', toJSON: () => ({ endpoint: sub.endpoint, keys }),
        unsubscribe: async () => { current = null; window.__unsubscribed = true; return true; } };
      const pushManager = {
        getSubscription: async () => current,
        subscribe: async (o) => { window.__subscribeArgs = { userVisibleOnly: o.userVisibleOnly, key: Array.from(new Uint8Array(o.applicationServerKey)) }; current = sub; return sub; },
      };
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager }), register: () => new Promise(() => {}), addEventListener() {}, removeEventListener() {}, getRegistrations: async () => [] } });
      window.PushManager = window.PushManager || function () {};
      window.Notification.requestPermission = async () => 'granted';
    });
    await p.goto(`${server.base}/account`, { waitUntil: 'networkidle' });
    const s = p.getByTestId('daily-push');
    await s.waitFor({ timeout: 8000 });
    const on = s.getByRole('button', { name: 'שלחו לי סיכום יומי' });
    await on.waitFor({ timeout: 5000 });
    ok((await tappable(p, '[data-testid="daily-push"]')).length === 0, 'the button is hit at its centre, ≥ 44px');
    await on.click();
    await s.getByText('הטלפון הזה מקבל את הסיכום היומי.').waitFor({ timeout: 5000 });
    const args = await p.evaluate(() => window.__subscribeArgs);
    ok(args?.userVisibleOnly === true && Buffer.from(args.key).toString('base64url') === VAPID, 'subscribed with the build\'s VAPID public key', JSON.stringify(args).slice(0, 80));
    const saved = wire.find(w => w.rpc === 'save_push_subscription');
    ok(saved?.args?.p_endpoint === 'https://fcm.googleapis.com/fcm/send/qa-device' && saved.args.p_auth === 'BTBZMqHH6r4Tts7J_aSIgg' && saved.args.p_p256dh?.length === 87,
      'save_push_subscription on the wire with the endpoint and both keys', JSON.stringify(saved?.args || {}).slice(0, 120));
    await s.getByRole('button', { name: 'הפסיקו את הסיכום בטלפון הזה' }).click();
    await s.getByRole('button', { name: 'שלחו לי סיכום יומי' }).waitFor({ timeout: 5000 });
    const del = wire.find(w => w.rpc === 'delete_push_subscription');
    ok(del?.args?.p_endpoint === 'https://fcm.googleapis.com/fcm/send/qa-device' && await p.evaluate(() => window.__unsubscribed === true),
      'off: delete_push_subscription on the wire, then the browser lets go');
    ok(await hscroll(p) === 0, 'no sideways scroll');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }

  // ── whose subscription it is (review of 166) ──────────────────────────────
  console.log('\n── a phone host A turned the summary on, host B opens "החשבון שלי" @ 1440×900');
  {
    const { ctx, p, wire, errs } = await signedIn('1440×900', { permissions: ['notifications'] });
    await stubPush(ctx, true);
    await p.evaluate(() => localStorage.setItem('unica_push_owner', 'u-host-a'));   // A turned it on; u-host is B
    ownPushRows = [];                                                                // B's rows: not this endpoint
    await p.goto(`${server.base}/account`, { waitUntil: 'networkidle' });
    const s = p.getByTestId('daily-push');
    await s.getByRole('button', { name: 'שלחו לי סיכום יומי' }).waitFor({ timeout: 8000 });
    ok(await s.getByText('הטלפון הזה מקבל את הסיכום היומי.').count() === 0, 'B sees it OFF — it is not B\'s');
    await p.waitForTimeout(300);
    ok(!wire.some(w => w.rpc === 'save_push_subscription'), 'NOT saved under B (no save_push_subscription on the wire)', JSON.stringify(wire.filter(w => w.rpc)));
    ok(wire.some(w => w.read === 'push_subscriptions' && /endpoint=eq\./.test(w.q)), 'the server was asked whose it is (B\'s own rows only)');
    const st = await p.evaluate(() => [localStorage.getItem('qa_push_state'), localStorage.getItem('unica_push_owner')]);
    ok(st[0] === 'unsubscribed' && st[1] === null, 'the browser let A\'s subscription go; no owner kept', JSON.stringify(st));
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
  console.log('\n── the host\'s own phone: on, saved again; signing out lets it go @ 1440×900');
  {
    const { ctx, p, wire, errs } = await signedIn('1440×900', { permissions: ['notifications'] });
    await stubPush(ctx, true);
    await p.evaluate(() => localStorage.setItem('unica_push_owner', 'u-host'));
    ownPushRows = [];
    await p.goto(`${server.base}/account`, { waitUntil: 'networkidle' });
    const s = p.getByTestId('daily-push');
    await s.getByText('הטלפון הזה מקבל את הסיכום היומי.').waitFor({ timeout: 8000 });
    ok(true, 'its own subscription reads ON');
    for (let i = 0; i < 20 && !wire.some(w => w.rpc === 'save_push_subscription'); i++) await p.waitForTimeout(100);
    ok(wire.some(w => w.rpc === 'save_push_subscription'), 'saved again for its own account (a renewed endpoint)');
    wire.length = 0;
    await p.getByRole('button', { name: 'התנתקות' }).click();
    await p.waitForURL((u) => new URL(u).pathname === '/', { timeout: 8000 }).catch(() => {});
    for (let i = 0; i < 20 && (await p.evaluate(() => localStorage.getItem('qa_push_state'))) !== 'unsubscribed'; i++) await p.waitForTimeout(100);
    const order = wire.map(w => w.rpc || w.auth).filter(Boolean);
    ok(order[0] === 'delete_push_subscription' && order.includes('logout') && order.indexOf('delete_push_subscription') < order.indexOf('logout'),
      'sign-out: delete_push_subscription BEFORE the session ends', order.join(' → '));
    ok(wire.find(w => w.rpc === 'delete_push_subscription')?.args?.p_endpoint === 'https://fcm.googleapis.com/fcm/send/qa-device', 'for this phone\'s endpoint');
    const st = await p.evaluate(() => [localStorage.getItem('qa_push_state'), localStorage.getItem('unica_push_owner')]);
    ok(st[0] === 'unsubscribed' && st[1] === null, 'then the browser let it go; no owner kept', JSON.stringify(st));
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }

  // ── the real worker, a trusted push ───────────────────────────────────────
  console.log('\n── the built service worker, a push delivered through DevTools');
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'he-IL' });
    await ctx.grantPermissions(['notifications'], { origin: server.base });
    await ctx.route(SUPA + '/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
    const p = await ctx.newPage();
    const cdp = await ctx.newCDPSession(p);
    const regs = new Map();
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { for (const r of e.registrations) regs.set(r.scopeURL, r.registrationId); });
    await cdp.send('ServiceWorker.enable');
    await p.goto(server.base + '/app');
    await waitForMount(p);
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    for (let i = 0; i < 40 && !regs.size; i++) await p.waitForTimeout(100);
    const regId = [...regs.values()][0];
    ok(!!regId, 'the worker registered', regId);
    const imported = await p.evaluate(async () => (await (await fetch('/sw.js')).text()).includes('push-sw.js'));
    ok(imported, 'the generated sw.js imports push-sw.js');

    const deliver = async (data) => {
      await cdp.send('ServiceWorker.deliverPushMessage', { origin: server.base, registrationId: regId, data: JSON.stringify(data) });
    };
    const notes = () => p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications())
      .map(n => ({ title: n.title, body: n.body, tag: n.tag, dir: n.dir, lang: n.lang, url: n.data && n.data.url })));
    await deliver({ title: 'החתונה — סיכום היום', body: '3 אישרו · 1 לא מגיעים · מחר: לאסוף את השמלה', url: '/events/e1', tag: 'daily-summary' });
    let got = [];
    for (let i = 0; i < 30 && !got.length; i++) { await p.waitForTimeout(100); got = await notes(); }
    ok(got.length === 1 && got[0].title === 'החתונה — סיכום היום' && got[0].body === '3 אישרו · 1 לא מגיעים · מחר: לאסוף את השמלה',
      'the notification is shown with the summary', JSON.stringify(got[0] || {}));
    ok(got[0]?.dir === 'rtl' && got[0]?.lang === 'he' && got[0]?.tag === 'daily-summary' && got[0]?.url === '/events/e1', 'RTL Hebrew, one tag, the event\'s page', JSON.stringify(got[0] || {}));
    await deliver({ title: 'מחר', body: 'שוב', url: 'https://evil.example/phish', tag: 'daily-summary' });
    for (let i = 0; i < 30; i++) { await p.waitForTimeout(100); got = await notes(); if (got[0]?.title === 'מחר') break; }
    ok(got.length === 1 && got[0].title === 'מחר', 'the next summary replaces the last one (same tag)', JSON.stringify(got));
    ok(got[0]?.url === '/app', 'a foreign url is replaced by the app\'s own list', got[0]?.url);
    // The worker's caching is untouched: controlled and offline, a reload of
    // the app is served from the precache (navigateFallback) and mounts.
    if (!(await p.evaluate(() => !!navigator.serviceWorker.controller))) { await p.reload(); await waitForMount(p); }
    ok(await p.evaluate(() => !!navigator.serviceWorker.controller), 'the page is controlled by the worker');
    await ctx.setOffline(true);
    let mounted = false;
    try { await p.reload(); await waitForMount(p); mounted = true; } catch { /* stays false */ }
    ok(mounted, 'offline, a reload is served from the precache and the app mounts (caching unchanged)');
    await ctx.setOffline(false);
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
