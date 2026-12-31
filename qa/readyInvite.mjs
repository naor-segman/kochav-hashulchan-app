/* 151 — a ready-made invitation / save-the-date, in a real Chromium.
 *
 * Owner 7.12: "אפשרות להעלות משלהם אחת מוכנה (נגיד שהם מכינים בקאנבה)";
 * 12.12: an image AND a PDF ("גם וגם"), and the guest sees ONLY it ("לא
 * מופיע כלום רק זה") — and, asked the same day, "כן" to keeping the small
 * "נבנה עם Unica Plan" line under it. 31.12: on an invitation, a button to
 * answer ("כן") — never on a save-the-date.
 *
 *   node qa/readyInvite.mjs                  build a stub build, then run
 *   READY_PORT / READY_SUPA_PORT             the page's and the stub Supabase's ports
 *   READY_OUT=<dir> node qa/readyInvite.mjs  reuse a build made with
 *                                            VITE_SUPABASE_URL=http://127.0.0.1:5738
 *
 * The host is signed in against a Supabase this harness answers itself
 * (auth, the events row, PATCHes, storage upload / public read / remove), so
 * the real upload path runs: the bytes the guest page later loads are the
 * bytes the editor uploaded. Host: iPhone 13 and 1440x900 — upload an image,
 * replace it with a PDF (the old object is removed), remove (back to the
 * designed page). Guest: the image alone at the screen's width, a PDF with
 * its "open" button (and what this Chromium does about drawing it inline),
 * and the designed page again once the file is gone.
 *
 * Rules (CLAUDE.md): tap targets by elementFromPoint, sideways overflow by
 * scrollTo({left:-1e5}) and scrollX, values read back from localStorage and
 * from the requests the stub received — never from the code that wrote them.
 */
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { startPreview } from './lib/preview.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium, devices } = createRequire(ROOT + '/')('playwright');
const PORT = Number(process.env.READY_PORT || 5730);
const SUPA_PORT = process.env.READY_SUPA_PORT || '5738';
const SUPA = `http://127.0.0.1:${SUPA_PORT}`;
const SEED = process.env.READY_SEED || '/tmp/claude-0/s/094327049041/scratchpad/audit/seed-rich.json';

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail !== '' ? '  — ' + detail : ''}`);
};
// READY_SHOTS=<dir> saves a screenshot at each stage, to look at.
const SHOTS = process.env.READY_SHOTS;
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const OUT = process.env.READY_OUT || '/tmp/claude-0/s/094327049041/scratchpad/next/ready-invite-stub';
if (!process.env.READY_OUT) {
  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' },
  });
}
const server = await startPreview(PORT, ROOT, ['--outDir', OUT]);
const BASE = `http://127.0.0.1:${PORT}`;
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
const VIEWS = { iphone: () => ({ ...devices['iPhone 13'] }), desk: () => ({ viewport: { width: 1440, height: 900 } }) };
const TOURS = ['site', 'announce', 'share', 'hub', 'setup', 'dashboard', 'app', 'guests', 'tables', 'seating'];

/* ── Fixtures: a Canva-like portrait PNG and a one-page PDF, made here ──── */
const fx = await browser.newPage();
const PNG = Buffer.from(await fx.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1920;
  const g = c.getContext('2d');
  g.fillStyle = '#f4e9dc'; g.fillRect(0, 0, 1080, 1920);
  g.fillStyle = '#5a3d2b'; g.font = 'bold 120px serif'; g.textAlign = 'center';
  g.fillText('READY', 540, 900); g.font = '60px serif'; g.fillText('INVITATION', 540, 1020);
  return c.toDataURL('image/png').split(',')[1];
}), 'base64');
await fx.setContent('<html><body style="font:40px serif;text-align:center;padding-top:200px">READY PDF INVITATION</body></html>');
const PDF = await fx.pdf({ format: 'A5' });
await fx.close();
console.log(`fixtures: PNG ${PNG.length} bytes (1080x1920), PDF ${PDF.length} bytes`);

/* ── The stub Supabase ──────────────────────────────────────────────────── */
const USER = { id: 'u-151', aud: 'authenticated', role: 'authenticated', email: 'h@example.com', app_metadata: {}, user_metadata: {} };
const store = new Map();   // object path → { type, body }   (shared by host and guest contexts)
const seedEvent = () => {
  const s = JSON.parse(readFileSync(SEED, 'utf8'));
  const e = structuredClone(s.events.find(x => x.id === 'e1'));
  e.cloudId = '0b6f6c1e-1111-4222-8333-444455556666';
  e.tokens = { rsvp: 'tok-rsvp-0151', invite: 'tok-invite-0151', gift: 'tok-gift-0151', hostess: 'tok-host-0151', collab: 'tok-collab-0151', album: 'tok-album-0151' };
  return e;
};

async function storageRoute(route, log) {
  const r = route.request(); const u = new URL(r.url()); const path = u.pathname;
  const pub = path.match(/\/storage\/v1\/object\/public\/event-site\/(.+)$/);
  if (pub) {
    const o = store.get(decodeURIComponent(pub[1]));
    return o ? route.fulfill({ status: 200, contentType: o.type, body: o.body }) : route.fulfill({ status: 404, body: '' });
  }
  const up = path.match(/\/storage\/v1\/object\/event-site\/(.+)$/);
  if (up && r.method() === 'POST') {
    const key = decodeURIComponent(up[1]);
    // supabase-js sends a Blob as multipart/form-data; the file is the part
    // with a filename, and ITS content-type is what Storage records.
    let body = r.postDataBuffer() || Buffer.alloc(0);
    let type = r.headers()['content-type'] || '';
    const bnd = type.match(/boundary=(.+)$/);
    if (bnd) {
      const sep = Buffer.from('--' + bnd[1]);
      let at = body.indexOf(sep);
      while (at !== -1) {
        const next = body.indexOf(sep, at + sep.length);
        if (next === -1) break;
        const part = body.subarray(at + sep.length + 2, next - 2);
        const hEnd = part.indexOf('\r\n\r\n');
        const head = part.subarray(0, hEnd).toString('utf8');
        if (/filename=/.test(head) || /name="file"|name=""/.test(head)) {
          type = (head.match(/content-type:\s*([^\r\n]+)/i) || [, ''])[1].trim();
          body = Buffer.from(part.subarray(hEnd + 4));
          break;
        }
        at = next;
      }
    }
    store.set(key, { type, body });
    log.uploads.push({ key, type, size: body.length });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ Key: `event-site/${key}` }) });
  }
  if (/\/storage\/v1\/object\/event-site\/?$/.test(path) && r.method() === 'DELETE') {
    let prefixes = []; try { prefixes = JSON.parse(r.postData() || '{}').prefixes || []; } catch { /* empty */ }
    for (const k of prefixes) { log.deletes.push(k); store.delete(k); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(prefixes.map(name => ({ name }))) });
  }
  return null;
}

async function host(view, ev) {
  const c = await browser.newContext({ ...VIEWS[view](), locale: 'he-IL', timezoneId: 'Asia/Jerusalem', serviceWorkers: 'block' });
  const log = { uploads: [], deletes: [], patches: [] };
  const J = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  // http(s) only: chrome-extension:// and chrome:// are Chromium's own PDF
  // viewer, and answering them with an empty 204 left it a grey box.
  await c.route(u => { const x = new URL(u); return /^https?:$/.test(x.protocol) && !/^(127\.0\.0\.1|localhost)$/.test(x.hostname); }, r => r.fulfill({ status: 204, body: '' }));
  await c.route(SUPA + '/**', async route => {
    const r = route.request(); const path = new URL(r.url()).pathname;
    if (path.includes('/storage/v1/')) { const done = await storageRoute(route, log); if (done !== null) return done; }
    if (path.endsWith('/auth/v1/user')) return J(route, USER);
    if (path.includes('/auth/v1/token')) return J(route, { access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: USER });
    if (path.includes('/rest/v1/profiles')) { const p = { id: USER.id, email: USER.email, full_name: 'מארח', role: 'user' }; return J(route, (r.headers()['accept'] || '').includes('vnd.pgrst.object') ? p : [p]); }
    if (path.includes('/rest/v1/rpc/')) return J(route, null);
    if (path.includes('/rest/v1/events') && r.method() === 'GET') {
      return J(route, [{ id: ev.cloudId, user_id: USER.id, name: ev.name, type: ev.type, date: ev.date, venue: ev.venue, version: 1,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(), payload: { ...ev, localId: ev.id },
        rsvp_token: ev.tokens.rsvp, album_token: ev.tokens.album, invite_token: ev.tokens.invite, gift_token: ev.tokens.gift, hostess_token: ev.tokens.hostess, collab_token: ev.tokens.collab }]);
    }
    if (path.includes('/rest/v1/events') && r.method() === 'PATCH') { log.patches.push(r.postData() || ''); return J(route, [{ version: 2 + log.patches.length }]); }
    if (r.method() === 'GET' && path.includes('/rest/v1/')) return J(route, []);
    return J(route, {});
  });
  await c.addInitScript(([user, e, keys]) => {
    if (sessionStorage.getItem('r151')) return;
    sessionStorage.setItem('r151', '1');
    localStorage.clear();
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'a', refresh_token: 'r', token_type: 'bearer', expires_in: 31536000, expires_at: Math.floor(Date.now() / 1000) + 31536000, user }));
    localStorage.setItem('kochav_hashulchan_v1::u_' + user.id, JSON.stringify({ events: [e], activeEventId: e.id }));
    localStorage.setItem('kochav_consent_v1', JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem('kochav_tour_v1', JSON.stringify(Object.fromEntries(keys.map(k => [k, 1]))));
  }, [USER, ev, TOURS]);
  const p = await c.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  return { c, p, log, errs };
}

const storedAnn = (p, kind) => p.evaluate(([k, uid]) => {
  const s = JSON.parse(localStorage.getItem('kochav_hashulchan_v1::u_' + uid) || '{}');
  return (s.events || [])[0]?.announcements?.[k] ?? null;
}, [kind, USER.id]);
const hitReach = (loc) => loc.evaluate(el => {
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const on = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
  let u = 0, d = 0, l = 0, rr = 0;
  while (u < 60 && on(cx, cy - u - 1)) u++;
  while (d < 60 && on(cx, cy + d + 1)) d++;
  while (l < 300 && on(cx - l - 1, cy)) l++;
  while (rr < 300 && on(cx + rr + 1, cy)) rr++;
  return { w: l + rr + 1, h: u + d + 1 };
});
/* What a guest can SEE: text whose box is more than a pixel. The page's h1
   is visually hidden on purpose (it names the page for a screen reader), and
   innerText would count it. */
const visibleText = (p) => p.evaluate(() => {
  const out = [];
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (!n.textContent.trim()) continue;
    // The text's own box AND its element's: a range is not clipped by its
    // element's 1px box, so the element is what says it cannot be seen.
    const r = document.createRange(); r.selectNodeContents(n);
    const b = r.getBoundingClientRect(), e = n.parentElement.getBoundingClientRect();
    if (b.width > 2 && b.height > 2 && e.width > 2 && e.height > 2) out.push(n.textContent.trim());
  }
  return out.join(' ');
});
const sideways = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: 'instant' }); return x; });

/* The guest's page, served from the same store the host uploaded into. */
async function guest(view, path, announcements, ev) {
  const c = await browser.newContext({ ...VIEWS[view](), locale: 'he-IL', timezoneId: 'Asia/Jerusalem', serviceWorkers: 'block' });
  const log = { uploads: [], deletes: [] };
  await c.route(u => { const x = new URL(u); return /^https?:$/.test(x.protocol) && (!/^(127\.0\.0\.1|localhost)$/.test(x.hostname) || x.port === SUPA_PORT); }, async route => {
    const u = new URL(route.request().url());
    if (u.port !== SUPA_PORT) return route.fulfill({ status: 204, body: '' });
    if (u.pathname.includes('/storage/v1/')) { const done = await storageRoute(route, log); if (done !== null) return done; }
    if (u.pathname.endsWith('/rpc/public_event_by_token')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        id: ev.cloudId, name: ev.name, type: ev.type, date: ev.date, venue: ev.venue,
        bride_name: ev.brideName, groom_name: ev.groomName, rsvp_token: ev.tokens.rsvp, invite_token: ev.tokens.invite,
        site: null, announcements,
      }) });
    }
    return route.fulfill({ status: 204, body: '' });
  });
  const p = await c.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + path, { waitUntil: 'networkidle' });
  await sleep(400);
  return { c, p, errs };
}

try {
  const ev = seedEvent();
  let lastImageAnn = null, lastPdfAnn = null;

  for (const view of ['iphone', 'desk']) {
    console.log(`\n── host, ${view}: upload an image, replace it with a PDF, remove`);
    store.clear();
    const { c, p, log, errs } = await host(view, ev);
    await p.goto(`${BASE}/events/${ev.id}/announce`, { waitUntil: "load" });
    await p.getByRole("button", { name: /להעלות הזמנה מוכנה/ }).waitFor({ timeout: 15000 });
    await sleep(800);

    const readyTab = p.getByRole('button', { name: /להעלות הזמנה מוכנה/ });
    const designTab = p.getByRole('button', { name: /לעצב כאן/ });
    ok(await readyTab.isVisible() && await designTab.isVisible(), 'the two choices are on the screen');
    if (view === 'iphone') {
      for (const [n, loc] of [['לעצב כאן', designTab], ['להעלות הזמנה מוכנה', readyTab]]) {
        const h = await hitReach(loc);
        ok(h.w >= 44 && h.h >= 44, `"${n}" is a 44px target`, `${h.w}x${h.h}`);
      }
    }
    await readyTab.click(); await sleep(300);
    ok((await storedAnn(p, 'saveTheDate'))?.mode === 'ready', 'the choice is stored (localStorage)');

    // The button opens the device's file picker — the same on a phone.
    const pickBtn = p.getByRole('button', { name: 'בחרו קובץ להעלאה' });
    if (view === 'iphone') { const h = await hitReach(pickBtn); ok(h.h >= 44, 'the upload button is 44px tall on a phone', `${h.w}x${h.h}`); }
    const [chooser] = await Promise.all([p.waitForEvent('filechooser', { timeout: 5000 }), pickBtn.click()]);
    ok(!!chooser, 'the upload button opens the file picker');
    await chooser.setFiles({ name: 'canva-invite.png', mimeType: 'image/png', buffer: PNG });
    await p.locator('[data-ready-preview="image"] img').waitFor({ timeout: 8000 });
    await sleep(500);

    const img1 = log.uploads.at(-1);
    ok(!!img1 && img1.key.startsWith(ev.cloudId + '/') && /^image\/(webp|jpeg)$/.test(img1.type),
      'the image went to the event\'s folder, re-encoded', img1 && `${img1.key} ${img1.type} ${img1.size}B (from ${PNG.length}B)`);
    let a = await storedAnn(p, 'saveTheDate');
    ok(a?.mode === 'ready' && a?.ready?.kind === 'image' && a.ready.src.includes(`/storage/v1/object/public/event-site/${img1?.key}`)
      && a.ready.width === 1080 && a.ready.height === 1920, 'stored: ready image, its public URL and its size', JSON.stringify(a?.ready));
    lastImageAnn = a;
    const thumbOk = await p.locator('[data-ready-preview="image"] img').evaluate(i => i.complete && i.naturalWidth > 0);
    ok(thumbOk, 'the preview shows the uploaded image (loaded from storage)');
    await p.locator('[data-tour="announce.source"]').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await shot(p, `host-${view}-image`);
    ok(await p.locator('[data-tour="announce.design"]').count() === 0 && await p.locator('[data-tour="announce.content"]').count() === 0,
      'the design / content cards step aside');
    if (view === 'desk') {
      const frame = p.frameLocator('iframe[title^="תצוגה חיה"]');
      await sleep(1500);
      const k = await frame.locator('[data-ready-kind]').getAttribute('data-ready-kind').catch(() => null);
      ok(k === 'image', 'the live preview beside the form shows the uploaded image', String(k));
    }

    // Replace with a PDF: the old object goes.
    const before = log.deletes.length;
    await p.locator('input[data-ready-input]').setInputFiles({ name: 'הזמנה.pdf', mimeType: 'application/pdf', buffer: PDF });
    await p.locator('[data-ready-preview="pdf"]').waitFor({ timeout: 8000 });
    await sleep(500);
    const pdf1 = log.uploads.at(-1);
    ok(pdf1?.type === 'application/pdf' && pdf1.key.endsWith('.pdf') && pdf1.size === PDF.length,
      'the PDF went up as it is, typed application/pdf', pdf1 && `${pdf1.key} ${pdf1.size}B`);
    ok(log.deletes.slice(before).includes(img1?.key), 'replacing removed the old image from storage', log.deletes.slice(before).join(','));
    a = await storedAnn(p, 'saveTheDate');
    ok(a?.ready?.kind === 'pdf' && a.ready.name === 'הזמנה.pdf', 'stored: the PDF, with its name');
    await shot(p, `host-${view}-pdf`);
    if (view === 'desk') {
      await sleep(1500);
      const inl = await p.frameLocator('iframe[title^="תצוגה חיה"]').locator('[data-ready-kind="pdf"]').getAttribute('data-pdf-inline').catch(() => null);
      ok(inl === 'no', 'the phone-sized live preview shows the PDF as a phone does (the button, no frame)', String(inl));
    }
    lastPdfAnn = a;
    const pdfLink = p.locator('[data-ready-preview="pdf"] a');
    ok((await pdfLink.getAttribute('href'))?.endsWith('.pdf') && (await pdfLink.getAttribute('target')) === '_blank', 'the PDF preview opens the file in a new tab');

    // Too big: said in Hebrew, nothing uploaded.
    const nUp = log.uploads.length;
    await p.locator('input[data-ready-input]').setInputFiles({ name: 'print.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(11 * 1024 * 1024, 32) });
    await sleep(500);
    const alert = await p.getByRole('alert').textContent().catch(() => '');
    ok(/גדול מדי/.test(alert) && log.uploads.length === nUp, 'an 11MB PDF is refused under the button, nothing uploaded', alert.slice(0, 60));

    ok(await sideways(p) === 0, 'no sideways scroll on the editor');

    // Remove: back to the designed page, the file gone from storage.
    const before2 = log.deletes.length;
    await p.getByRole('button', { name: 'הסירו וחזרו לדף המעוצב' }).click();
    await sleep(500);
    a = await storedAnn(p, 'saveTheDate');
    ok(a?.mode === 'design' && a?.ready === null, 'removed: the page is designed again (localStorage)', JSON.stringify({ mode: a?.mode, ready: a?.ready }));
    ok(log.deletes.slice(before2).includes(pdf1?.key), 'and the PDF was removed from storage');
    ok(await p.locator('[data-tour="announce.design"]').count() === 1, 'and the design card is back');
    // The cloud got it too.
    await sleep(2200);
    const lastPatch = log.patches.at(-1) || '';
    ok(/"mode":"design"/.test(lastPatch) && /"ready":null/.test(lastPatch), 'the cloud PATCH carries the designed page again', `${log.patches.length} patches`);
    ok(errs.length === 0, 'no page errors', errs.join(' | '));
    await c.close();

    // Leave the files the guest checks below in the store.
    if (img1) store.set(img1.key, { type: img1.type, body: PNG });
    if (pdf1) store.set(pdf1.key, { type: 'application/pdf', body: PDF });
  }

  /* ── Guests ─────────────────────────────────────────────────────────── */
  const NOTHING = ['אישור הגעה', 'הוסיפו ליומן', 'לאתר האירוע', ev.venue].filter(Boolean);
  // The one thing under the file (owner 12.12, "כן"): the same credit line as
  // under the designed page, below the file, on screen, and a real link home.
  const CREDIT = '✦ נבנה עם Unica Plan';
  const credit = (p) => p.evaluate(() => {
    const a = document.querySelector('footer a[href="/"]');
    if (!a) return null;
    const main = document.querySelector('[data-ready-kind]');
    const r = a.getBoundingClientRect(), m = main.getBoundingClientRect();
    const cs = getComputedStyle(a);
    return { text: a.textContent, below: r.top >= m.bottom - 1, inMain: !!a.closest('main'), h: r.height,
      font: parseFloat(cs.fontSize), color: cs.color, bg: getComputedStyle(a.closest('[style]') || document.body).backgroundColor };
  });
  for (const view of ['iphone', 'desk']) {
    console.log(`\n── guest, ${view}: the image alone`);
    {
      const ann = { saveTheDate: { ...lastImageAnn, enabled: true, showRsvp: true, showLocation: true } };
      const { c, p, errs } = await guest(view, `/save-the-date/${ev.tokens.invite}`, ann, ev);
      const m = await p.evaluate(() => {
        const i = document.querySelector('[data-ready-kind="image"] img');
        const r = i?.getBoundingClientRect();
        return { has: !!i, loaded: !!i && i.complete && i.naturalWidth > 0, w: r?.width, vw: document.documentElement.clientWidth,
          links: [...document.querySelectorAll('a,button')].filter(a => !a.closest('footer')).length, imgs: document.querySelectorAll('img').length,
          h1: document.querySelector('h1')?.textContent };
      });
      m.text = await visibleText(p);
      ok(m.has && m.loaded, 'the uploaded image is shown and loaded (from storage)');
      await shot(p, `guest-${view}-image`);
      if (view === 'iphone') ok(Math.abs(m.w - m.vw) <= 1, 'it fills the screen\'s width', `${m.w} of ${m.vw}`);
      else ok(m.w === 720, 'on a desktop it stops at a reading width', `${m.w}px`);
      ok(m.imgs === 1 && m.links === 0 && m.text === CREDIT, 'nothing else on the page but the credit: no other text, link or button',
        JSON.stringify({ text: m.text.slice(0, 40), links: m.links, imgs: m.imgs }));
      ok(NOTHING.every(t => !m.text.includes(t)), 'no RSVP, calendar, venue or site link');
      const cr = await credit(p);
      ok(cr && cr.text === CREDIT && cr.below && !cr.inMain, '"נבנה עם Unica Plan" is under the image, outside <main>', JSON.stringify(cr));
      ok(cr && cr.font <= 13, 'and it is small', `${cr?.font}px, ${cr?.color} on ${cr?.bg}`);
      if (view === 'iphone' && cr) {
        const ch = await hitReach(p.locator('footer a[href="/"]'));
        ok(ch.w >= 44 && ch.h >= 44, 'and still a 44px target on a phone (elementFromPoint)', `${ch.w}x${ch.h}`);
      }
      ok(m.h1 === 'שמרו את התאריך — דנה ויוסי', 'a screen reader still hears whose page it is (hidden h1)', m.h1);
      ok(await sideways(p) === 0, 'no sideways scroll');
      ok(errs.length === 0, 'no page errors', errs.join(' | '));
      await c.close();
    }

    console.log(`\n── guest, ${view}: the PDF`);
    {
      const ann = { invitation: { ...lastPdfAnn, enabled: true } };
      const { c, p, errs } = await guest(view, `/invitation/${ev.tokens.invite}`, ann, ev);
      const m = await p.evaluate(() => ({
        viewer: navigator.pdfViewerEnabled, fine: matchMedia('(pointer: fine) and (min-width: 700px)').matches,
        inline: document.querySelector('[data-ready-kind="pdf"]')?.getAttribute('data-pdf-inline'),
        frames: document.querySelectorAll('iframe').length,
      }));
      m.text = await visibleText(p);
      console.log(`  (measured here: navigator.pdfViewerEnabled=${m.viewer}, fine pointer and wide=${m.fine} → inline=${m.inline})`);
      await shot(p, `guest-${view}-pdf`);
      const btn = p.getByRole('link', { name: /פתחו את ההזמנה/ });
      ok(await btn.isVisible(), 'the "פתחו את ההזמנה" button is there');
      const h = await hitReach(btn);
      ok(h.w >= 44 && h.h >= 44, 'and it is a 44px target', `${h.w}x${h.h}`);
      ok(m.text === `פתחו את ההזמנה ${CREDIT}`, 'nothing else on the page but the credit', JSON.stringify(m.text.slice(0, 60)));
      const cr = await credit(p);
      ok(cr && cr.text === CREDIT && cr.below && !cr.inMain, '"נבנה עם Unica Plan" is under the file, outside <main>', JSON.stringify(cr));
      if (view === 'iphone') ok(m.frames === 0, 'a phone gets no frame it cannot scroll');
      else ok(m.frames === (m.viewer && m.fine ? 1 : 0), 'a desktop draws it inline exactly when it has a PDF viewer', `frames=${m.frames}`);
      if (m.frames) {
        const fr = await p.locator('iframe').evaluate(f => { const r = f.getBoundingClientRect(); return { w: r.width, h: r.height, src: f.src }; });
        ok(fr.h >= 400 && fr.src.endsWith('.pdf'), 'the inline PDF fills the screen under the button', `${Math.round(fr.w)}x${Math.round(fr.h)}`);
        // The frame existing is not the PDF showing: Chromium's viewer is an
        // extension page loaded INTO it. Seen in a probe: it paints after ~1-3s.
        // Measured in a probe: the viewer's page, then the document loaded
        // inside it as a second frame of the same address.
        let viewer = false;
        for (let i = 0; i < 30 && !viewer; i++) {
          await sleep(300);
          viewer = p.frames().some(f => f.url().startsWith('chrome-extension://'))
            && p.frames().filter(f => f.url() === fr.src).length >= 2;
        }
        ok(viewer, "Chromium's own PDF viewer loaded the file inside the frame");
        await sleep(1500); await shot(p, `guest-${view}-pdf-inline`);
      }
      const seen = [];
      c.on('response', r => { if (r.url().endsWith('.pdf')) seen.push(r); });
      const [popup] = await Promise.all([c.waitForEvent('page', { timeout: 8000 }), btn.click()]);
      await popup.waitForLoadState('load', { timeout: 8000 }).catch(() => {});
      await sleep(800);
      const url = popup.url();
      const resp = seen.find(r => r.frame()?.page() === popup) || seen.at(-1) || { headers: () => ({}), status: () => 0 };
      ok(url.endsWith('.pdf') && url.includes('/storage/v1/object/public/event-site/'), 'the button opens the PDF itself, in a new tab', url.split('/').slice(-2).join('/'));
      ok(resp.status() === 200 && /application\/pdf/.test(resp.headers()['content-type'] || ''), 'which is served as a PDF', `status ${resp.status()} ${resp.headers()['content-type'] || ''}`);
      ok(await sideways(p) === 0, 'no sideways scroll');
      ok(errs.length === 0, 'no page errors', errs.join(' | '));
      await c.close();
    }

    // 31.12 ("כן"): the invitation's message says "נשמח שתאשרו הגעה כאן".
    for (const [kind, stored] of [['image', lastImageAnn], ['pdf', lastPdfAnn]]) {
      console.log(`\n── guest, ${view}: answering from under a ready ${kind} invitation`);
      const { c, p, errs } = await guest(view, `/invitation/${ev.tokens.invite}`, { invitation: { ...stored, enabled: true, showRsvp: true } }, ev);
      const btn = p.getByRole('link', { name: /אישור הגעה/ });
      ok(await btn.count() === 1, 'the button is there, once');
      const g = await btn.evaluate(b => {
        const r = b.getBoundingClientRect(), prev = document.querySelector('[data-ready-kind] img, [data-ready-kind] iframe') || document.querySelector('[data-ready-kind] a');
        const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; const [x, y, z] = c.match(/[\d.]+/g).map(Number); return .2126 * f(x) + .7152 * f(y) + .0722 * f(z); };
        let bg = getComputedStyle(b).backgroundColor; for (let e = b; /, 0\)$/.test(bg); e = e.parentElement) bg = getComputedStyle(e).backgroundColor;
        const [hi, lo] = [lum(getComputedStyle(b).color), lum(bg)].sort((m, n) => n - m);
        return { below: r.top >= prev.getBoundingClientRect().bottom, centred: Math.abs((r.left + r.right) / 2 - document.documentElement.clientWidth / 2) < 2, ratio: (hi + .05) / (lo + .05) };
      });
      ok(g.below && g.centred && g.ratio >= 4.5, 'under the file, centred, readable', JSON.stringify(g));
      const h = await hitReach(btn); ok(h.w >= 44 && h.h >= 44, 'a 44px target', `${h.w}x${h.h}`);
      await shot(p, `guest-${view}-${kind}-rsvp`);
      ok(await sideways(p) === 0, 'no sideways scroll');
      await btn.click(); await p.waitForURL(/\/rsvp\//, { timeout: 8000 }).catch(() => {});
      ok(new URL(p.url()).pathname === `/rsvp/${ev.tokens.rsvp}`, "it opens this event's RSVP form", p.url());
      ok(errs.length === 0, 'no page errors', errs.join(' | '));
      await c.close();
    }

    console.log(`\n── guest, ${view}: after "הסירו" — the designed page again`);
    {
      const ann = { invitation: { enabled: true, mode: 'design', ready: null, showRsvp: true } };
      const { c, p } = await guest(view, `/invitation/${ev.tokens.invite}`, ann, ev);
      const t = await p.evaluate(() => ({ ready: !!document.querySelector('[data-ready-kind]'), h1: document.querySelector('h1')?.textContent, text: document.body.innerText }));
      ok(!t.ready && /דנה/.test(t.h1 || '') && t.text.includes('אישור הגעה'), 'names, headline and RSVP are back', t.h1);
      await c.close();
    }
  }
} finally {
  await browser.close();
  server.stop();
}
console.log(`\n${fails} failing checks`);
process.exit(fails ? 1 : 0);
