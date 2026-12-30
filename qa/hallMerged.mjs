// 195.3 + 195.4 (owner 22.12) — the merged hall tab and "אילוצים והעדפות",
// driven in a real browser at iPhone 13 and 1440×900.
//
//   195.3: an empty event → step 1 (the map first, building in taps second) →
//     the venue's map uploaded and read (the function answered here) → the
//     confirm screen → step 3: the tables on the map, dragged (a mouse; on
//     the phone a finger rests, then drags), a fixture added and dragged, a
//     tap still opens a table. Then an event from before — a photo with
//     tables placed on it by hand, no proportions — opens as that map, the
//     photo under it. Every position is read back out of localStorage.
//   195 d4 (owner 29.12): a photo and a number of tables without the AI —
//     the tables wait in a tray under the map ("עוד 30 מתוך 30"); a mouse
//     drags a chip onto the map, a finger taps the chip and then the spot;
//     "הורידו מהמפה" puts it back. Positions read from localStorage, and
//     again after a reload.
//   195 d7: a fixture deleted from its sheet — "החזירו" for 6 seconds brings
//     it back exactly; after 6 seconds it is gone.
//   195.4: the constraints screen is "אילוצים והעדפות", in two parts —
//     preferences first (a group put at a table from the group's sheet,
//     read back from localStorage), then the constraints.
//
// Per page: no sideways scroll (scrollTo -1e5, scrollX), no class="undefined",
// the new controls ≥ 44px on the phone, contrast of the new text against its
// real ground, no page errors.
//
//   node qa/hallMerged.mjs            (starts and stops its own dev server)
//   ONLY_HALL=1 node qa/hallMerged.mjs   195.3 only
import { createRequire } from 'module';
import { startDev } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };
const KEY = 'kochav_hashulchan_v1::u_u-host';
const CLOUD = '44444444-4444-4444-8444-444444444444';

const ANSWER = {
  planType: 'event_hall', aspect: 1.5, totalDetected: 4, note: null, remaining: 9,
  tables: [1, 2, 3, 4].map((n, i) => ({ index: n, seats: 10, shape: 'round', label: String(n), seatsEstimated: false, confidence: 'high',
    x: 20 + i * 20, y: 35, len: 8, wid: 8, angle: 0 })),
  elements: [{ kind: 'dancefloor', label: 'רחבת ריקודים', x: 50, y: 75, len: 30, wid: 18, angle: 0 }],
};
const guestsOf = (n) => Array.from({ length: n }, (_, i) => ({ id: 'g' + i, name: 'אורח ' + i, count: 1, rsvp: 'confirmed',
  side: i % 2 ? 'groom' : 'bride', group: ['משפחה של אמא', 'משפחה של סבתא', 'חברים מהצבא'][i % 3] }));
const baseEv = (id, extra) => ({ id, name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', guests: guestsOf(30),
  seating: {}, constraints: [], tasks: [], vendors: [], tables: [], cloudId: CLOUD, createdAt: 1, updatedAt: 1,
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' }, ...extra });

// Page-wide checks, read from the page itself.
const pageChecks = (p) => p.evaluate(() => {
  window.scrollTo({ left: -1e5, behavior: 'instant' });
  const sideways = window.scrollX !== 0;
  window.scrollTo({ left: 0, behavior: 'instant' });
  return { sideways, undef: document.querySelectorAll('[class*="undefined"]').length };
});
// WCAG contrast of an element's text against the first opaque ground behind it.
const contrastOf = (p, sel) => p.evaluate((sel) => {
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  return [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length).map(el => {
    const fg = rgb(getComputedStyle(el).color);
    let n = el, bg = null;
    while (n && !bg) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] === 1)) bg = c; n = n.parentElement; }
    bg = bg || [255, 255, 255];
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return { text: el.textContent.trim().slice(0, 24), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
  });
}, sel);
const small = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length)
  .map(el => { const r = el.getBoundingClientRect(); return { t: (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) }; })
  .filter(r => r.w < 44 || r.h < 44), sel);
const stored = (p, id) => p.evaluate(([k, id]) => JSON.parse(localStorage.getItem(k) || '{"events":[]}').events.find(e => e.id === id), [KEY, id]);
const seed = (p, evs) => p.evaluate(([k, evs]) => {
  for (const key of [k, 'kochav_hashulchan_v1']) localStorage.setItem(key, JSON.stringify({ events: evs, activeEventId: evs[0].id }));
}, [KEY, evs]);

const { base, stop } = await startDev(5233, { VITE_SUPABASE_URL: 'https://stub.supabase.co', VITE_SUPABASE_ANON_KEY: 'stub-anon-key' });
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

try {
  for (const [label, ctxOpts] of [['iPhone 13', { ...devices['iPhone 13'] }], ['1440×900', { viewport: { width: 1440, height: 900 } }]]) {
    console.log(`\n══ ${label}`);
    const phone = label.startsWith('iPhone');
    const ctx = await b.newContext(ctxOpts);
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
    p.on('console', m => { if (m.type() === 'error' && !/stub\.supabase|Failed to load resource|503/.test(m.text())) errs.push('console: ' + m.text().slice(0, 160)); });
    await p.route('**/stub.supabase.co/**', async (route) => {
      const req = route.request();
      if (req.url().includes('/functions/v1/detect-floor-plan')) {
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(ANSWER) });
      }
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
      // Tours seen — the harness walks the screen, qa/guidedTour.mjs walks the tours.
      for (const k of Object.keys(localStorage)) void k;
    });
    const photo = await p.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 900; c.height = 600;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 600); x.strokeRect(100, 100, 200, 80);
      return c.toDataURL('image/jpeg', 0.8);
    });

    // ── 195.3 · an empty event, step 1 ───────────────────────────────────
    console.log('── 195.3 · the empty hall: step 1');
    await seed(p, [baseEv('e1')]);
    await assertSeedHeld(p, [KEY, 'kochav_hashulchan_v1']);
    await p.goto(`${base}/events/e1/tables`, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[data-tour="tables.steps"]', { timeout: 30000 });
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    const s1 = await p.evaluate(() => {
      const tabs = [...document.querySelectorAll('[data-tour="tables.tabs"] button')].map(x => x.textContent.trim());
      const now = document.querySelector('[data-tour="tables.steps"] [aria-current="step"]')?.textContent;
      const card = document.querySelector('[data-tour="tables.quick"]');
      const map = [...card.querySelectorAll('button')].find(x => /יש לכם מפה מהאולם/.test(x.textContent));
      const build = [...card.querySelectorAll('button')].find(x => /בנו לי את האולם/.test(x.textContent));
      return { tabs, now, mapY: map?.getBoundingClientRect().top, buildY: build?.getBoundingClientRect().top, sketch: /סקיצת אולם/.test(document.body.innerText) };
    });
    ok(s1.tabs.join('|') === 'האולם|רשימת שולחנות' && !s1.sketch, 'two tabs, no "סקיצת אולם"', s1.tabs.join(' | '));
    ok(/מפת האולם/.test(s1.now || ''), 'step 1 is the current step', s1.now);
    ok(s1.mapY < s1.buildY, 'the map comes first, building in taps after it (painted order)', `${Math.round(s1.mapY)} < ${Math.round(s1.buildY)}`);
    const steps = await p.evaluate(() => [...document.querySelectorAll('[data-tour="tables.steps"] li')].map(li => { const r = li.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; }));
    ok(steps.length === 3 && steps[0][0] > steps[1][0] && steps[1][0] > steps[2][0], 'the three steps read right-to-left, 1 on the right', JSON.stringify(steps));
    const c1 = await contrastOf(p, '[data-tour="tables.steps"] b, [data-tour="tables.steps"] small, [data-tour="tables.steps"] [aria-hidden="true"]');
    ok(c1.length >= 9 && c1.every(c => c.ratio >= 4.5), 'the steps\' text ≥ 4.5:1 on its own ground', c1.map(c => c.ratio).join(' '));
    let pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined"', JSON.stringify(pc));
    await p.screenshot({ path: `/tmp/qa-hallMerged-1-${phone ? 'phone' : 'desk'}.png` });

    // ── upload → read → confirm ─────────────────────────────────────────
    console.log('── 195.3 · upload the map, the AI reads it, confirm');
    const buf = Buffer.from(photo.split(',')[1], 'base64');
    await (await p.$('[data-testid="hall-map-file"]')).setInputFiles({ name: 'venue.jpg', mimeType: 'image/jpeg', buffer: buf });
    await p.waitForFunction(() => /ככה זיהינו את האולם/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
    const rv = await p.evaluate(() => document.querySelector('dialog[open]')?.innerText.replace(/\s+/g, ' ') || '');
    ok(/4 שולחנות · 40 מקומות/.test(rv), 'the confirm screen comes up over step 2 (the reading survived the photo being kept)', rv.slice(0, 80));
    let ev = await stored(p, 'e1');
    ok(ev.tables.length === 0 && !!ev.floorPlan?.image, 'nothing but the photo written before "נכון"');
    await p.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => /נכון — בנו את האולם/.test(x.textContent))?.click());
    await p.waitForTimeout(800);
    ev = await stored(p, 'e1');
    ok(ev.tables.length === 4 && ev.tables.every(t => Number.isFinite(ev.floorPlan.tablePositions[t.id]?.x)), 'four tables, each on the map', String(ev.tables.length));
    const now3 = await p.evaluate(() => document.querySelector('[data-tour="tables.steps"] [aria-current="step"]')?.textContent);
    ok(/סידור על המפה/.test(now3 || ''), 'step 3 is now the current step; 1 and 2 carry ✓',
      await p.evaluate(() => [...document.querySelectorAll('[data-tour="tables.steps"] li')].map(li => li.textContent.slice(0, 1)).join(' ')));
    ok(await p.evaluate(() => !document.querySelector('[aria-label="מפת האולם"] img')), 'a map the AI read is drawn without the photo by default');
    if (phone) {
      // Measured before any CDP touch: after Input.dispatchTouchEvent this
      // Chromium stops matching (pointer: coarse) in the page (seen: false).
      ok(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the phone matches (pointer: coarse)');
      // The map's own tables and fixtures carry their tap areas (192 T-12);
      // these are the controls around it.
      const sm = (await small(p, '[data-tour="tables.hall"] button, [data-tour="tables.fixtures"] button, [data-tour="tables.tray"] button'))
        .filter(r => !/לחצו לעריכה/.test(r.t));
      ok(sm.length === 0, 'every control around the map, on the fixtures strip and the tray ≥ 44px', JSON.stringify(sm.slice(0, 5)));
    }

    // ── arrange: drag a table ───────────────────────────────────────────
    console.log(`── 195.3 · arrange on the map (${phone ? 'a finger rests, then drags' : 'the mouse'})`);
    const t1 = ev.tables.find(t => t.name === 'שולחן 1');
    const before = ev.floorPlan.tablePositions[t1.id];
    const tableSel = `[role="group"][aria-label="מפת האולם"] [data-table-id="${t1.id}"] > button`;
    await p.locator(tableSel).scrollIntoViewIfNeeded();
    const room = await p.locator('[role="group"][aria-label="מפת האולם"]').first().boundingBox();
    const tb = await p.locator(tableSel).boundingBox();
    const sx = tb.x + tb.width / 2, sy = tb.y + tb.height / 2, DX = 40, DY = 30;
    if (phone) {
      const cdp = await ctx.newCDPSession(p);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] });
      await p.waitForTimeout(350);
      for (let i = 1; i <= 8; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx + DX * i / 8, y: sy + DY * i / 8 }] });
        await p.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await p.mouse.move(sx, sy); await p.mouse.down();
      for (let i = 1; i <= 8; i++) await p.mouse.move(sx + DX * i / 8, sy + DY * i / 8);
      await p.mouse.up();
    }
    await p.waitForTimeout(600);
    ev = await stored(p, 'e1');
    const after = ev.floorPlan.tablePositions[t1.id];
    const ex = before.x + DX / room.width, ey = before.y + DY / room.height;
    ok(Math.abs(after.x - ex) < 0.01 && Math.abs(after.y - ey) < 0.015, 'the table moved by the distance dragged (read from localStorage)',
      `x ${before.x}→${after.x} (want ${ex.toFixed(3)}), y ${before.y}→${after.y} (want ${ey.toFixed(3)})`);
    ok(after.len === before.len, 'its measured size stayed');
    ok(await p.evaluate(() => !document.querySelector('dialog[open]')), 'a drag opens no sheet');
    if (phone) {
      // A quick swipe over a table scrolls the page and moves nothing (192 T-04).
      const t2 = ev.tables.find(t => t.name === 'שולחן 2');
      const b2 = await p.locator(`[data-table-id="${t2.id}"] > button`).boundingBox();
      const pos2 = ev.floorPlan.tablePositions[t2.id];
      const cdp = await ctx.newCDPSession(p);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b2.x + b2.width / 2, y: b2.y + b2.height / 2 }] });
      for (let i = 1; i <= 6; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: b2.x + b2.width / 2, y: b2.y + b2.height / 2 - i * 12 }] }); await p.waitForTimeout(10); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
      await p.waitForTimeout(400);
      const pos2b = (await stored(p, 'e1')).floorPlan.tablePositions[t2.id];
      ok(pos2b.x === pos2.x && pos2b.y === pos2.y, 'a quick swipe over a table does not move it', JSON.stringify([pos2, pos2b]));
    }
    // A tap still opens the table.
    await p.locator(tableSel).click();
    await p.waitForTimeout(300);
    ok(await p.evaluate(() => !!document.querySelector('dialog[open][aria-label="שולחן 1"]')), 'a tap on the table opens its sheet');
    ok(await p.evaluate(() => /במפה/.test(document.querySelector('dialog[open]')?.innerText || '')), 'the sheet has its place on the map: size, off the map');
    await p.evaluate(() => document.querySelector('dialog[open] [aria-label="סגירה"]')?.click());
    await p.waitForTimeout(300);

    // ── a fixture: added, then dragged ──────────────────────────────────
    await p.locator('[data-tour="tables.fixtures"] button', { hasText: 'בר' }).first().click();
    await p.waitForTimeout(400);
    ev = await stored(p, 'e1');
    const bar = ev.floorPlan.elements.find(el => el.kind === 'bar');
    ok(!!bar, 'the bar is added to the map', JSON.stringify(bar));
    if (bar && !phone) {
      const fb = await p.locator('[role="group"][aria-label="מפת האולם"] button[aria-label^="בר —"]').boundingBox();
      await p.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2); await p.mouse.down();
      for (let i = 1; i <= 6; i++) await p.mouse.move(fb.x + fb.width / 2 - 10 * i, fb.y + fb.height / 2);
      await p.mouse.up(); await p.waitForTimeout(500);
      const bar2 = (await stored(p, 'e1')).floorPlan.elements.find(el => el.kind === 'bar');
      ok(Math.abs(bar2.x - (bar.x - 60 / room.width)) < 0.01 && Math.abs(bar2.y - bar.y) < 0.005, 'the bar is dragged like a table', `${bar.x}→${bar2.x}`);
    }
    const c3 = await contrastOf(p, '[data-tour="tables.hall"] p, [data-tour="tables.fixtures"] p, [data-tour="tables.fixtures"] button');
    ok(c3.every(c => c.ratio >= 4.5), 'hall hint, fixture strip ≥ 4.5:1 on their real ground', c3.map(c => c.ratio).join(' '));
    pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined"', JSON.stringify(pc));
    await p.screenshot({ path: `/tmp/qa-hallMerged-3-${phone ? 'phone' : 'desk'}.png` });

    // ── an event from before: a sketch, tables placed on it by hand ─────
    console.log('── 195.3 · an event with a sketch from before');
    const legacy = baseEv('e2', {
      tables: [1, 2, 3].map(n => ({ id: 'L' + n, name: 'שולחן ' + n, capacity: 10, shape: 'round', type: 'regular' })),
      floorPlan: { image: photo, tablePositions: { L1: { x: 0.25, y: 0.3, size: 1.2 }, L2: { x: 0.5, y: 0.3 }, L3: { x: 0.75, y: 0.3 } },
        elements: [{ id: 'f1', kind: 'stage', x: 0.5, y: 0.1, size: 1 }] },
    });
    await seed(p, [legacy]);
    await p.goto(`${base}/events/e2/tables`, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[role="group"][aria-label="מפת האולם"]', { timeout: 30000 }).catch(() => {});
    await p.keyboard.press('Escape'); await p.waitForTimeout(600);
    const lg = await stored(p, 'e2');
    ok(lg.floorPlan.aspect === 1.5, 'its proportions are read off the photo (900×600)', String(lg.floorPlan.aspect));
    ok(JSON.stringify(lg.floorPlan.tablePositions) === JSON.stringify(legacy.floorPlan.tablePositions), 'every hand-placed position kept as it was');
    const lv = await p.evaluate(() => {
      const room = document.querySelector('[role="group"][aria-label="מפת האולם"]');
      const img = room?.querySelector('img');
      const r = room?.getBoundingClientRect(), ir = img?.getBoundingClientRect();
      return { tables: room ? room.querySelectorAll('[data-table-id] > button').length : 0, stage: !!room?.querySelector('button[aria-label^="במה —"]'),
        img: !!img, fits: !!(r && ir && Math.abs(r.width - ir.width) < 4 && Math.abs(r.height - ir.height) < 4),
        toggle: [...document.querySelectorAll('button')].find(x => /הצילום מתחת למפה/.test(x.textContent))?.getAttribute('aria-pressed') === 'true',
        read: [...document.querySelectorAll('button')].some(x => /זהו את השולחנות בצילום/.test(x.textContent)) };
    });
    ok(lv.tables === 3 && lv.stage, 'drawn as the map: its three tables and its stage', JSON.stringify(lv));
    ok(lv.img && lv.fits && lv.toggle, 'the photo under the map, filling the room exactly; "הצילום מתחת למפה" pressed');
    ok(lv.read, 'and the AI can still read the photo ("זהו את השולחנות בצילום")');
    pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined"', JSON.stringify(pc));
    await p.screenshot({ path: `/tmp/qa-hallMerged-legacy-${phone ? 'phone' : 'desk'}.png` });

    // ── 195 d4 · a photo + a number of tables, no AI: the tray ──────────
    console.log('── 195 d4 · the tray of tables waiting for a place');
    // e2 stays: the 195.4 part below opens it.
    await seed(p, [baseEv('e3', { guests: guestsOf(300), floorPlan: { image: photo, aspect: 1.5, tablePositions: {}, elements: [] } }), await stored(p, 'e2')]);
    await p.goto(`${base}/events/e3/tables`, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[data-tour="tables.quick"]', { timeout: 30000 });
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await p.locator('[data-tour="tables.quick"] [aria-label="סוג השולחן"] button', { hasText: 'עגול ל-10' }).click();
    await p.locator('[data-tour="tables.quick"] button', { hasText: 'הכינו את השולחנות' }).click();
    await p.waitForTimeout(700);
    let e3 = await stored(p, 'e3');
    ok(e3.tables.length === 30 && Object.keys(e3.floorPlan.tablePositions || {}).length === 0,
      'thirty tables built, none spread on the photo (read from localStorage)', `${e3.tables.length} tables, ${Object.keys(e3.floorPlan.tablePositions || {}).length} placed`);
    const dockText = () => p.evaluate(() => document.querySelector('[data-tour="tables.dock"] [role="status"]')?.textContent.trim());
    ok(await dockText() === 'עוד 30 מתוך 30', 'the tray counts them: "עוד 30 מתוך 30"', await dockText());
    ok(await p.evaluate(() => !!document.querySelector('[role="group"][aria-label="מפת האולם"] img') && document.querySelectorAll('[data-tour="tables.dock"] button[data-place-for]').length === 30),
      'the map is up with the photo under it, and thirty chips wait under it');
    ok(await p.evaluate(() => ![...document.querySelectorAll('button')].some(x => /הניחו במפה|שימו את השולחנות על הצילום|פרסו את השולחנות/.test(x.textContent))),
      'no button spreads them all at once');
    const chip1 = await p.evaluate(() => document.querySelector('[data-tour="tables.dock"] button[data-place-for]')?.innerText.replace(/\s+/g, ' ').trim());
    ok(/^1 10 מקומות$/.test(chip1 || ''), 'a chip shows the table\'s number and its seats', chip1);
    await p.locator('[role="group"][aria-label="מפת האולם"]').first().evaluate(r => { document.documentElement.style.scrollBehavior = 'auto'; r.scrollIntoView({ block: 'start' }); window.scrollBy(0, -130); });
    await p.waitForTimeout(300);
    await p.screenshot({ path: `/tmp/qa-hallMerged-tray0-${phone ? 'phone' : 'desk'}.png` });
    const firstId = e3.tables[0].id, secondId = e3.tables[1].id;
    const roomSel = '[role="group"][aria-label="מפת האולם"]';
    // A free spot on the floor, on the screen, as near (fx, fy) of the room
    // as there is one (on a phone the room is wider than the screen).
    const spotAt = async (fx, fy) => p.locator(roomSel).first().evaluate((r, [fx, fy]) => {
      const q = r.getBoundingClientRect();
      let best = null;
      for (let gy = 0.1; gy <= 0.9; gy += 0.05) for (let gx = 0.1; gx <= 0.9; gx += 0.05) {
        const x = q.left + q.width * gx, y = q.top + q.height * gy;
        if (x < 16 || x > innerWidth - 16 || y < 140 || y > innerHeight - 16 || document.elementFromPoint(x, y) !== r) continue;
        const d = Math.hypot(gx - fx, gy - fy);
        if (!best || d < best.d) best = { x, y, fx: (x - q.left) / q.width, fy: (y - q.top) / q.height, d };
      }
      return best;
    }, [fx, fy]);
    if (!phone) {
      // The mouse: a chip dragged from the tray onto the map.
      // The map scrolled into view: the tray stays at the bottom of the
      // screen with it (sticky on a desktop), so the chip and the spot are
      // on the screen together.
      await p.locator(roomSel).first().evaluate(r => { document.documentElement.style.scrollBehavior = 'auto'; r.scrollIntoView({ block: 'start' }); window.scrollBy(0, -130); });
      await p.waitForTimeout(200);
      const chip = p.locator(`[data-tour="tables.dock"] button[data-place-for="${firstId}"]`);
      const roomBox = await p.locator(roomSel).first().boundingBox();
      const cb = await chip.boundingBox();
      const target = { x: roomBox.x + roomBox.width * 0.3, y: roomBox.y + roomBox.height * 0.4 };
      const chipOwn = await p.evaluate(([x, y, id]) => document.elementFromPoint(x, y)?.closest('[data-place-for]')?.getAttribute('data-place-for') === id, [cb.x + cb.width / 2, cb.y + cb.height / 2, firstId]);
      ok(target.y > 110 && chipOwn && cb.y + cb.height <= 900, 'the chip (in the tray, stuck to the bottom) and the spot are on the screen together',
        `spot y ${Math.round(target.y)}, chip ${Math.round(cb.y)}–${Math.round(cb.y + cb.height)}, own ${chipOwn}`);
      await p.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2); await p.mouse.down();
      for (let i = 1; i <= 10; i++) await p.mouse.move(cb.x + cb.width / 2 + (target.x - cb.x - cb.width / 2) * i / 10, cb.y + cb.height / 2 + (target.y - cb.y - cb.height / 2) * i / 10);
      const mid = await p.evaluate((sel) => ({ ghost: !!document.querySelector('body > div[aria-hidden="true"] svg'), over: document.querySelector(sel).hasAttribute('data-drop-over') }), roomSel);
      ok(mid.ghost && mid.over, 'while dragged, the table\'s drawing follows the mouse and the map is marked', JSON.stringify(mid));
      await p.mouse.up(); await p.waitForTimeout(600);
      e3 = await stored(p, 'e3');
      const pos = e3.floorPlan.tablePositions[firstId];
      ok(!!pos && Math.abs(pos.x - 0.3) < 0.01 && Math.abs(pos.y - 0.4) < 0.01, 'dropped where it was let go (read from localStorage)', JSON.stringify(pos));
      ok(await p.evaluate(() => !document.querySelector('body > div[aria-hidden="true"] svg') && !document.querySelector('dialog[open]')), 'the drawing is gone, no sheet opened');
    } else {
      // A finger: tap the chip, then tap its spot.
      const chip = p.locator(`[data-tour="tables.dock"] button[data-place-for="${firstId}"]`);
      await chip.scrollIntoViewIfNeeded();
      const cb = await chip.boundingBox();
      // The build's toast stands over the tray for a few seconds on a phone.
      await p.waitForFunction(() => !document.querySelector('[class*="_toast_"]'), null, { timeout: 12000 }).catch(() => {});
      await p.touchscreen.tap(cb.x + cb.width / 2, cb.y + cb.height / 2);
      await p.waitForTimeout(800);
      const st = await p.evaluate((id) => ({ pressed: document.querySelector(`[data-place-for="${id}"]`)?.getAttribute('aria-pressed'),
        hint: document.querySelector('p[role="status"][class*="placeHint"]')?.textContent || '' }), firstId);
      ok(st.pressed === 'true' && /לחצו במפה איפה לשים את "שולחן 1"/.test(st.hint), 'a tap on the chip chooses the table and says to tap its spot', JSON.stringify(st));
      const spot = await spotAt(0.5, 0.6);
      await p.touchscreen.tap(spot.x, spot.y);
      await p.waitForTimeout(700);
      e3 = await stored(p, 'e3');
      const pos = e3.floorPlan.tablePositions[firstId];
      ok(!!spot && !!pos && Math.abs(pos.x - spot.fx) < 0.01 && Math.abs(pos.y - spot.fy) < 0.01, 'the tap on the map puts it there (read from localStorage)', JSON.stringify({ pos, spot }));
      const sm = await small(p, '[data-tour="tables.dock"] button');
      ok(sm.length === 0, 'every chip in the tray ≥ 44px', JSON.stringify(sm.slice(0, 5)));
    }
    ok(await dockText() === 'עוד 29 מתוך 30', 'the counter goes down: "עוד 29 מתוך 30"', await dockText());
    ok(await p.evaluate((id) => !!document.querySelector(`[role="group"][aria-label="מפת האולם"] [data-table-id="${id}"]`) && !document.querySelector(`[data-place-for="${id}"]`), firstId),
      'it is drawn on the map, and gone from the tray');
    const c5 = await contrastOf(p, '[data-tour="tables.dock"] h3, [data-tour="tables.dock"] [role="status"], [data-tour="tables.dock"] p span, [data-tour="tables.dock"] button small');
    ok(c5.length >= 4 && c5.every(c => c.ratio >= 4.5), 'the tray\'s text ≥ 4.5:1 on its real ground', c5.slice(0, 6).map(c => c.ratio).join(' '));
    // Kept: after a reload it is still there.
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector(roomSel, { timeout: 30000 });
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    ok(await p.evaluate((id) => !!document.querySelector(`[role="group"][aria-label="מפת האולם"] [data-table-id="${id}"]`), firstId) && await dockText() === 'עוד 29 מתוך 30',
      'after a reload: still on the map, still 29 waiting');
    // "הורידו מהמפה": back to the tray.
    await p.locator(`${roomSel} [data-table-id="${firstId}"] > button`).click();
    await p.waitForTimeout(300);
    await p.locator('dialog[open] button', { hasText: 'הורידו מהמפה' }).click();
    await p.waitForTimeout(500);
    e3 = await stored(p, 'e3');
    ok(!e3.floorPlan.tablePositions[firstId] && await dockText() === 'עוד 30 מתוך 30' && await p.evaluate((id) => !!document.querySelector(`[data-place-for="${id}"]`), firstId),
      '"הורידו מהמפה" puts it back in the tray (localStorage, counter, chip)', await dockText());
    void secondId;
    pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined"', JSON.stringify(pc));
    await p.screenshot({ path: `/tmp/qa-hallMerged-tray-${phone ? 'phone' : 'desk'}.png` });

    // ── 195 d7 · a fixture deleted, "החזירו" for 6 seconds ──────────────
    console.log('── 195 d7 · deleting a fixture can be undone for 6 seconds');
    await p.locator('[data-tour="tables.fixtures"] button', { hasText: 'במה' }).first().click();
    await p.waitForTimeout(400);
    // Its own name and size first — "exactly" means those too.
    await p.locator(`${roomSel} button[aria-label^="במה —"]`).click();
    await p.waitForTimeout(300);
    await p.locator('dialog[open] #fixture-name').fill('במה ללהקה');
    await p.locator('dialog[open] button', { hasText: 'סיימתי' }).click();
    await p.waitForTimeout(400);
    const stage0 = (await stored(p, 'e3')).floorPlan.elements.find(el => el.kind === 'stage');
    ok(stage0?.label === 'במה ללהקה', 'a stage on the map, named', JSON.stringify(stage0));
    const delStage = async () => {
      await p.locator(`${roomSel} button[aria-label^="במה ללהקה —"]`).click();
      await p.waitForTimeout(300);
      await p.locator('dialog[open] button', { hasText: 'מחקו מהמפה' }).click();
      await p.waitForTimeout(300);
    };
    await delStage();
    let els = (await stored(p, 'e3')).floorPlan.elements;
    const offer = await p.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'החזירו');
      const r = b?.getBoundingClientRect();
      return { text: b?.parentElement?.innerText.replace(/\s+/g, ' '), focused: document.activeElement === b, w: r?.width, h: r?.height, bottom: r && innerHeight - r.bottom };
    });
    ok(els.length === 0 && /מחקנו את "במה ללהקה" מהמפה/.test(offer.text || ''), 'deleted — and "החזירו" is offered', JSON.stringify(offer));
    ok(offer.w >= 44 && offer.h >= 44 && offer.focused, '"החזירו" ≥ 44px, and has the focus (the fixture that opened the sheet is gone)', JSON.stringify(offer));
    const c6 = await contrastOf(p, '[class*="undoBar"] span, [class*="undoBar"] button');
    ok(c6.length === 2 && c6.every(c => c.ratio >= 4.5), 'the offer\'s text ≥ 4.5:1 on its own ground', c6.map(c => c.ratio).join(' '));
    await p.waitForTimeout(2500);
    await p.locator('button', { hasText: 'החזירו' }).click();
    await p.waitForTimeout(400);
    els = (await stored(p, 'e3')).floorPlan.elements;
    ok(els.length === 1 && JSON.stringify(els[0]) === JSON.stringify(stage0), 'within 6 seconds "החזירו" brings it back exactly (read from localStorage)', JSON.stringify(els[0]));
    ok(await p.evaluate(() => !!document.querySelector('[role="group"][aria-label="מפת האולם"] button[aria-label^="במה ללהקה —"]')), 'and it is drawn on the map again');
    await delStage();
    await p.waitForTimeout(6300);
    els = (await stored(p, 'e3')).floorPlan.elements;
    ok(els.length === 0 && await p.evaluate(() => ![...document.querySelectorAll('button')].some(x => x.textContent.trim() === 'החזירו')),
      'after 6 seconds the offer is gone, and the stage stays deleted');
    pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined"', JSON.stringify(pc));

    // ── 195.4 · "אילוצים והעדפות" ───────────────────────────────────────
    if (process.env.ONLY_HALL !== '1') {
    console.log('── 195.4 · אילוצים והעדפות');
    await p.goto(`${base}/events/e2/constraints`, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('h1', { timeout: 30000 });
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    const cs = await p.evaluate(() => {
      const h1 = document.querySelector('h1')?.textContent.trim();
      const h2 = [...document.querySelectorAll('main h2')].map(h => ({ t: h.textContent.trim(), y: h.getBoundingClientRect().top + scrollY }));
      const nav = [...document.querySelectorAll('[data-nav="constraints"]')].map(n => n.textContent.trim());
      return { h1, h2, nav, groupsOnTables: false };
    });
    ok(cs.h1 === 'אילוצים והעדפות', 'the screen is called "אילוצים והעדפות"', cs.h1);
    ok(cs.nav.some(t => /אילוצים והעדפות/.test(t)), 'and the nav says so', cs.nav.join(' | '));
    const prefsH = cs.h2.find(h => /^העדפות/.test(h.t)), consH = cs.h2.find(h => /^אילוצים/.test(h.t));
    ok(!!prefsH && !!consH && prefsH.y < consH.y, 'two parts, preferences first, then constraints', cs.h2.map(h => h.t).join(' | '));
    // A group put at a table from its sheet.
    await p.locator('[data-tour="constraints.prefs"] button', { hasText: 'משפחה של אמא' }).first().click();
    await p.waitForTimeout(300);
    await p.locator('dialog[open] button', { hasText: 'שולחן 2' }).first().click();
    await p.waitForTimeout(300);
    let ec = await stored(p, 'e2');
    ok(ec.tables.find(t => t.id === 'L2')?.prefer?.group === 'משפחה של אמא', 'the group\'s sheet puts it at "שולחן 2" — read from localStorage',
      JSON.stringify(ec.tables.find(t => t.id === 'L2')?.prefer));
    if (phone) {
      console.log('    (pointer: coarse) now:', await p.evaluate(() => matchMedia('(pointer: coarse)').matches));
      const sm = await small(p, 'dialog[open] button');
      ok(sm.length === 0, 'every control in the group\'s sheet ≥ 44px', JSON.stringify(sm.slice(0, 5)));
    }
    await p.locator('dialog[open] button', { hasText: 'סיימתי' }).first().click();
    await p.waitForTimeout(300);
    const tag = await p.evaluate(() => [...document.querySelectorAll('[data-tour="constraints.prefs"] li')].map(li => li.innerText.replace(/\s+/g, ' ')).find(t => /משפחה של אמא/.test(t)));
    ok(/בשולחן 2/.test(tag || ''), 'the group says where it sits', tag);
    const c4 = await contrastOf(p, '[data-tour="constraints.prefs"] p, [data-tour="constraints.prefs"] li span, main h2');
    ok(c4.every(c => c.ratio >= 4.5), 'the preferences part ≥ 4.5:1 on its real ground', c4.map(c => c.ratio).join(' '));
    pc = await pageChecks(p);
    ok(!pc.sideways && pc.undef === 0, 'no sideways scroll, no class="undefined"', JSON.stringify(pc));
    await p.screenshot({ path: `/tmp/qa-hallMerged-prefs-${phone ? 'phone' : 'desk'}.png` });
    // The hall no longer carries the groups.
    await p.goto(`${base}/events/e2/tables`, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[data-tour="tables.steps"]', { timeout: 30000 });
    ok(await p.evaluate(() => !document.querySelector('[data-tour="tables.groups"]') && !/הקבוצות שלכם/.test(document.body.innerText)), 'the tables screen no longer has "הקבוצות שלכם"');
    }

    ok(errs.length === 0, 'no page errors, no console errors', errs.join(' | '));
    await ctx.close();
  }
} finally {
  await b.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
