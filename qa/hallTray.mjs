// 195 round 3 (owner 30.12): the hall tray opens and closes. A grid hall —
// twenty tables spread on the map, ten more waiting in the tray — driven in a
// real browser at iPhone 13 (390) and 1440×900:
//
//   - open by default (nothing chosen on this device); with a mouse it is
//     stuck to the bottom of the screen and covers the bottom of the map
//     (measured: how many px of the visible map are under it);
//   - closed with the keyboard (focus + Enter): a thin bar, "10 שולחנות
//     במגש", aria-expanded=false, ≥ 44px, not stuck — 0px of the map under
//     it, at the map's top and at the page's end;
//   - the choice survives a reload (localStorage "unica_hall_tray_v1");
//   - opened again with a tap/click, and that survives a reload too;
//   - a map empty of tables opens the tray even when it was closed last time;
//   - no sideways scroll (scrollTo -1e5 → scrollX), no class="undefined",
//     the bar's text ≥ 4.5:1 on its real ground, no page errors.
//
// Serves a stub build (the real signed-in code path against intercepted REST):
//   VITE_SUPABASE_URL=https://stub.supabase.co VITE_SUPABASE_ANON_KEY=stub \
//     npx vite build --outDir /tmp/r3ui-dist
//   node qa/hallTray.mjs [/tmp/r3ui-dist]
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

const DIST = process.argv[2] || '/tmp/r3ui-dist';
const SHOTS = process.env.SHOTS || '/tmp';
let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const KEY = 'kochav_hashulchan_v1::u_u-host';
const PREF = 'unica_hall_tray_v1';
const CLOUD = '55555555-5555-4555-8555-555555555555';
const DOCK = '[data-tour="tables.dock"]';
const ROOM = '[role="group"][aria-label="מפת האולם"]';
const TOGGLE = `${DOCK} button[aria-expanded]`;

const guestsOf = (n) => Array.from({ length: n }, (_, i) => ({ id: 'g' + i, name: 'אורח ' + i, count: 1, rsvp: 'confirmed', side: i % 2 ? 'groom' : 'bride' }));
const tables = Array.from({ length: 30 }, (_, i) => ({ id: 't' + (i + 1), name: `שולחן ${i + 1}`, capacity: 10, shape: 'round', type: 'regular' }));
// The grid "פרסו את השולחנות על מפה" leaves: 5 × 4, the last ten added with "+" after.
const grid = Object.fromEntries(tables.slice(0, 20).map((t, i) => [t.id, { x: 0.12 + (i % 5) * 0.19, y: 0.14 + Math.floor(i / 5) * 0.24 }]));
const evOf = (id, positions) => ({ id, name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', guests: guestsOf(280),
  seating: {}, constraints: [], tasks: [], vendors: [], tables, cloudId: CLOUD, createdAt: 1, updatedAt: 1,
  floorPlan: { aspect: 1.5, image: null, tablePositions: positions, elements: [] },
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' } });

const seed = (p, evs) => p.evaluate(([k, evs]) => {
  for (const key of [k, 'kochav_hashulchan_v1']) localStorage.setItem(key, JSON.stringify({ events: evs, activeEventId: evs[0].id }));
}, [KEY, evs]);
const pageChecks = (p) => p.evaluate(() => {
  window.scrollTo({ left: -1e5, behavior: 'instant' });
  const sideways = window.scrollX !== 0;
  window.scrollTo({ left: 0, behavior: 'instant' });
  return { sideways, undef: document.querySelectorAll('[class*="undefined"]').length };
});
// How many px of the map, as it is on the screen, are under the tray.
const overlap = (p) => p.evaluate(([d, r]) => {
  const a = document.querySelector(d).getBoundingClientRect();
  const b = document.querySelector(r).parentElement.getBoundingClientRect();   // the map's frame: what is on screen of it
  const top = Math.max(a.top, b.top, 0), bottom = Math.min(a.bottom, b.bottom, innerHeight);
  const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right);
  return { px: Math.max(0, Math.round(bottom - top)) * (right > left ? 1 : 0), dockH: Math.round(a.height), pos: getComputedStyle(document.querySelector(d)).position };
}, [DOCK, ROOM]);
const toggleState = (p) => p.evaluate((sel) => {
  const btn = document.querySelector(sel);
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  return { expanded: btn.getAttribute('aria-expanded'), text: btn.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height),
    tray: btn.closest('[data-tray]')?.getAttribute('data-tray'), chips: [...document.querySelectorAll('[data-place-for]')].filter(c => c.getClientRects().length).length };
}, TOGGLE);
const contrastOf = (p, sel) => p.evaluate((sel) => {
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const el = document.querySelector(sel);
  const fg = rgb(getComputedStyle(el).color);
  let n = el, bg = null;
  while (n && !bg) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] === 1)) bg = c; n = n.parentElement; }
  bg = bg || [255, 255, 255];
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
}, sel);
// The map's top just under the sticky top bar — where the host works on it.
const toMapTop = (p) => p.locator(ROOM).first().evaluate(r => { document.documentElement.style.scrollBehavior = 'auto'; r.scrollIntoView({ block: 'start' }); window.scrollBy(0, -130); });
const toEnd = (p) => p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, document.documentElement.scrollHeight); });
const open = async (p, base, id) => {
  await p.goto(`${base}/events/${id}/tables`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector(DOCK, { timeout: 30000 });
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
};

const { base, stop } = await startPreview(5293, undefined, ['--outDir', DIST]);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

try {
  for (const [label, ctxOpts] of [['iPhone 13 (390)', { ...devices['iPhone 13'] }], ['1440×900', { viewport: { width: 1440, height: 900 } }]]) {
    console.log(`\n══ ${label}`);
    const phone = label.startsWith('iPhone');
    const tag = phone ? 'phone' : 'desk';
    const ctx = await b.newContext(ctxOpts);
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
    p.on('console', m => { if (m.type() === 'error' && !/stub\.supabase|Failed to load resource|503/.test(m.text())) errs.push('console: ' + m.text().slice(0, 160)); });
    await p.route('**/stub.supabase.co/**', async (route) => {
      const req = route.request();
      if (req.url().includes('/rest/v1/events') && req.method() === 'GET') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: req.url().includes('/rest/v1/') ? '[]' : '{}' });
    });
    await p.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
    await waitForMount(p);
    await p.evaluate(() => {
      const year = Math.floor(Date.now() / 1000) + 31_536_000;
      localStorage.setItem('sb-stub-auth-token', JSON.stringify({ access_token: 'stub-access', refresh_token: 'stub-refresh', token_type: 'bearer',
        expires_in: 31_536_000, expires_at: year,
        user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'host@example.com', app_metadata: {}, user_metadata: {} } }));
    });
    await seed(p, [evOf('e1', grid), evOf('e2', {})]);
    await assertSeedHeld(p, [KEY, 'kochav_hashulchan_v1']);

    console.log('── a grid hall: 20 on the map, 10 in the tray');
    await open(p, base, 'e1');
    let st = await toggleState(p);
    ok(st && st.expanded === 'true' && st.tray === 'open' && st.chips === 10 && st.text === 'הסתרת המגש',
      'nothing chosen on this device: the tray is open, ten chips', JSON.stringify(st));
    ok(st && st.w >= 44 && st.h >= 44, 'the toggle ≥ 44px', st && `${st.w}×${st.h}`);
    await toMapTop(p); await p.waitForTimeout(250);
    const openOv = await overlap(p);
    console.log(`  ..  open tray at the map's top: ${openOv.px}px of the map under it (tray ${openOv.dockH}px, ${openOv.pos})`);
    if (!phone) ok(openOv.pos === 'sticky' && openOv.px > 0, 'open, with a mouse: stuck to the bottom, over the map (what the owner saw)', JSON.stringify(openOv));
    await p.screenshot({ path: `${SHOTS}/qa-hallTray-open-${tag}.png` });

    // Closed with the keyboard.
    await p.locator(TOGGLE).focus();
    await p.keyboard.press('Enter'); await p.waitForTimeout(300);
    st = await toggleState(p);
    ok(st.expanded === 'false' && st.tray === 'closed' && st.text === '10 שולחנות במגש' && st.chips === 0,
      'Enter closes it: a bar "10 שולחנות במגש", aria-expanded=false, the chips hidden', JSON.stringify(st));
    ok(st.w >= 44 && st.h >= 44, 'the bar\'s button ≥ 44px', `${st.w}×${st.h}`);
    ok(await p.evaluate((sel) => document.activeElement === document.querySelector(sel), TOGGLE), 'the focus stays on the toggle');
    await toMapTop(p); await p.waitForTimeout(250);
    const shutTop = await overlap(p);
    ok(shutTop.px === 0 && shutTop.pos !== 'sticky', 'closed, at the map\'s top: 0px of the map under the bar, not stuck', JSON.stringify(shutTop));
    ok(shutTop.dockH <= 60, 'a thin bar', `${shutTop.dockH}px high (open: ${openOv.dockH}px)`);
    await p.screenshot({ path: `${SHOTS}/qa-hallTray-closed-${tag}.png` });
    await toEnd(p); await p.waitForTimeout(250);
    const shutEnd = await overlap(p);
    ok(shutEnd.px === 0, 'closed, at the page\'s end: 0px of the map under the bar', JSON.stringify(shutEnd));
    const cr = await contrastOf(p, TOGGLE);
    ok(cr >= 4.5, 'the bar\'s text ≥ 4.5:1 on its real ground', String(cr));
    let pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined" (closed)', JSON.stringify(pc));

    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector(DOCK, { timeout: 30000 }); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    st = await toggleState(p);
    ok(st.tray === 'closed' && st.expanded === 'false' && await p.evaluate((k) => localStorage.getItem(k), PREF) === 'closed',
      'after a reload: still closed (localStorage "closed")', JSON.stringify(st));

    // Opened with a tap / a click.
    if (phone) { await p.locator(TOGGLE).scrollIntoViewIfNeeded(); const bb = await p.locator(TOGGLE).boundingBox(); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); }
    else await p.locator(TOGGLE).click();
    await p.waitForTimeout(300);
    st = await toggleState(p);
    ok(st.tray === 'open' && st.expanded === 'true' && st.chips === 10, `a ${phone ? 'tap' : 'click'} opens it again, ten chips`, JSON.stringify(st));
    pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined" (open)', JSON.stringify(pc));
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector(DOCK, { timeout: 30000 }); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    st = await toggleState(p);
    ok(st.tray === 'open' && await p.evaluate((k) => localStorage.getItem(k), PREF) === 'open', 'after a reload: still open (localStorage "open")', JSON.stringify(st));

    console.log('── a map empty of tables, closed last time');
    await p.evaluate((k) => localStorage.setItem(k, 'closed'), PREF);
    await open(p, base, 'e2');
    st = await toggleState(p);
    ok(st && st.tray === 'open' && st.chips === 30 && st.text === 'הסתרת המגש', 'open anyway — the tables to place are on view', JSON.stringify(st));
    pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined"', JSON.stringify(pc));

    ok(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' | '));
    await ctx.close();
  }
} finally {
  await b.close();
  stop();
}
console.log(`\n${fails ? `${fails} FAILED` : 'all passed'}`);
process.exit(fails ? 1 : 0);
