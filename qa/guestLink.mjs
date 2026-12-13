// 138 — the personal guest link, in a real browser, on an iPhone 13 and at
// 1440×900. Built with VITE_SUPABASE_URL pointed at a host this harness answers
// itself (the qa/guestPages.mjs way), so the REAL guest code path runs:
// fetchEventByToken, personal_guest_by_token, mark_personal_link_viewed and
// submit_rsvp_by_token go over the wire and are read back here.
//
//   guest   /rsvp, /invitation, /invite opened with ?p=: greeted by name, the
//           form prefilled, the answer carries guest_token, the open stamped;
//           the same pages without p: no greeting, no stamp, no token
//   host    the guest list's "קישור אישי" block and the RSVP screen's "מי עוד
//           לא ענה" card (seed-rich): no sideways scroll, every button tappable
//           at its centre (elementFromPoint — hit areas grow with ::after)
//
//   node qa/guestLink.mjs            (GL_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';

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
const calls = [];
function rpc(name, args) {
  calls.push({ name, args });
  switch (name) {
    case 'public_event_by_token':     return EV;
    case 'personal_guest_by_token':   return args.guest_token === T ? GUEST : null;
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
    ok(await p.getByText('לכבוד').first().isVisible(), 'invitation: addressed "לכבוד" the guest');
    ok(await hscroll(p) === 0, 'invitation: no sideways scroll');
    const rsvpHref = await p.getByRole('link', { name: /אישור הגעה/ }).getAttribute('href');
    ok(rsvpHref === `/rsvp/rsvp-ok-1?p=${T}`, 'invitation: the RSVP button carries the token on', rsvpHref);
    ok(calls.some(c => c.name === 'mark_personal_link_viewed' && c.args.token_type === 'invite'), 'invitation: the open was stamped');

    await p.goto(`${server.base}/invite/inv-ok-1?p=${T}`, { waitUntil: 'networkidle' });
    await p.getByText(GUEST.name).first().waitFor({ timeout: 5000 });
    ok(await hscroll(p) === 0, 'site: greeted, no sideways scroll');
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
    await p.evaluate((s) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify(s)), seed);

    await p.goto(`${server.base}/events/${id}/guests`, { waitUntil: 'networkidle' });
    const edit = p.getByRole('button', { name: /^עריכה:/ }).first();
    await edit.waitFor({ timeout: 8000 });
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
} finally {
  await browser.close();
  await server.stop();
}
console.log(`\n${fails} failing checks`);
process.exit(fails ? 1 : 0);
