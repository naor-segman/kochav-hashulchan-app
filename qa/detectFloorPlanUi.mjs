// Venue-map detection, client side (WORKPLAN 158) — driven in a real browser.
//
// The real signed-in path: a dev server pointed at a Supabase host that does
// not exist, a session in localStorage, and the detect-floor-plan function
// answered here with the shape the function now returns. What is measured:
//   • the REQUEST carries the sketch's pixel size and its real MIME type —
//     without them the model is asked for percentages, which it places worse;
//   • after "הוסיפו", what landed in localStorage: the venue's own numbering,
//     our shapes, each table's angle and size, the fixtures, the proportions.
//
//   node qa/detectFloorPlanUi.mjs      (starts and stops its own dev server)
import { createRequire } from 'module';
import { startDev } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium } = require('playwright');

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

// What the function returns for a two-table hall (see normalizeDetection).
const ANSWER = {
  planType: 'event_hall', aspect: 1.25, totalDetected: 3, note: null, remaining: 9,
  tables: [
    { index: 1, seats: 12, shape: 'rect', label: '7', seatsEstimated: false, confidence: 'high', x: 25, y: 25, len: 10, wid: 4, angle: 90 },
    { index: 2, seats: 10, shape: 'round', label: 'רזרבה 2', seatsEstimated: false, confidence: 'high', x: 50, y: 50, len: 6, wid: 6, angle: 0 },
    { index: 3, seats: 8, shape: 'square', label: null, seatsEstimated: true, confidence: 'low', x: 75, y: 50, len: 5, wid: 5, angle: 0 },
  ],
  elements: [
    { kind: 'dancefloor', label: 'רחבת ריקודים', x: 50, y: 75, len: 30, wid: 20, angle: 0 },
    { kind: 'other', label: 'פסנתר', x: 90, y: 12, len: 5, wid: 4, angle: 0 },
  ],
};

const ev = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01',
  guests: [], seating: {}, constraints: [], tasks: [], vendors: [],
  // One table already called "שולחן 7": the map's 7 must not duplicate it.
  tables: [{ id: 't-old', name: 'שולחן 7', capacity: 10, type: 'regular', shape: 'round' }],
  tokens: { rsvp: 'r', invite: 'i', gift: 'g', album: 'a', hostess: 'h', collab: 'c' },
  createdAt: 1, updatedAt: 1,
  // 164 — AI use is counted per event in the cloud: no cloud id, no request.
  cloudId: '44444444-4444-4444-8444-444444444444',
};

const { base, stop } = await startDev(5194, {
  VITE_SUPABASE_URL: 'https://stub.supabase.co', VITE_SUPABASE_ANON_KEY: 'stub-anon-key',
});
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

try {
  const p = await b.newPage({ viewport: { width: 1280, height: 950 } });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  let sent = null;
  await p.route('**/stub.supabase.co/**', async (route) => {
    const req = route.request();
    if (req.url().includes('/functions/v1/detect-floor-plan')) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
      sent = JSON.parse(req.postData() || '{}');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(ANSWER) });
    }
    // The event carries a cloud id (164), and an empty, authoritative events
    // list would read as "deleted elsewhere" and drop it — so the cloud read
    // fails, and the app keeps its local view, as it does offline.
    if (req.url().includes('/rest/v1/events') && req.method() === 'GET') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: req.url().includes('/rest/v1/') ? '[]' : '{}' });
  });

  await p.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(p);
  // A real JPEG of a known size, drawn here — 500×400 — so the size the
  // request reports can be checked against something.
  const image = await p.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 500; c.height = 400;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 500, 400);
    x.strokeRect(100, 80, 40, 100);
    return c.toDataURL('image/jpeg', 0.8);
  });
  await p.evaluate(() => {
    const year = Math.floor(Date.now() / 1000) + 31_536_000;
    localStorage.setItem('sb-stub-auth-token', JSON.stringify({
      access_token: 'stub-access', refresh_token: 'stub-refresh', token_type: 'bearer',
      expires_in: 31_536_000, expires_at: year,
      user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'host@example.com', app_metadata: {}, user_metadata: {} },
    }));
  });
  const seeded = { ...ev, floorPlan: { image, tablePositions: { 't-old': { x: 0.1, y: 0.9 } }, elements: [] } };
  for (const k of ['kochav_hashulchan_v1::u_u-host', 'kochav_hashulchan_v1']) {
    await p.evaluate(([key, e]) => localStorage.setItem(key, JSON.stringify({ events: [e], activeEventId: 'e1' })), [k, seeded]);
  }
  await assertSeedHeld(p, ['kochav_hashulchan_v1::u_u-host', 'kochav_hashulchan_v1']);
  await p.goto(`${base}/events/e1/tables`, { waitUntil: 'domcontentloaded' });
  // Waits on what the step needs, not on a clock: a cold dev server compiles
  // the screen on first visit, and 2.5 s was not always enough (1 run in 5).
  // 195.3: the sketch tab is part of the hall — a photo on the device whose
  // tables were placed by hand offers "זהו את השולחנות בצילום" right there.
  await p.waitForFunction(() => [...document.querySelectorAll('button')].some(x => /זהו את השולחנות בצילום/.test(x.textContent)), null, { timeout: 30000 }).catch(() => {});
  // A tour may open over the hall on first visit — close it.
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);

  console.log('── the request');
  const clicked = await p.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(x => /זהו את השולחנות בצילום/.test(x.textContent));
    if (!btn || btn.disabled) return btn ? 'disabled' : 'missing';
    btn.click(); return 'clicked';
  });
  ok(clicked === 'clicked', 'the detect button is there and enabled', clicked);
  await p.waitForFunction(() => /ככה זיהינו את האולם/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  ok(sent?.width === 500 && sent?.height === 400, 'the sketch\'s pixel size goes with it', JSON.stringify(sent && { w: sent.width, h: sent.height }));
  ok(sent?.eventId === '44444444-4444-4444-8444-444444444444', '164: the event\'s cloud id goes with it (the cap is per event)', String(sent?.eventId));
  ok(sent?.mimeType === 'image/jpeg' && typeof sent?.imageBase64 === 'string' && !sent.imageBase64.startsWith('data:'),
     'its real MIME type, and the bare base64', sent?.mimeType);

  console.log('── after "להוסיף" and "נכון"');
  // The confirm screen, as for an upload: here the tables are ADDED to the one
  // already in the hall (the sketch's old detection always added).
  const added = await p.evaluate(() => {
    const d = document.querySelector('dialog[open]');
    const add = [...(d?.querySelectorAll('label') || [])].find(l => /להוסיף את מה שזוהה/.test(l.textContent))?.querySelector('input');
    add?.click();
    const btn = [...(d?.querySelectorAll('button') || [])].find(x => /נכון — בנו את האולם/.test(x.textContent));
    btn?.click(); return !!(add && btn);
  });
  ok(added, 'the confirm screen, with "add to the tables there"');
  await p.waitForTimeout(1200);
  const st = await p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host') || '{"events":[]}').events.find(e => e.id === 'e1'))
    ?? { tables: [], floorPlan: { tablePositions: {}, elements: [] } };
  const fresh = st.tables.filter(t => t.id !== 't-old');
  ok(fresh.length === 3, 'three tables added', String(fresh.length));
  const names = fresh.map(t => t.name);
  // Found by shape, not by position: the new tables are stored in number order
  // (owner 11.12), not in the order the map was read.
  const rect = fresh.find(t => t.shape === 'rect'), round = fresh.find(t => t.shape === 'round');
  ok(names.includes('רזרבה 2') && !names.includes('שולחן 7') && new Set(st.tables.map(t => t.name)).size === st.tables.length,
     'the venue\'s own names, never a duplicate of one already in the hall', names.join(' | '));
  ok(names.join(' | ') === 'רזרבה 2 | שולחן 8 | שולחן 9', 'and in number order', names.join(' | '));
  ok([...fresh.map(t => t.shape)].sort().join() === 'rect,round,square' && rect?.type === 'knight' && rect?.capacity === 12,
     'our shapes; a long table is a knight\'s; its seats', fresh.map(t => `${t.shape}/${t.type}/${t.capacity}`).join(' '));
  const pos = rect && st.floorPlan.tablePositions[rect.id];
  ok(pos && pos.x === 0.25 && pos.y === 0.25 && pos.angle === 90 && pos.len === 0.1 && pos.wid === 0.04,
     'position, angle and size stored', JSON.stringify(pos));
  ok(!!round && !('angle' in st.floorPlan.tablePositions[round.id]), 'a round table stores no angle');
  ok(JSON.stringify(st.floorPlan.tablePositions['t-old']) === JSON.stringify({ x: 0.1, y: 0.9 }), 'the table already placed is untouched');
  const els = st.floorPlan.elements;
  ok(els.length === 2 && els[0].kind === 'dancefloor' && els[1].kind === 'other' && els[1].label === 'פסנתר' && els[0].len === 0.3,
     'fixtures stored — ours, and "other" with the map\'s word for it', JSON.stringify(els.map(e => [e.kind, e.label, e.len])));
  ok(st.floorPlan.aspect === 1.25, 'the map\'s proportions stored', String(st.floorPlan.aspect));
  ok(errs.length === 0, 'no page errors', errs.join(' | '));

  console.log('── uploading a sketch stores its proportions');
  // A 600×300 PNG made in the page, put through the real file input.
  const png = await p.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 600; c.height = 300;
    c.getContext('2d').fillRect(10, 10, 50, 50);
    return c.toDataURL('image/png').split(',')[1];
  });
  const bare = { ...ev, id: 'e2', tables: [] };
  await p.evaluate((e) => {
    for (const key of ['kochav_hashulchan_v1::u_u-host', 'kochav_hashulchan_v1']) {
      const s = JSON.parse(localStorage.getItem(key) || '{"events":[]}');
      s.events = [...s.events.filter(x => x.id !== e.id), e]; s.activeEventId = e.id;
      localStorage.setItem(key, JSON.stringify(s));
    }
  }, bare);
  await p.goto(`${base}/events/e2/tables`, { waitUntil: 'domcontentloaded' });
  // 195.3: the photo alone (the gate's "להעלות רק את הצילום") — no reading.
  await p.waitForSelector('[data-testid="hall-photo-file"]', { state: 'attached', timeout: 30000 }).catch(() => {});
  await p.keyboard.press('Escape');
  const input = await p.$('[data-testid="hall-photo-file"]');
  ok(!!input, 'there is a photo input on the empty hall');
  if (input) {
    await input.setInputFiles({ name: 'hall.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await p.waitForTimeout(1500);
    const fp = await p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host')).events.find(e => e.id === 'e2')?.floorPlan);
    ok(fp?.aspect === 2 && /^data:image\/jpeg;base64,/.test(fp?.image ?? ''), 'aspect 2 for a 600×300 sketch, image stored', String(fp?.aspect));
  }

  // ── 158 step 3: the hall's own upload and "ככה זיהינו את האולם — נכון?" ──
  for (const [w, label] of [[1280, 'desktop'], [390, 'phone']]) {
    console.log(`── the hall: upload the venue's map, confirm (${label})`);
    await p.setViewportSize({ width: w, height: 900 });
    const guestsOf = (n) => Array.from({ length: n }, (_, i) => ({ id: 'g' + i, name: 'אורח ' + i, count: 1, rsvp: 'confirmed', side: 'bride' }));
    const fresh3 = { ...ev, id: 'e3', tables: [], guests: guestsOf(20), floorPlan: null };
    await p.evaluate((e) => {
      for (const key of ['kochav_hashulchan_v1::u_u-host', 'kochav_hashulchan_v1']) {
        const s = JSON.parse(localStorage.getItem(key) || '{"events":[]}');
        s.events = [...s.events.filter(x => x.id !== e.id), e]; s.activeEventId = e.id;
        localStorage.setItem(key, JSON.stringify(s));
      }
    }, fresh3);
    sent = null;
    await p.goto(`${base}/events/e3/tables`, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[data-testid="hall-map-file"]', { state: 'attached', timeout: 30000 }).catch(() => {});
    await p.keyboard.press('Escape');
    const big = await p.evaluate(() => !![...document.querySelectorAll('button')].find(x => /יש לכם מפה מהאולם/.test(x.textContent)));
    ok(big, 'the empty hall offers "יש לכם מפה מהאולם?"');
    const hallPng = await p.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 800; c.height = 640;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 800, 640); x.strokeRect(50, 50, 100, 40);
      return c.toDataURL('image/png').split(',')[1];
    });
    await (await p.$('[data-testid="hall-map-file"]')).setInputFiles({ name: 'venue.png', mimeType: 'image/png', buffer: Buffer.from(hallPng, 'base64') });
    await p.waitForFunction(() => /ככה זיהינו את האולם/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
    ok(sent?.width === 800 && sent?.height === 640, 'the map went for reading with its size', JSON.stringify(sent && [sent.width, sent.height]));
    const review = await p.evaluate(() => {
      const d = document.querySelector('dialog[open]');
      return d && { text: d.innerText.replace(/\s+/g, ' '), tables: [...d.querySelectorAll('[aria-label="מפת האולם"] button')].filter(b => /מתוך/.test(b.getAttribute('aria-label') || '')).length,
        reserve: [...d.querySelectorAll('[aria-label="מפת האולם"] button')].some(b => /^רזרבה 2, רזרבה,/.test(b.getAttribute('aria-label') || '') && /רזרבה/.test(b.innerText)) };
    });
    ok(review && /3 שולחנות · 30 מקומות/.test(review.text) && /רחבת ריקודים/.test(review.text),
       'the summary: 3 tables, 30 seats, the dance floor', review?.text.slice(0, 120));
    ok(review?.tables === 3 && /שולחן אחד מסומן/.test(review?.text), 'drawn in our symbols; the unsure table is flagged', String(review?.tables));
    ok(review?.reserve, '187a: the venue\'s reserve table says "רזרבה" on the plan');

    // 187d — a fixture is fixed in place too: the piano becomes a bar.
    await p.evaluate(() => [...document.querySelectorAll('dialog[open] [aria-label="מפת האולם"] button')].find(x => /^פסנתר — לחצו לעריכה/.test(x.getAttribute('aria-label') || ''))?.click());
    await p.waitForTimeout(300);
    const fxOpen = await p.evaluate(() => !!document.querySelector('dialog[open][aria-label="פסנתר"]'));
    await p.evaluate(() => [...document.querySelectorAll('dialog[open][aria-label="פסנתר"] button')].find(x => x.textContent.trim() === 'בר')?.click());
    await p.evaluate(() => [...document.querySelectorAll('dialog[open][aria-label="פסנתר"] button')].find(x => x.textContent.trim() === 'סיימתי')?.click());
    await p.waitForTimeout(300);
    ok(fxOpen, '187d: a fixture on the confirm screen opens for editing');
    await p.screenshot({ path: `/tmp/qa-hallDetect-${label}.png` });
    ok(await p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); return window.scrollX === 0; }), 'no sideways page scroll');

    // Fix the unsure table: one seat more.
    await p.evaluate(() => [...document.querySelectorAll('dialog[open] [aria-label="מפת האולם"] button')].find(x => /כדאי לבדוק/.test(x.getAttribute('aria-label')))?.click());
    await p.waitForTimeout(400);
    await p.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => x.getAttribute('aria-label') === 'יותר מקומות')?.click());
    await p.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => x.textContent.trim() === 'סיימתי')?.click());
    await p.waitForTimeout(300);
    const after = await p.evaluate(() => document.querySelector('dialog[open]')?.innerText.replace(/\s+/g, ' '));
    ok(/31 מקומות/.test(after || '') && !/מסומן/.test(after || ''), 'a fix in place: 31 seats, nothing flagged any more', (after || '').slice(0, 90));
    let before = await p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host')).events.find(e => e.id === 'e3'));
    ok(before.tables.length === 0 && /^data:image\/jpeg/.test(before.floorPlan?.image || '') && before.floorPlan.aspect === 1.25,
       'nothing written before "נכון" — except the sketch itself', `${before.tables.length} tables, aspect ${before.floorPlan?.aspect}`);
    await p.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => /נכון — בנו את האולם/.test(x.textContent))?.click());
    await p.waitForTimeout(800);
    const done = await p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host')).events.find(e => e.id === 'e3'));
    // In number order (owner 11.12): רזרבה 2, שולחן 7, שולחן 8 — not the order the map was read in.
    ok(done.tables.length === 3 && done.tables.map(t => `${t.name}/${t.capacity}`).join() === 'רזרבה 2/10,שולחן 7/12,שולחן 8/9' && done.floorPlan.elements.length === 2,
       'after "נכון": three tables with the fix, in number order, the fixtures', done.tables.map(t => `${t.name}/${t.capacity}`).join(' '));
    ok(done.tables[0].reserve === true && !done.tables[1].reserve, '187a: the reserve table is stored as reserve');
    ok(done.floorPlan.elements.find(el => el.label === 'פסנתר')?.kind === 'bar', '187d: the fixture\'s fix is stored', JSON.stringify(done.floorPlan.elements.map(el => el.kind)));
    const drawn = await p.evaluate(() => !document.querySelector('dialog[open]') && [...document.querySelectorAll('[aria-label="מפת האולם"] button')].filter(b => /מתוך/.test(b.getAttribute('aria-label') || '')).length);
    ok(drawn === 3, 'the hall is now drawn as the map', String(drawn));
    // 187b — every table carries its count; a small one in the short form,
    // whose numbers must PAINT in reading order (bug class 7: measure the
    // visual order with Range rects, not the DOM).
    const counts = await p.evaluate(() => [...document.querySelectorAll('[aria-label="מפת האולם"] button')]
      .filter(b => /מתוך/.test(b.getAttribute('aria-label') || '')).map(b => {
        const short = [...b.querySelectorAll('bdi')].find(x => /^\d+\/\d+$/.test(x.textContent));
        if (!short) return { long: /\d+ מתוך \d+/.test(b.innerText) };
        // React writes {full}/{cap} as three text nodes: measure each.
        const nodes = [...short.childNodes].filter(n => n.nodeType === 3 && n.textContent);
        const left = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().left; };
        const xs = nodes.map(left);
        return { short: short.textContent, inOrder: xs.every((x, i) => i === 0 || x > xs[i - 1]) };
      }));
    ok(counts.length === 3 && counts.every(c => c.long || (c.short && c.inOrder)), '187b: every table shows its count, the short form painted in order',
       JSON.stringify(counts));
    await p.screenshot({ path: `/tmp/qa-hallDetect-built-${label}.png` });
  }

  console.log('── a hall that already has tables and seated guests');
  await p.setViewportSize({ width: 1280, height: 900 });
  const busy = { ...ev, id: 'e4', guests: [{ id: 'g1', name: 'דנה', count: 3, rsvp: 'confirmed' }],
    tables: [{ id: 'a1', name: 'שולחן 1', capacity: 10, shape: 'round' }], seating: { g1: 'a1' }, floorPlan: null };
  await p.evaluate((e) => {
    for (const key of ['kochav_hashulchan_v1::u_u-host', 'kochav_hashulchan_v1']) {
      const s = JSON.parse(localStorage.getItem(key) || '{"events":[]}');
      s.events = [...s.events.filter(x => x.id !== e.id), e]; s.activeEventId = e.id;
      localStorage.setItem(key, JSON.stringify(s));
    }
  }, busy);
  await p.goto(`${base}/events/e4/tables`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-testid="hall-map-file"]', { state: 'attached', timeout: 30000 }).catch(() => {});
  await p.keyboard.press('Escape');
  const png2 = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 500; c.height = 400; return c.toDataURL('image/png').split(',')[1]; });
  await (await p.$('[data-testid="hall-map-file"]')).setInputFiles({ name: 'v.png', mimeType: 'image/png', buffer: Buffer.from(png2, 'base64') });
  await p.waitForFunction(() => /ככה זיהינו את האולם/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  const mode = await p.evaluate(() => document.querySelector('dialog[open] fieldset')?.innerText.replace(/\s+/g, ' '));
  ok(/כבר יש שולחן אחד/.test(mode || '') && /3 מקומות שכבר שובצו יחזרו/.test(mode || ''), 'asks replace or add, and says who goes back to waiting', mode);
  await p.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => /נכון — בנו את האולם/.test(x.textContent))?.click());
  await p.waitForTimeout(800);
  const rep = await p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host')).events.find(e => e.id === 'e4'));
  ok(rep.tables.length === 3 && !rep.tables.some(t => t.id === 'a1') && Object.keys(rep.seating).length === 0 && rep.guests.length === 1,
     'replace (the default): the old table goes, its guest back to waiting, the guest kept', `${rep.tables.length} tables, seating ${JSON.stringify(rep.seating)}`);
  ok(errs.length === 0, 'no page errors (whole run)', errs.join(' | '));
} finally {
  await b.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
