// WORKPLAN 107 — "נשמר" is not said before the cloud has answered. A signed-in
// host on a phone (390), the app built against a stand-in Supabase whose write
// is held, then refused, then let through; and a signed-out host. The copy of 104 is
// read off the same pages: the per-guest price and the answers' wording.
//
//   node qa/savedWords107.mjs            (SW_OUT=<dir> reuses a build)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';
import { seedAfterMount } from './lib/seed.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium } = createRequire(ROOT + '/')('playwright');
const SUPA = 'http://127.0.0.1:5897';     // never served — every request to it is answered below
let fails = 0;
const ok = (c, what, detail = '') => { if (!c) fails++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`); };

const OUT = process.env.SW_OUT || mkdtempSync(join(tmpdir(), 'saved107-'));
if (!process.env.SW_OUT) {
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' } });
}
const server = await startPreview(Number(process.env.SW_PORT || 5893), ROOT, ['--outDir', OUT]);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

const WHO = { id: '0a0a0a0a-0000-4000-8000-00000000000a', email: 'owner@example.com' };
const CLOUD = '7c0e8d3a-0000-4000-8000-000000000001';
const T = 1700000000000;
const EV = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', venue: 'אולם ראשון',
  guests: Array.from({ length: 100 }, (_, i) => ({ id: 'g' + i, name: 'אורח ' + i, count: 1, side: 'bride', rsvp: 'pending' })),
  tables: [], seating: {}, constraints: [], costs: { categories: [{ id: 'c1', name: 'קייטרינג', budget: '20000', actual: '20000' }] },
  tokens: { rsvp: 'r1', invite: 'i1', gift: 'g1', album: 'a1', hostess: 'h1', collab: 'c1' }, createdAt: T, updatedAt: T,
};

const { createServer } = await import('vite');      // the app's own modules read import.meta.env
const vite = await createServer({ root: ROOT, configFile: false, logLevel: 'error', server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const { syncBaseOf } = await vite.ssrLoadModule('/src/utils/syncBase.js'), { normalizeEvent } = await vite.ssrLoadModule('/src/utils/eventHelpers.js');
const OLD_BASE = syncBaseOf(normalizeEvent(EV)); delete OLD_BASE.pub;
await vite.close();

async function open(path, { signedIn, mode }) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  // The base as every device held it before 31.12: without `pub` (what is published).
  const ev = signedIn ? { ...EV, cloudId: CLOUD, version: 4, syncedVersion: 4, syncBase: OLD_BASE } : EV;
  let row = { id: CLOUD, user_id: WHO.id, name: ev.name, type: ev.type, date: ev.date, venue: ev.venue, version: 4, guest_count: 100, table_count: 0, seated_pct: 0,
    rsvp_token: 'r1', invite_token: 'i1', gift_token: 'g1', hostess_token: 'h1', collab_token: 'c1',
    created_at: new Date(T).toISOString(), updated_at: new Date(T).toISOString(), payload: { ...EV, localId: 'e1', version: 4 } };
  await ctx.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: '' }));
  await ctx.route(SUPA + '/**', async r => {
    const req = r.request(), u = new URL(req.url()), method = req.method();
    const j = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.pathname.startsWith('/auth/v1/user')) return j({ ...WHO, aud: 'authenticated', role: 'authenticated', email_confirmed_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} });
    if (u.pathname === '/rest/v1/events') {
      if (method === 'GET') while (mode.read === 'hold') await new Promise(s => setTimeout(s, 100));
      if (method === 'GET') return (req.headers().accept || '').includes('vnd.pgrst.object') ? j(row) : j([row]);
      if (method === 'PATCH') {
        while (mode.v === 'hold') await new Promise(s => setTimeout(s, 100));
        if (mode.v === 'fail') return j({ code: 'XX000', message: 'down' }, 500);
        const body = JSON.parse(req.postData() || '{}');
        row = { ...row, ...body, id: CLOUD, version: Math.max(Number(body.version) || 0, row.version + 1) };
        return j([{ version: row.version }]);
      }
    }
    return j(method === 'GET' || u.pathname.includes('/rpc/') ? [] : {});
  });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(server.base + '/app');
  const key = 'kochav_hashulchan_v1' + (signedIn ? '::u_' + WHO.id : '');
  await seedAfterMount(p, {
    ...(signedIn ? { 'sb-127-auth-token': { access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: Math.floor(Date.now() / 1000) + 31536000, user: { ...WHO, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } } } : {}),
    [key]: { events: [ev], activeEventId: 'e1' } });
  await p.goto(server.base + path);
  return { ctx, p, errs, key };
}
const chip = (p) => p.getAttribute('[data-save]', 'data-save');
const waitChip = (p, k) => p.waitForFunction(k => document.querySelector('[data-save]')?.dataset.save === k, k, { timeout: 15000 });
const main = (p) => p.evaluate(() => document.querySelector('main').innerText);
const shot = async (p, name) => { if (process.env.SW_SHOTS) { await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await p.waitForTimeout(300); await p.screenshot({ path: join(process.env.SW_SHOTS, name + '.png') }); } };
const noScroll = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x === 0; });
const WAITING = 'נשמר במכשיר, ונשלח עכשיו לענן', DEVICE = 'נשמר במכשיר הזה בלבד, עוד לא בענן';

try {
  console.log('── signed in: the setup form');
  {
    const mode = { v: 'hold' };
    const { ctx, p, errs, key } = await open('/events/e1/setup', { signedIn: true, mode });
    await waitChip(p, 'synced');
    await p.getByPlaceholder('לדוגמה: אולמי גן עדן, תל אביב').fill('גן האירועים');
    await p.getByRole('button', { name: 'שמרו בלבד' }).click();
    await p.waitForSelector('text=פרטי האירוע עודכנו');
    let t = await main(p);
    ok(t.includes(WAITING) && !/הפרטים נשמרו|עודכן בהצלחה/.test(t), 'the write is not out yet: "' + WAITING + '"', await chip(p));
    await waitChip(p, 'saving');
    t = await main(p);
    ok(t.includes(WAITING) && !/הפרטים נשמרו/.test(t), 'the write is in flight: still not "saved"');
    ok((await p.evaluate(k => JSON.parse(localStorage.getItem(k)).events[0].venue, key)) === 'גן האירועים', 'and "נשמר במכשיר" is true — read from localStorage');
    await shot(p, 'setup-waiting');
    mode.v = 'fail';
    await waitChip(p, 'error');
    t = await main(p);
    ok(t.includes(DEVICE) && !/הפרטים נשמרו/.test(t), 'the write failed: "' + DEVICE + '"');
    ok(await noScroll(p), 'no sideways scroll');
    await shot(p, 'setup-failed');
    mode.v = 'ok';
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitChip(p, 'synced');
    t = await main(p);
    ok(/הפרטים נשמרו/.test(t) && !t.includes('במכשיר'), 'the cloud has it: "הפרטים נשמרו"');
    await shot(p, 'setup-saved');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
  console.log('── signed in: the budget');
  {
    const mode = { v: 'fail' };
    const { ctx, p, errs } = await open('/events/e1/costs', { signedIn: true, mode });
    await waitChip(p, 'synced');
    const line = () => p.locator('[class*="savedHint"]').innerText();
    ok((await line()).trim() === 'נשמר אוטומטית', 'held by the cloud: "נשמר אוטומטית"');
    // 104: the painted order of the per-guest price, by Range rects, right to left.
    const painted = await p.evaluate(() => {
      const el = [...document.querySelectorAll('[class*="cateringHint"] span')].find(s => /קייטרינג =/.test(s.textContent));
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), chars = [];
      for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = 0; i < n.length; i++) {
        const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + 1);
        const b = g.getBoundingClientRect(); chars.push({ c: n.data[i], x: b.left, y: Math.round(b.top) });
      }
      const all = chars.map(c => c.c).join('');
      const at = (word) => { const i = all.indexOf(word), xs = chars.slice(i, i + word.length).map(c => c.x); return { word, i, left: Math.min(...xs), right: Math.max(...xs), y: chars[i]?.y }; };
      return { text: el.textContent, words: ['קייטרינג', '100', 'אורחים', '200', 'לאורח'].map(at) };
    });
    ok(painted.words.every((w, i, a) => w.i >= 0 && (!i || w.y > a[i - 1].y || w.right < a[i - 1].left)),
      'the catering line paints in reading order (104)', painted.text);
    ok((await p.locator('[class*="statLabel"]', { hasText: 'עלות לאורח' }).locator('xpath=preceding-sibling::*[1]').innerText()) === '₪200', 'the tile shows the number alone, over "עלות לאורח"');
    ok(await noScroll(p), 'no sideways scroll');
    await shot(p, 'costs');
    await p.locator('input[value="20000"]').first().fill('21000');
    await waitChip(p, 'error');
    ok((await line()).trim() === DEVICE, 'the write failed: the line says so', await line());
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
  // 31.12: "האתר מפורסם ✓" was said at the tap, while the link still answered "בהכנה".
  for (const [path, tour, on, off, words] of [
    ['/events/e1/site', 'site.publish', 'פרסמו אתר', 'בטלו פרסום', { live: 'האתר מפורסם ✓', opening: 'מפרסמים את האתר', openFailed: 'האתר עוד לא עלה', closing: 'סוגרים את האתר', off: 'האתר עדיין לא מפורסם' }],
    ['/events/e1/announce', 'announce.publish', 'פרסמו', 'בטלו פרסום', { live: 'הדף מפורסם —', opening: 'מפרסמים את הדף', openFailed: 'הדף עוד לא עלה', closing: 'סוגרים את הדף', off: 'הדף עדיין לא מפורסם' }],
  ]) {
    console.log('── signed in: publishing, ' + path);
    // The tap comes before the first read of the cloud: a slow phone.
    const mode = { v: 'hold', read: 'hold' };
    const { ctx, p, errs } = await open(path, { signedIn: true, mode });
    await p.waitForSelector(`[data-tour="${tour}"]`); await waitChip(p, 'synced');
    const card = p.locator(`[data-tour="${tour}"]`);
    const says = async (k, what) => { const t = await card.innerText(); ok(t.includes(words[k]) && (k === 'live' || !t.includes(words.live)), what + ': "' + words[k] + '"', t.includes(words[k]) ? '' : t.replace(/\n/g, ' ')); };
    await says('off', 'before');
    await card.getByRole('button', { name: on }).click();
    await says('opening', 'at the tap');
    mode.read = 'ok';
    await waitChip(p, 'saving'); await says('opening', 'in flight');
    ok(await noScroll(p), 'no sideways scroll'); await shot(p, tour + '-opening');
    mode.v = 'fail'; await waitChip(p, 'error'); await says('openFailed', 'refused');
    ok(await noScroll(p), 'no sideways scroll'); await shot(p, tour + '-failed');
    mode.v = 'ok'; await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitChip(p, 'synced'); await says('live', 'the cloud has it'); await shot(p, tour + '-live');
    // The text of a page already out: it stays published while the edit is on its way.
    mode.v = 'hold';
    const field = p.locator('main textarea').first();
    await field.fill('נשמח לראות אתכם'); await field.blur();
    await waitChip(p, 'saving'); await says('live', 'its text is being edited');
    mode.v = 'ok'; await waitChip(p, 'synced');
    mode.v = 'hold';
    await card.getByRole('button', { name: off }).click();
    await says('closing', 'unpublishing');
    mode.v = 'ok'; await waitChip(p, 'synced'); await says('off', 'closed');
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await ctx.close();
  }
  console.log('── the public pages (104)');
  for (const [path, words] of [['/', 'התשובות מגיעות אליכם לבד'], ['/services/rsvp', 'רק לפי שם, או שלא זוהתה, מחכה לכם שם ללחיצה']]) {
    const { ctx, p } = await open(path, { signedIn: false, mode: { v: 'ok' } });
    await p.waitForSelector('main h1');
    const t = await p.evaluate(() => document.querySelector('main').textContent);
    ok(t.includes(words) && !/(נכנסת|נכנסות) לרשימה (שלכם )?לבד/.test(t), path + ' says what enters the list, and when');
    ok(await noScroll(p), path + ': no sideways scroll');
    await ctx.close();
  }
  console.log('── signed out');
  {
    const { ctx, p } = await open('/events/e1/setup', { signedIn: false, mode: { v: 'ok' } });
    await p.getByPlaceholder('לדוגמה: אולמי גן עדן, תל אביב').fill('גן האירועים');
    await p.getByRole('button', { name: 'שמרו בלבד' }).click();
    const t = await main(p);
    ok(/הפרטים נשמרו/.test(t) && !t.includes(WAITING) && !t.includes(DEVICE), 'saved is saved — nothing about a cloud');
    await ctx.close();
  }
} finally { await browser.close(); server.stop?.(); }
console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
