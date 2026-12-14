// 166 — "גם במייל" in "החשבון שלי", in a real browser, on an iPhone 13 and at
// 1440×900 (owner 14.12: "כן, עם אופציה לבחירה אם הם רוצים גם למייל").
// Built with VITE_SUPABASE_URL pointed at a host this harness answers itself
// (the qa/dailySummary166.mjs way); the server's side is a small in-memory
// stand-in for summary_email_available / summary_prefs / set_summary_email.
//
//   iPhone 13 (Safari, in a tab — push cannot be turned on there): the email
//     switch is offered on its own, beside the home-screen steps
//   1440×900: the switch next to the push button
//   both: off → on, set_summary_email({p_on:true}) read off the wire, the
//     account's address shown (LTR); a reload reads the stored choice back
//     from the server; on → off; contrast of every text against its own
//     ground; every button ≥ 44px and hit at its centre; no sideways scroll
//     (scrollTo left -1e5, then scrollX !== 0); no class="undefined"; no
//     page errors
//   unavailable (no key on the server): no switch, the section as before
//
//   node qa/summaryEmail166.mjs            (SE_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.SE_PORT || 5851);
const SUPA = 'http://127.0.0.1:5859';     // never served — every request to it is answered below
// The RFC 8291 example's sender key: a valid P-256 point, public by definition.
const VAPID = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const EMAIL = 'dana.and.yossi.long-address@example.com';

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

const OUT = process.env.SE_OUT || mkdtempSync(join(tmpdir(), 'summaryemail-'));
if (!process.env.SE_OUT) {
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
/** Non-text contrast (WCAG 1.4.11) of the switch's track on the switch's own ground. */
const trackContrast = (p) => p.evaluate(() => {
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const sw = document.querySelector('[role="switch"]');
  const track = sw.querySelector('[aria-hidden="true"]');
  const a = lum(rgb(getComputedStyle(track).backgroundColor)), b = lum(rgb(getComputedStyle(sw).backgroundColor));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
});

async function signedIn(vp, server_) {
  const ctx = await browser.newContext({ ...VIEWPORTS[vp], serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const wire = [];
  await ctx.route(SUPA + '/**', r => {
    const req = r.request(); const u = new URL(req.url());
    const j = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.pathname.startsWith('/auth/v1/user')) return j({ id: 'u-host', aud: 'authenticated', role: 'authenticated', email: EMAIL, app_metadata: {}, user_metadata: {} });
    const rpcName = (u.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)/) || [])[1];
    if (rpcName === 'summary_email_available') { wire.push({ rpc: rpcName }); return j(server_.available); }
    if (rpcName === 'set_summary_email') {
      const args = JSON.parse(req.postData() || '{}');
      wire.push({ rpc: rpcName, args });
      server_.row = { summary_email: args.p_on === true };
      return j(args.p_on === true);
    }
    if (u.pathname === '/rest/v1/summary_prefs') {
      wire.push({ read: 'summary_prefs' });
      const rows = server_.row ? [server_.row] : [];
      return (req.headers()['accept'] || '').includes('vnd.pgrst.object')
        ? (rows.length ? j(rows[0]) : j({ code: 'PGRST116', message: 'no rows' }, 406)) : j(rows);
    }
    return j(req.method() === 'GET' ? [] : (u.pathname.startsWith('/rest/v1/rpc/') ? null : {}));
  });
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  if (vp === '1440×900') {
    // A desktop browser that can take push (the worker blocked here, so its
    // push API is stood in for — qa/dailySummary166.mjs drives it for real).
    await ctx.addInitScript(() => {
      const pushManager = { getSubscription: async () => null, subscribe: async () => null };
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager }), register: () => new Promise(() => {}), addEventListener() {}, removeEventListener() {}, getRegistrations: async () => [] } });
      window.PushManager = window.PushManager || function () {};
    });
  }
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(server.base + '/app');
  await waitForMount(p);
  await p.evaluate((email) => {
    const year = Math.floor(Date.now() / 1000) + 31536000;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: year,
      user: { id: 'u-host', aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {} } }));
    localStorage.setItem('kochav_hashulchan_v1::u_u-host', JSON.stringify({ events: [], activeEventId: null }));
  }, EMAIL);
  await assertSeedHeld(p, ['kochav_hashulchan_v1::u_u-host']);
  return { ctx, p, wire, errs };
}

const SEL = '[data-testid="daily-push"]';
try {
  for (const vp of Object.keys(VIEWPORTS)) {
    console.log(`\n── "גם במייל" @ ${vp}`);
    const srv = { available: true, row: null };
    const { ctx, p, wire, errs } = await signedIn(vp, srv);
    await p.goto(`${server.base}/account`, { waitUntil: 'networkidle' });
    const s = p.getByTestId('daily-push');
    const sw = s.getByRole('switch');
    await sw.waitFor({ timeout: 8000 });
    const text = (await s.innerText()).replace(/\s+/g, ' ');
    if (vp === 'iPhone 13') {
      ok(/באייפון, קודם מוסיפים את האתר למסך הבית/.test(text), 'push cannot be turned on in a Safari tab: the home-screen steps', text.slice(0, 90));
      ok(await s.getByRole('button', { name: 'שלחו לי סיכום יומי' }).count() === 0, '…no push button');
    } else {
      ok(await s.getByRole('button', { name: 'שלחו לי סיכום יומי' }).count() === 1, 'the push button is there too');
    }
    ok(await sw.getAttribute('aria-checked') === 'false', 'the email switch is offered, off');
    ok((await sw.innerText()).includes('גם במייל'), 'named "גם במייל"', await sw.innerText());
    ok(/סיכום יומי לטלפון ולמייל/.test(await s.locator('h2').innerText()), 'the heading names both channels', await s.locator('h2').innerText());
    const addr = s.getByText(EMAIL);
    ok(await addr.count() === 1 && await addr.getAttribute('dir') === 'ltr', 'the account\'s address is shown, left to right');
    const addrInside = await addr.evaluate((el) => { const r = el.getBoundingClientRect(); const c = el.closest('section').getBoundingClientRect(); return r.left >= c.left - 0.5 && r.right <= c.right + 0.5; });
    ok(addrInside, 'the long address stays inside the section');

    // Off → on.
    const offTrack = await trackContrast(p);
    ok(offTrack >= 3, 'off: the track reads on its ground (≥ 3:1)', offTrack.toFixed(2));
    await sw.click();
    await p.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true', null, { timeout: 5000 });
    const set = wire.filter(w => w.rpc === 'set_summary_email');
    ok(set.length === 1 && set[0].args.p_on === true, 'on: set_summary_email({ p_on: true }) on the wire', JSON.stringify(set));
    ok(/הסיכום מגיע אל/.test(await s.innerText()), 'on: "הסיכום מגיע אל" the address');
    await p.waitForTimeout(400);   // past the track's colour transition
    const onTrack = await trackContrast(p);
    ok(onTrack >= 3, 'on: the track reads on its ground (≥ 3:1)', onTrack.toFixed(2));

    ok(await hscroll(p) === 0, 'no sideways scroll');
    const bad = await tappable(p, SEL);
    ok(bad.length === 0, 'every button in the section ≥ 44px and hit at its centre', bad.join(' | '));
    const low = (await contrasts(p, SEL)).filter(x => x.r < 4.5);
    ok(low.length === 0, 'every text ≥ 4.5:1 on its own ground', low.map(x => `${x.t} ${x.r.toFixed(2)}`).join(' | '));
    ok(!(await s.innerHTML()).match(/class="[^"]*undefined/), 'no class="undefined"');
    if (process.env.SE_SHOTS) await s.screenshot({ path: `${process.env.SE_SHOTS}/account-${vp.replace(/\W+/g, '')}.png` });

    // A reload reads the stored choice back from the server.
    await p.reload({ waitUntil: 'networkidle' });
    const sw2 = p.getByTestId('daily-push').getByRole('switch');
    await sw2.waitFor({ timeout: 8000 });
    await p.waitForTimeout(200);
    ok(await sw2.getAttribute('aria-checked') === 'true', 'after a reload: on, as the server stored it');
    await sw2.click();
    await p.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'false', null, { timeout: 5000 });
    ok(wire.filter(w => w.rpc === 'set_summary_email').at(-1)?.args?.p_on === false && srv.row?.summary_email === false, 'on → off: stored off');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }

  console.log('\n── no key on the server @ 1440×900');
  {
    const srv = { available: false, row: { summary_email: true } };
    const { ctx, p, wire, errs } = await signedIn('1440×900', srv);
    await p.goto(`${server.base}/account`, { waitUntil: 'networkidle' });
    const s = p.getByTestId('daily-push');
    await s.getByRole('button', { name: 'שלחו לי סיכום יומי' }).waitFor({ timeout: 8000 });
    for (let i = 0; i < 20 && !wire.some(w => w.rpc === 'summary_email_available'); i++) await p.waitForTimeout(100);
    await p.waitForTimeout(200);
    ok(wire.some(w => w.rpc === 'summary_email_available'), 'the server was asked');
    ok(await s.getByRole('switch').count() === 0, 'no email switch — nothing offered that cannot work');
    ok((await s.locator('h2').innerText()).trim() === 'סיכום יומי לטלפון', 'the section as before', await s.locator('h2').innerText());
    ok(!wire.some(w => w.read === 'summary_prefs'), 'the preference is not even read');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
