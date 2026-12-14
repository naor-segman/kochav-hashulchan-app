// 138 — the personal guest link, in a real browser, on an iPhone 13 and at
// 1440×900. Built with VITE_SUPABASE_URL pointed at a host this harness answers
// itself (the qa/guestPages.mjs way), so the REAL guest code path runs:
// fetchEventByToken, personal_guest_by_token, mark_personal_link_viewed and
// submit_rsvp_by_token go over the wire and are read back here.
//
//   guest   /rsvp, /invitation, /invite opened with ?p=: greeted by name (the
//           light default, or the host's own line — 13.12), the
//           form prefilled, the answer carries guest_token, the open stamped;
//           the same pages without p: no greeting, no stamp, no token
//   host    the guest list's "קישור אישי" block and the RSVP screen's "מי עוד
//           לא ענה" card (seed-rich): no sideways scroll, every button tappable
//           at its centre (elementFromPoint — hit areas grow with ::after)
//   signed  the host SIGNED IN (a stored session; guest_link_views and
//           rsvp_responses answered here) — added after the 13.12 review,
//           which found the chips and the auto-apply never ran in a browser:
//           "צפה בהזמנה" / "לא פתח" only for a pending guest whose link was
//           SENT; a personal answer applied with no phone; a forwarded one
//           waits; "לא" / "כן" on the messages screen, read back from
//           localStorage; a party of 25 sent as 25; "החליפו קישור" (13.12):
//           a new token in localStorage and on the wire, the send forgotten,
//           the OLD link greets nobody and the NEW one greets the guest
//
//   node qa/guestLink.mjs            (GL_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';

import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.GL_PORT || 5832);
const SUPA = 'http://127.0.0.1:5839';     // never served — every request to it is answered below
const SEED = process.env.SEED_RICH || '/tmp/claude-0/s/094327049041/scratchpad/audit/seed-rich.json';
const T = 'pA1b2C3d4E5f6G7h8I9j0K';

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const EV = {
  id: '11111111-1111-4111-8111-111111111111', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2099-06-01',
  venue: 'אולמי הגן, רחובות', bride_name: 'דנה', groom_name: 'יוסי',
  rsvp_token: 'rsvp-ok-1', invite_token: 'inv-ok-1', gift_token: 'gift-ok-1',
  site: { enabled: true, themeKey: 'rose', fontKey: 'serif', sections: {} },
  announcements: { invitation: { themeKey: 'rose', enabled: true, layout: 'card', showRsvp: true, showSite: true, headline: 'מתחתנים' } },
};
// A long family name: the greeting must wrap, never widen the page.
const GUEST = { name: 'משפחת אלכסנדרוביץ׳-רוזנבלום-בן־שושן', count: 4, status: null, meal: null, companions: ['רותי', 'נועם', 'אורי'] };
// Invited for more than the general form's 20 (review 13.12).
const T25 = 'p25b2C3d4E5f6G7h8I9j0K';
const GUEST25 = { name: 'משפחת גדולה', count: 25, status: null, meal: null, companions: [] };
// A host who wrote their own greeting line (owner 13.12).
const TG = 'pGrb2C3d4E5f6G7h8I9j0K';
const GUESTG = { name: 'Dana & Yossi', count: 2, status: null, meal: null, companions: [], greeting: 'היי {שם}, איזה כיף שאתם באים 💛' };
const calls = [];
function rpc(name, args) {
  calls.push({ name, args });
  switch (name) {
    case 'public_event_by_token':     return EV;
    case 'personal_guest_by_token':   return args.guest_token === T ? GUEST : args.guest_token === T25 ? GUEST25 : args.guest_token === TG ? GUESTG : null;
    case 'mark_personal_link_viewed': return null;
    case 'submit_rsvp_by_token':      return null;
    default: return null;
  }
}

const OUT = process.env.GL_OUT || mkdtempSync(join(tmpdir(), 'guestlink-'));
if (!process.env.GL_OUT) {
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' },
  });
}
const server = await startPreview(PORT, ROOT, ['--outDir', OUT]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

const VIEWPORTS = {
  'iPhone 13': { ...devices['iPhone 13'] },
  '1440×900': { viewport: { width: 1440, height: 900 } },
};
async function context(vp) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  await ctx.route(SUPA + '/**', r => {
    const u = new URL(r.request().url());
    const m = u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/);
    if (m) {
      let args = {}; try { args = JSON.parse(r.request().postData() || '{}'); } catch { /* none */ }
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rpc(m[1], args)) });
    }
    if (u.pathname.startsWith('/auth/v1/user')) return r.fulfill({ status: 401, contentType: 'application/json', body: '{"msg":"no session"}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' });
  });
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  return ctx;
}
const hscroll = (p) => p.evaluate(() => {
  window.scrollTo({ left: -1e5, behavior: 'instant' });
  const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x;
});
/** Every visible button inside `sel`: is the element at its centre the button (or inside it)? */
const tappable = (p, sel) => p.evaluate((sel) => {
  const bad = [];
  for (const b of document.querySelectorAll(`${sel} button`)) {
    b.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!(hit && (hit === b || b.contains(hit)))) bad.push(b.textContent.trim());
  }
  return bad;
}, sel);

try {
  for (const vp of Object.keys(VIEWPORTS)) {
    console.log(`\n── guest pages @ ${vp}`);
    const ctx = await context(vp);
    const p = await ctx.newPage();

    calls.length = 0;
    await p.goto(`${server.base}/rsvp/rsvp-ok-1?p=${T}`, { waitUntil: 'networkidle' });
    const hello = p.getByText(GUEST.name, { exact: false }).first();
    await hello.waitFor({ timeout: 5000 });
    ok(await hello.isVisible(), 'RSVP: greets the guest by name');
    ok(calls.some(c => c.name === 'personal_guest_by_token' && c.args.token_type === 'rsvp' && c.args.token_value === 'rsvp-ok-1' && c.args.guest_token === T),
      'RSVP: asked personal_guest_by_token with the page\'s own token');
    ok(calls.some(c => c.name === 'mark_personal_link_viewed' && c.args.guest_token === T), 'RSVP: the open was stamped');
    ok(await hscroll(p) === 0, 'RSVP: no sideways scroll with a long family name');
    await p.getByRole('button', { name: /כן, אגיע בשמחה/ }).click();
    ok(await p.locator('#rsvp-name').inputValue() === GUEST.name, 'RSVP: name prefilled', await p.locator('#rsvp-name').inputValue());
    ok(await p.locator('#rsvp-count').inputValue() === '4', 'RSVP: party size prefilled');
    const fs = await p.locator('#rsvp-name').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    ok(vp !== 'iPhone 13' || fs >= 16, 'RSVP: name field ≥16px on a phone (no zoom on focus)', `${fs}px`);
    await p.locator('form button[type=submit]').click();
    await p.waitForTimeout(500);
    const sub = calls.find(c => c.name === 'submit_rsvp_by_token');
    ok(sub?.args.guest_token === T && sub?.args.guests_count === 4 && sub?.args.guest_name === GUEST.name,
      'RSVP: the answer went with guest_token, the prefilled name and party', JSON.stringify(sub?.args));

    calls.length = 0;
    await p.goto(`${server.base}/rsvp/rsvp-ok-1`, { waitUntil: 'networkidle' });
    await p.getByText('החתונה של דנה ויוסי').first().waitFor();
    ok(!calls.some(c => c.name === 'personal_guest_by_token' || c.name === 'mark_personal_link_viewed'), 'RSVP without p: nothing personal asked or stamped');
    ok(await p.getByText(GUEST.name).count() === 0, 'RSVP without p: no greeting');
    await p.getByRole('button', { name: /לא אוכל להגיע/ }).click();
    await p.locator('input').first().fill('אורח כללי');
    await p.locator('form button[type=submit]').click();
    await p.waitForTimeout(500);
    const gen = calls.find(c => c.name === 'submit_rsvp_by_token');
    ok(gen && !('guest_token' in gen.args) && Object.keys(gen.args).length === 8, 'RSVP without p: the old eight arguments, no guest_token', gen && Object.keys(gen.args).join(','));

    calls.length = 0;
    await p.goto(`${server.base}/invitation/inv-ok-1?p=${T}`, { waitUntil: 'networkidle' });
    await p.getByText(GUEST.name).first().waitFor({ timeout: 5000 });
    // Light, not the formal "לכבוד" (owner 13.12).
    const greet = (await p.locator('p:has(> bdi)').first().innerText()).trim();
    ok(greet === `${GUEST.name}, מחכים לכם! 🎉`, 'invitation: the default greeting, light', greet);
    ok(await p.getByText('לכבוד').count() === 0, 'invitation: no "לכבוד"');
    ok(await hscroll(p) === 0, 'invitation: no sideways scroll');
    const rsvpHref = await p.getByRole('link', { name: /אישור הגעה/ }).getAttribute('href');
    ok(rsvpHref === `/rsvp/rsvp-ok-1?p=${T}`, 'invitation: the RSVP button carries the token on', rsvpHref);
    ok(calls.some(c => c.name === 'mark_personal_link_viewed' && c.args.token_type === 'invite'), 'invitation: the open was stamped');

    await p.goto(`${server.base}/invite/inv-ok-1?p=${T}`, { waitUntil: 'networkidle' });
    await p.getByText(GUEST.name).first().waitFor({ timeout: 5000 });
    ok(await hscroll(p) === 0, 'site: greeted, no sideways scroll');

    // The host's own line, on all three pages, the name where {שם} is — a
    // Latin name in <bdi>, painted where the placeholder was (Range rects).
    for (const [where, url] of [['RSVP', `/rsvp/rsvp-ok-1?p=${TG}`], ['invitation', `/invitation/inv-ok-1?p=${TG}`], ['site', `/invite/inv-ok-1?p=${TG}`]]) {
      await p.goto(server.base + url, { waitUntil: 'networkidle' });
      await p.getByText(GUESTG.name).first().waitFor({ timeout: 5000 });
      const line = p.locator('p:has(> bdi)').first();
      const text = (await line.innerText()).trim();
      ok(text.startsWith('היי Dana & Yossi, איזה כיף שאתם באים 💛'), `${where}: the host's greeting`, text);
      // RTL: "היי" paints to the RIGHT of the name, the rest to its LEFT.
      const order = await line.evaluate((el) => {
        const bdi = el.querySelector('bdi'); const spans = [...el.children].filter(c => c.tagName === 'SPAN');
        const x = (n) => n.getBoundingClientRect();
        return { hey: x(spans[0]).left, name: x(bdi).left, nameRight: x(bdi).right, rest: x(spans[1]).right };
      });
      ok(order.hey >= order.nameRight - 1 && order.rest <= order.name + 1, `${where}: "היי" right of the name, the rest left of it`, JSON.stringify(order));
      ok(await hscroll(p) === 0, `${where}: no sideways scroll`);
    }

    calls.length = 0;
    await p.goto(`${server.base}/rsvp/rsvp-ok-1?p=${T25}`, { waitUntil: 'networkidle' });
    await p.getByText(GUEST25.name).first().waitFor({ timeout: 5000 });
    await p.getByRole('button', { name: /כן, אגיע בשמחה/ }).click();
    ok(await p.locator('#rsvp-count').inputValue() === '25', 'RSVP, party of 25: prefilled 25');
    await p.locator('form button[type=submit]').click();
    await p.waitForTimeout(500);
    const big = calls.find(c => c.name === 'submit_rsvp_by_token');
    ok(big?.args.guests_count === 25, 'RSVP, party of 25: sent as 25, not cut to 20', String(big?.args.guests_count));
    await ctx.close();
  }

  // ── host screens, seed-rich (guest mode: the sends explain, the layout is the point)
  const seed = JSON.parse(readFileSync(SEED, 'utf8'));
  const id = seed.activeEventId || seed.events[0].id;
  for (const vp of Object.keys(VIEWPORTS)) {
    console.log(`\n── host screens @ ${vp}`);
    const ctx = await context(vp);
    const p = await ctx.newPage();
    await p.goto(server.base + '/app');
    // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
    await waitForMount(p);
    await p.evaluate((s) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify(s)), seed);

    await assertSeedHeld(p);
    await p.goto(`${server.base}/events/${id}/guests`, { waitUntil: 'networkidle' });
    const edit = p.getByRole('button', { name: /^עריכה:/ }).first();
    // 20s, not 8: the first app page after the build is cold, and under load
    // it missed 8s twice in a row (13.12) with nothing wrong on the page.
    try { await edit.waitFor({ timeout: 20000 }); } catch (e) {
      console.log('  FAIL guest list did not load:', p.url(), (await p.evaluate(() => document.body.innerText)).slice(0, 300));
      throw e;
    }
    await edit.click();
    const block = p.locator('[data-tour="guests.personal"]');
    await block.waitFor({ timeout: 5000 });
    ok(await block.isVisible(), 'guest list: the edit form has its "קישור אישי" block');
    ok(await hscroll(p) === 0, 'guest list: no sideways scroll with the block open');
    const badG = await tappable(p, '[data-tour="guests.personal"]');
    ok(badG.length === 0, 'guest list: every personal-link button is hit at its centre', badG.join(' | '));
    // In guest mode the copy explains instead of copying a dead link.
    await block.getByRole('button', { name: /העתיקו קישור אישי/ }).click();
    await p.waitForTimeout(300);
    ok(await p.getByRole('alertdialog', { name: 'נדרש חשבון לשיתוף' }).count() > 0, 'guest list: with no account, copy opens the explanation');
    const minted = await p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events.some(e => e.guests.some(g => g.linkToken)));
    ok(!minted, 'guest list: and no token was minted (read back from localStorage)');

    // The greeting field (owner 13.12), in both editors: prefilled with the
    // default, typed into, read back from localStorage.
    for (const [where, path] of [['invitation editor', 'announce'], ['site editor', 'site']]) {
      await p.goto(`${server.base}/events/${id}/${path}`, { waitUntil: 'networkidle' });
      const field = p.getByLabel(/^פנייה אישית לאורח/);
      await field.waitFor({ timeout: 8000 });
      await field.scrollIntoViewIfNeeded();
      ok(await field.isVisible(), `${where}: the greeting field is there`);
      const v0 = await field.inputValue();
      // One value per event: the site editor shows what the invitation editor wrote.
      const want0 = path === 'announce' ? '{שם}, מחכים לכם! 🎉' : 'היי {שם}, נתראה ברחבה! 💃';
      ok(v0 === want0, `${where}: ${path === 'announce' ? 'prefilled with the default' : 'the same value the invitation editor wrote'}`, v0);
      await field.fill('היי {שם}, נתראה ברחבה! 💃');
      await field.blur();
      await p.waitForTimeout(300);
      const stored = await p.evaluate((id) => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events.find(e => e.id === id).personalGreeting, id);
      ok(stored === 'היי {שם}, נתראה ברחבה! 💃', `${where}: stored on the event (localStorage)`, stored);
      ok((await p.locator('[data-greeting-field]').innerText()).includes('„היי משפחת כהן, נתראה ברחבה! 💃”'), `${where}: the preview follows`);
      ok(await hscroll(p) === 0, `${where}: no sideways scroll`);
      const fs2 = await field.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      ok(vp !== 'iPhone 13' || fs2 >= 16, `${where}: field ≥16px on a phone`, `${fs2}px`);
    }

    await p.goto(`${server.base}/events/${id}/rsvps`, { waitUntil: 'networkidle' });
    const card = p.locator('[data-tour="rsvps.unanswered"]');
    const has = await card.count();
    if (has) {
      ok(await hscroll(p) === 0, 'RSVP screen: no sideways scroll with "מי עוד לא ענה"');
      const badR = await tappable(p, '[data-tour="rsvps.unanswered"]');
      ok(badR.length === 0, 'RSVP screen: every button in the card is hit at its centre', badR.join(' | '));
      const rows = await card.locator('[data-gid]').count();
      ok(rows > 0 && rows <= 5, 'RSVP screen: the card starts short', `${rows} rows`);
    } else {
      ok(false, 'RSVP screen: the seed has unanswered guests, so the card should be there');
    }
    await ctx.close();
  }

  // ── host screens SIGNED IN (review 13.12) ──────────────────────────────────
  const TK = (c) => `tok${c}`.padEnd(22, c);
  const mkEv = () => ({
    id: 'e1', cloudId: 'CLOUD-1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2099-06-01',
    brideName: 'דנה', groomName: 'יוסי',
    guests: [
      // sent and opened · sent, not opened · no link · answered · sent (long name) · minted, never sent
      { id: 'g1', name: 'רונית אברהם', count: 2, side: 'bride', group: 'חברים', phone: '0501234561', rsvp: 'pending', linkToken: TK('A'), linkSentAt: 1 },
      { id: 'g2', name: 'משה כהן', count: 1, side: 'groom', group: 'חברים', phone: '0501234562', rsvp: 'pending', linkToken: TK('B'), linkSentAt: 1 },
      { id: 'g3', name: 'שרה לוי', count: 1, side: 'bride', group: 'משפחה', phone: '0501234563', rsvp: 'pending' },
      { id: 'g4', name: 'דוד ישראלי', count: 3, side: 'groom', group: 'משפחה', phone: '0501234564', rsvp: 'confirmed', linkToken: TK('D'), linkSentAt: 1 },
      { id: 'g5', name: 'משפחת אלכסנדרוביץ׳-רוזנבלום-בן־שושן', count: 4, side: 'bride', group: 'משפחה', phone: '0501234565', rsvp: 'pending', linkToken: TK('E'), linkSentAt: 1 },
      { id: 'g6', name: 'עדי פרץ', count: 1, side: 'bride', group: 'חברים', phone: '0501234566', rsvp: 'pending', linkToken: TK('F') },
    ],
    tables: [], seating: {}, constraints: [], tasks: [], vendors: [],
    // g1's invitation went out from the messages screen (its "כן").
    messagesSent: { invitation: { g1: 1 } },
    tokens: { rsvp: 'rsvp-tok-1', invite: 'inv-tok-1', gift: 'gift-tok-1', album: 'alb-tok-1', hostess: 'hos-tok-1', collab: 'col-tok-1' },
    createdAt: 1700000000000, updatedAt: 1700000000000, version: 1, syncedVersion: 1,
  });
  const row = (ev) => ({
    id: 'CLOUD-1', user_id: 'u-host', name: ev.name, type: ev.type, date: ev.date, version: 1,
    rsvp_token: ev.tokens.rsvp, invite_token: ev.tokens.invite, gift_token: ev.tokens.gift, hostess_token: ev.tokens.hostess, collab_token: ev.tokens.collab,
    created_at: new Date(1700000000000).toISOString(), updated_at: new Date(1700000000000).toISOString(),
    payload: { ...ev, localId: 'e1' },
  });
  const VIEWS = [{ guest_id: 'g1', first_viewed_at: '2026-12-10T10:00:00Z', last_viewed_at: '2026-12-11T10:00:00Z', views: 3 }];
  const RESP = [
    // g2's own answer, no phone, shortened name → applied by itself
    { id: 'r1', guest_name: 'משה', phone: null, attending: true, guests_count: 2, status: 'yes', companions: ['רות'], shuttle_id: null, meal: null, created_at: '2026-12-12T10:00:00Z', guest_id: 'g2' },
    // g5's link forwarded to a friend → waits for the host
    { id: 'r2', guest_name: 'אבי מזרחי', phone: '0529999999', attending: true, guests_count: 1, status: 'yes', companions: [], shuttle_id: null, meal: null, created_at: '2026-12-12T11:00:00Z', guest_id: 'g5' },
  ];
  const chipsOf = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-view]')].map(c => {
    const host = c.closest('[data-gid]');
    const who = host?.getAttribute('data-gid') || c.closest('div')?.innerText?.split('\n')[0] || '?';
    return [who, c.textContent];
  })));
  for (const vp of Object.keys(VIEWPORTS)) {
    console.log(`\n── host screens signed in @ ${vp}`);
    const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const ev = mkEv();
    VIEWS[0].last_viewed_at = '2026-12-11T10:00:00Z';   // the old link's open, again for each viewport
    // The guest list as the host last PUSHED it — what the server resolves a
    // guest token against (personal_link_guest: linkToken, or an alias).
    let pushed = null;
    const resolveGuest = (tok) => {
      const hit = (pushed || ev.guests).find(x => x.linkToken === tok || (x.linkTokenAliases || []).includes(tok));
      return hit ? { name: hit.name, count: hit.count || 1, status: null, meal: null, companions: [] } : null;
    };
    await ctx.route(SUPA + '/**', r => {
      const req = r.request(); const u = new URL(req.url());
      const j = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
      if (u.pathname.startsWith('/auth/v1/user')) return j({ id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} });
      if (u.pathname === '/rest/v1/guest_link_views') return j(VIEWS);
      if (u.pathname === '/rest/v1/rsvp_responses') return j(RESP);
      if (u.pathname === '/rest/v1/events') {
        if (req.method() !== 'GET') {
          try {
            const b = JSON.parse(req.postData());
            if (Array.isArray(b?.payload?.guests)) pushed = b.payload.guests;
            return j([{ ...row(ev), ...b, version: (b.version || 1) }]);
          } catch { return j([row(ev)]); }
        }
        return (req.headers()['accept'] || '').includes('vnd.pgrst.object') ? j(row(ev)) : j([row(ev)]);
      }
      const rpcName = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
      if (rpcName === 'public_event_by_token') return j({ ...EV, rsvp_token: ev.tokens.rsvp, invite_token: ev.tokens.invite });
      if (rpcName === 'personal_guest_by_token') {
        let a = {}; try { a = JSON.parse(req.postData() || '{}'); } catch { /* none */ }
        return j(resolveGuest(a.guest_token));
      }
      return j(req.method() === 'GET' ? [] : (u.pathname.startsWith('/rest/v1/rpc/') ? null : {}));
    });
    await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
    await ctx.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const local = () => p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_u-host')).events[0]);
    await p.goto(server.base + '/app');
    await waitForMount(p);
    await p.evaluate((ev) => {
      const year = Math.floor(Date.now() / 1000) + 31536000;
      localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
        user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} } }));
      localStorage.setItem('kochav_hashulchan_v1::u_u-host', JSON.stringify({ events: [ev], activeEventId: 'e1' }));
    }, ev);
    await assertSeedHeld(p, ['kochav_hashulchan_v1::u_u-host']);

    await p.goto(`${server.base}/events/e1/guests`, { waitUntil: 'networkidle' });
    await p.locator('[data-view]').first().waitFor({ timeout: 8000 });
    const g = await chipsOf(p);
    ok(g.g1 === 'צפה בהזמנה' && g.g2 === 'לא פתח' && g.g5 === 'לא פתח', 'guest list: opened / sent-not-opened', JSON.stringify(g));
    ok(!g.g3 && !g.g4 && !g.g6, 'guest list: nothing for no link, an answer, or a token never sent', JSON.stringify(g));
    ok(await hscroll(p) === 0, 'guest list: no sideways scroll with the chips');

    // The row's WhatsApp on g3: mints a token, sends it, and records the send.
    await p.getByRole('button', { name: 'וואטסאפ: שרה לוי' }).click();
    await p.waitForTimeout(400);
    const g3 = (await local()).guests.find(x => x.id === 'g3');
    const sentUrl = decodeURIComponent(await p.evaluate(() => window.__opened.at(-1) || ''));
    ok(!!g3.linkToken && sentUrl.includes(`?p=${g3.linkToken}`), 'guest list: WhatsApp sends g3 a fresh personal link', sentUrl.slice(0, 120));
    ok(typeof g3.linkSentAt === 'number', 'guest list: and records it as sent (localStorage)');

    // Owner 13.12 — "החליפו קישור" on g1 (sent and opened). Asked first; then a
    // new token, the send forgotten, one line on what the old link does now.
    const oldTok = TK('A');
    await p.getByRole('button', { name: 'עריכה: רונית אברהם' }).click();
    const pblock = p.locator('[data-tour="guests.personal"]');
    await pblock.waitFor({ timeout: 5000 });
    const badRep = await tappable(p, '[data-tour="guests.personal"]');
    ok(badRep.length === 0, 'replace: every button in the block (with "החליפו קישור") is hit at its centre', badRep.join(' | '));
    await pblock.getByRole('button', { name: 'החליפו קישור אישי: רונית אברהם' }).click();
    const dlg = p.getByRole('alertdialog');
    await dlg.waitFor({ timeout: 3000 });
    ok((await dlg.innerText()).includes('ברגע שהשינוי יישמר'), 'replace: asks first, in the shared-table wording');
    await dlg.getByRole('button', { name: 'החליפו את הקישור' }).click();
    await pblock.getByRole('status').waitFor({ timeout: 3000 });
    ok((await pblock.getByRole('status').innerText()).includes('הקישור הקודם פותח עכשיו את ההזמנה הכללית, בלי השם'), 'replace: one line says what the old link does now');
    ok(await hscroll(p) === 0, 'replace: no sideways scroll with the line');
    const g1r = (await local()).guests.find(x => x.id === 'g1');
    ok(/^[A-Za-z0-9_-]{22}$/.test(g1r.linkToken || '') && g1r.linkToken !== oldTok, 'replace: a new token (localStorage)', g1r.linkToken);
    ok(g1r.linkSentAt === undefined && !(g1r.linkTokenAliases || []).includes(oldTok), 'replace: send forgotten, old token not kept as an alias', JSON.stringify(g1r));
    // The push carries it — read off the wire, not from the code that wrote it.
    for (let i = 0; i < 20 && !(pushed || []).some(x => x.id === 'g1' && x.linkToken === g1r.linkToken); i++) await p.waitForTimeout(250);
    ok((pushed || []).some(x => x.id === 'g1' && x.linkToken === g1r.linkToken), 'replace: the cloud push carries the new token');
    const newTok = g1r.linkToken;
    // g1 opened the OLD link (VIEWS, 11.12). After the replace that open
    // describes a dead link: no "צפה בהזמנה", and the invitation is offered
    // again (138, replacePersonalLink / linkViewOf).
    await p.goto(`${server.base}/events/e1/messages`, { waitUntil: 'networkidle' });
    await p.locator('[data-view]').first().waitFor({ timeout: 8000 });
    const preRow = await p.evaluate(() => [...document.querySelectorAll('[class*="guestRow"]')].find(r => /רונית/.test(r.innerText))?.innerText || '');
    ok(preRow && !/צפה בהזמנה/.test(preRow), 'replace: the old link\'s open no longer reads "צפה בהזמנה"', preRow.replace(/\s+/g, ' '));
    ok(await p.getByRole('button', { name: 'שלחו בוואטסאפ לרונית אברהם' }).count() === 1, 'replace: the invitation is offered to send again');
    // The guest's side: the old link greets nobody, the new one greets g1.
    await p.goto(`${server.base}/rsvp/${ev.tokens.rsvp}?p=${oldTok}`, { waitUntil: 'networkidle' });
    await p.getByText(EV.name).first().waitFor({ timeout: 5000 });
    await p.waitForTimeout(400);
    ok(await p.getByText('רונית אברהם').count() === 0, 'replace: the OLD link opens the general form, no name');
    await p.goto(`${server.base}/invitation/${ev.tokens.invite}?p=${oldTok}`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(600);
    ok(await p.getByText('רונית אברהם').count() === 0, 'replace: the OLD link opens the general invitation, no name');
    await p.goto(`${server.base}/invitation/${ev.tokens.invite}?p=${newTok}`, { waitUntil: 'networkidle' });
    await p.getByText('רונית אברהם').first().waitFor({ timeout: 5000 });
    // The server stamps this open on g1's view row (mark_personal_link_viewed):
    // from here the checks below see the NEW link opened.
    VIEWS[0].last_viewed_at = new Date().toISOString();
    ok(await p.getByText('רונית אברהם').first().isVisible(), 'replace: the NEW link greets the guest on the invitation');
    await p.goto(`${server.base}/rsvp/${ev.tokens.rsvp}?p=${newTok}`, { waitUntil: 'networkidle' });
    await p.getByText('רונית אברהם').first().waitFor({ timeout: 5000 });
    ok(await p.getByText('רונית אברהם').first().isVisible(), 'replace: …and on the RSVP form');

    await p.goto(`${server.base}/events/e1/rsvps`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(2000);
    const after = await local();
    const a2 = after.guests.find(x => x.id === 'g2'), a5 = after.guests.find(x => x.id === 'g5');
    ok(a2.rsvp === 'confirmed' && a2.count === 2, 'RSVP: g2\'s own answer applied with no phone', JSON.stringify({ rsvp: a2.rsvp, count: a2.count }));
    ok(after.guests.length === 6 && a5.rsvp === 'pending', 'RSVP: the forwarded answer touched nobody and added nobody', `${after.guests.length} guests, g5 ${a5.rsvp}`);
    ok(await p.getByRole('button', { name: /הוסיפו כאורח חדש/ }).count() === 1, 'RSVP: the forwarded answer offers "הוסיפו כאורח חדש"');
    const order = await p.locator('[data-tour="rsvps.unanswered"] [data-gid]').evaluateAll(els => els.map(e => e.getAttribute('data-gid')));
    ok(order[0] === 'g1' && !order.includes('g2'), 'RSVP: "מי עוד לא ענה" — the one who opened first, the one who answered gone', order.join(','));
    ok(await hscroll(p) === 0, 'RSVP: no sideways scroll');

    await p.goto(`${server.base}/events/e1/messages`, { waitUntil: 'networkidle' });
    await p.locator('[data-view]').first().waitFor({ timeout: 8000 });
    const m = await p.evaluate(() => [...document.querySelectorAll('[data-view]')].map(c => [c.closest('[class*="guestRow"]')?.innerText.split('\n')[0], c.textContent]));
    const mm = Object.fromEntries(m);
    ok(!Object.keys(mm).some(k => /משה|דוד/.test(k)), 'messages: no chip beside a guest who answered (g2 just did, g4 before)', JSON.stringify(m));
    ok(!Object.keys(mm).some(k => /עדי/.test(k)), 'messages: no "לא פתח" for a token that was never sent (g6)', JSON.stringify(m));
    ok(Object.entries(mm).some(([k, v]) => /רונית/.test(k) && v === 'צפה בהזמנה'), 'messages: "צפה בהזמנה" beside the one who opened');
    // "לא" leaves g6 unsent; "כן" records the send and the link in one write.
    const send = p.getByRole('button', { name: 'שלחו בוואטסאפ לעדי פרץ' });
    await send.click();
    await p.getByRole('button', { name: 'לא נשלחה לעדי פרץ' }).click();
    await p.waitForTimeout(300);
    ok((await local()).guests.find(x => x.id === 'g6').linkSentAt === undefined, 'messages: "לא" records nothing (localStorage)');
    await send.click();
    await p.getByRole('button', { name: 'כן, נשלחה לעדי פרץ' }).click();
    await p.waitForTimeout(300);
    const l6 = await local();
    const g6 = l6.guests.find(x => x.id === 'g6');
    const stamp = Object.values(l6.messagesSent || {}).map(s => s?.g6).find(Boolean);
    ok(typeof g6.linkSentAt === 'number' && g6.linkSentAt === stamp, '"כן": the send and the link recorded together', JSON.stringify({ linkSentAt: g6.linkSentAt, stamp }));
    const m2 = await p.evaluate(() => [...document.querySelectorAll('[data-view]')].map(c => [c.closest('[class*="guestRow"]')?.innerText.split('\n')[0], c.textContent]));
    ok(m2.some(([k, v]) => /עדי/.test(k || '') && v === 'לא פתח'), 'messages: now g6 reads "לא פתח"', JSON.stringify(m2));
    ok(await hscroll(p) === 0, 'messages: no sideways scroll');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.stop();
}
console.log(`\n${fails} failing checks`);
process.exit(fails ? 1 : 0);
