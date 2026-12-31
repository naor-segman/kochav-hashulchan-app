/* The package-help chat in a real browser (WORKPLAN 181 part 2).
 *
 *   node qa/packageAdvisorUi.mjs
 *
 * The vite DEV server with a stub Supabase address (https://mock.supabase.test
 * — never a real one), so the page's real code path runs and every request to
 * the function is answered here: an answer, a ceiling, "not deployed" (404) and
 * a server that never answers. At iPhone 13 and 1440x900, on /pricing and on
 * the home page. Read back from the DOM and from the request the page sent:
 *   • it opens as a chat with a bot that says its name, one line to write in,
 *     no other field (owner, 31.12); the question goes out with a conversation id,
 *     and the answer is shown;
 *   • a ceiling ends the chat and keeps WhatsApp; "not deployed" says so and
 *     hands the question to WhatsApp (the link carries it);
 *   • her character floats bottom right over the page (31.12): clear of every
 *     bar at the top, middle and end, off the footer's last line, under the
 *     phone's menu, and opens the same window with the same conversation;
 *   • every control in the window is at least 44px to tap; no sideways scroll
 *     on the page or inside the window; contrast of every text in the chat
 *     against its OWN ground (bug class 5); ours at the right, theirs at the
 *     left; the word AI nowhere (owner's rule, 164).
 *
 * Chromium at /opt/pw-browsers/chromium with --no-proxy-server; Playwright from
 * the main checkout (CLAUDE.md, environment traps).
 */
import { createRequire } from 'module';
import { join } from 'path';
import { startDev } from './lib/preview.mjs';
import { outDir } from './lib/outDir.mjs';

const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium, devices } = require('playwright');
const MOCK = 'https://mock.supabase.test';
const OUT = outDir('package-advisor-ui');
let fails = 0, total = 0;
const pass = (name, good, detail = '') => { total++; if (!good) fails++; console.log(`${good ? '✓' : '✗'} ${name}${detail !== '' ? '  — ' + detail : ''}`); };

const server = await startDev(5381, { VITE_SUPABASE_URL: MOCK, VITE_SUPABASE_ANON_KEY: 'mock-anon-key' });
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
async function openWindow(ctx, path, fnReply) {
  const page = await ctx.newPage();
  const sent = [];
  await page.route(`${MOCK}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (req.url().includes('/functions/v1/package-advisor')) {
      sent.push(JSON.parse(req.postData() || 'null'));
      const r = await fnReply(sent.length);
      if (r === 'hang') return;   // never answers
      return route.fulfill({ status: r.status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(r.body) });
    }
    return route.fulfill({ status: 404, headers: { ...CORS, 'content-type': 'application/json' }, body: '{}' });
  });
  await page.goto(server.base + path, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'לשיחה עם מיקה ←' }).first().click();
  await page.locator('dialog[open]').waitFor();
  return { page, sent };
}

// The floating character, before any window is open.
async function floats(ctx, path, tag, shot, { open = true } = {}) {
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));
  await page.route(`${MOCK}/**`, r => r.fulfill({ status: 404, headers: { ...CORS, 'content-type': 'application/json' }, body: '{}' }));
  await page.goto(server.base + path, { waitUntil: 'networkidle' });
  const face = page.getByRole('button', { name: 'דברו איתי — שיחה עם מיקה' });
  const seen = [];
  for (const at of [0, 0.5, 1]) {
    seen.push(await page.evaluate((at) => {
      window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * at, behavior: 'instant' });
      const root = document.querySelector('[data-bot-float]'), btn = root.querySelector('button'), b = btn.getBoundingClientRect();
      const t = btn.lastElementChild.getBoundingClientRect();
      const over = (q) => q.width && q.height && q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top;
      const bars = [...document.querySelectorAll('body *')].filter(e => !root.contains(e) && !e.contains(root) && /^(fixed|sticky)$/.test(getComputedStyle(e).position) && over(e.getBoundingClientRect())).map(e => String(e.className).slice(0, 40));
      // At the end of the page there is nowhere further to scroll: no text may be under her.
      const text = [];
      if (at === 1) {
        const w = document.createTreeWalker(document.querySelector('footer'), NodeFilter.SHOW_TEXT);
        while (w.nextNode()) { const g = document.createRange(); g.selectNodeContents(w.currentNode); if ([...g.getClientRects()].some(over)) text.push(w.currentNode.data.trim().slice(0, 30)); }
      }
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { bars, text, hit: btn.contains(hit), right: innerWidth - b.right, bottom: innerHeight - b.bottom, w: b.width, h: b.height, tag: Math.abs((t.left + t.right) / 2 - (b.left + b.right) / 2) < 1.5 };
    }, at));
    if (shot) await page.screenshot({ path: join(OUT, `${shot}float${at * 10}.png`) });
  }
  pass(`${tag}: the character is bottom right and on top at the start, middle and end of the page`,
    seen.every(s => s.hit && !s.bars.length && s.right > 0 && s.right < 40 && s.bottom > 0 && s.bottom < 40 && s.w >= 44 && s.h >= 44 && s.tag), JSON.stringify(seen));
  pass(`${tag}: at the end of the page no footer text is under her`, seen[2].text.length === 0, JSON.stringify(seen[2].text));
  const x = await page.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); return window.scrollX; });
  pass(`${tag}: no sideways scroll with her on the page`, x === 0, String(x));
  if (open) {
    await face.click();
    await page.locator('dialog[open]').waitFor();
    const one = await page.locator('dialog[open]').count() === 1 && /היי, כאן מיקה/.test(await page.locator('dialog[open]').innerText());
    await page.keyboard.press('Escape');
    const back = await page.evaluate(() => !document.querySelector('dialog[open]') && !!document.activeElement.closest('[data-bot-float]'));
    pass(`${tag}: a press opens her chat; Escape closes it and the focus is back on her`, one && back, JSON.stringify([one, back]));
    const menu = page.getByRole('button', { name: /תפריט/ }).first();
    if (await menu.isVisible().catch(() => false)) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await menu.click(); await page.waitForTimeout(300);
      const covered = await page.evaluate(() => [...document.querySelectorAll('header a, header button')].filter(e => {
        const r = e.getBoundingClientRect(); if (!r.width || r.bottom > innerHeight || r.top < 0) return false;
        return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-bot-float]') || !!document.elementFromPoint(r.right - 8, r.top + r.height / 2)?.closest('[data-bot-float]');
      }).map(e => e.textContent.trim()));
      pass(`${tag}: the phone's menu opens over her`, covered.length === 0, JSON.stringify(covered));
      if (shot) await page.screenshot({ path: join(OUT, `${shot}menu.png`) });
    }
  }
  pass(`${tag}: no page errors`, errs.length === 0, errs.join(' '));
  await page.close();
}
const bubbles = (page) => page.$$eval('dialog[open] [role="log"] li', els => els.map(e => e.textContent));

function lum([r, g, b]) {
  const c = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const VIEWS = [
  ['iPhone 13', { ...devices['iPhone 13'] }],
  ['1440x900', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }],
];
try {
  // Side by side: each has its own context, and the last one waits 30 s.
  await Promise.all([...VIEWS.map(async ([label, opts]) => {
    const ctx = await browser.newContext({ ...opts, locale: 'he-IL' });
    for (const path of ['/pricing', '/']) {
      const tag = `${label} ${path}`;
      await floats(ctx, path, tag, `${label.replace(/\W+/g, '_')}${path.replace(/\W+/g, '_')}`);
      // ── 1. an answer ──────────────────────────────────────────────────────
      const { page, sent } = await openWindow(ctx, path, () => ({ status: 200,
        body: { answer: 'לחתונה של 320 רשומות מתאים לכם רץ אוטומטי — ההזמנות והתזכורות יוצאות לבד.', package: 'auto', handoff: false } }));
      const first = await page.evaluate(() => {
        const d = document.querySelector('dialog[open]'), r = d.getBoundingClientRect(), f = d.querySelector('form').getBoundingClientRect();
        return { fields: d.querySelectorAll('input, select, textarea').length, text: d.innerText, inView: r.top >= 0 && r.bottom <= innerHeight && f.bottom <= r.bottom, noScroll: d.firstElementChild.scrollHeight <= d.firstElementChild.clientHeight };
      });
      pass(`${tag}: opens as a chat — the bot says its name and that it is a bot, one line to write in`,
        first.fields === 1 && /היי, כאן מיקה/.test(first.text) && /מיקה היא עוזרת דיגיטלית/.test(first.text) && /ספרו לי קצת על האירוע/.test(first.text), `${first.fields} field(s)`);
      pass(`${tag}: the whole window, with the line to write in, is on the screen`, first.inView && first.noScroll, JSON.stringify([first.inView, first.noScroll]));
      await page.screenshot({ path: join(OUT, `${label.replace(/\W+/g, '_')}${path.replace(/\W+/g, '_')}open.png`) });
      await page.getByRole('button', { name: 'מה ההבדל בין החבילות?' }).click();
      await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] [role="log"] li')].some(li => li.textContent.includes('רץ אוטומטי')));
      const req = sent[0];
      pass(`${tag}: the question goes out with a conversation id`,
        req?.messages?.length === 1 && req.messages[0].text === 'מה ההבדל בין החבילות?' && /^[A-Za-z0-9-]{8,64}$/.test(req.session ?? ''), JSON.stringify(req));
      const b = await bubbles(page);
      pass(`${tag}: the answer is shown under the question`, b.length === 4 && b[2].includes('מה ההבדל') && b[3].includes('רץ אוטומטי'), JSON.stringify(b));

      // a second turn carries the whole conversation
      await page.getByRole('textbox', { name: 'ההודעה שלכם' }).fill('ומה ההבדל מהחבילה עם השיחות?');
      await page.getByRole('button', { name: 'שליחה', exact: true }).click();
      // The second ANSWER, not five items: the "…" while waiting is an item too.
      await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] [role="log"] li')].filter(li => li.textContent.includes('רץ אוטומטי')).length === 2);
      pass(`${tag}: the second turn sends the conversation so far, alternating`,
        sent[1]?.messages?.map(m => m.role).join() === 'user,assistant,user' && sent[1].session === req.session, JSON.stringify(sent[1]?.messages?.map(m => m.role)));

      // ── geometry, overflow, contrast, wording ─────────────────────────────
      const geo = await page.evaluate(() => {
        const d = document.querySelector('dialog[open]');
        const small = [...d.querySelectorAll('button, a, input, select')]
          .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
          .map(el => ({ el: (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 30), h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width }))
          .filter(r => r.h < 44 || r.w < 44);
        const log = d.querySelector('[role="log"]').getBoundingClientRect();
        const them = d.querySelectorAll('[role="log"] li')[0].getBoundingClientRect();
        const me = d.querySelectorAll('[role="log"] li')[2].getBoundingClientRect();
        d.scrollTo({ left: -1e5, behavior: 'instant' });
        const dialogX = d.scrollLeft;
        const parse = (c) => (c.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);
        const groundOf = (el) => { for (let n = el; n; n = n.parentElement) { const bg = getComputedStyle(n).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) return bg; } return 'rgb(255, 255, 255)'; };
        const texts = [...d.querySelectorAll('[role="log"] li, .' + 'x').values()];
        const pairs = [];
        for (const el of [...d.querySelectorAll('[role="log"] li'), ...d.querySelectorAll('[role="log"] a'), ...d.querySelectorAll('button, p, h2, input, a')]) {
          if (!el.getClientRects().length || el.classList.contains('sr-only')) continue;
          pairs.push({ t: (el.textContent || el.placeholder || '').trim().slice(0, 24), fg: parse(getComputedStyle(el).color), bg: parse(groundOf(el)), disabled: el.disabled === true });
        }
        return { small, themRight: Math.abs(them.right - log.right) < 20 && them.left - log.left > 20, meLeft: Math.abs(me.left - log.left) < 20 && log.right - me.right > 20, dialogX, pairs, text: d.textContent, n: texts.length };
      });
      pass(`${tag}: every control in the window is at least 44px to tap`, geo.small.length === 0, JSON.stringify(geo.small));
      pass(`${tag}: ours at the right, the visitor's at the left (a Hebrew chat)`, geo.themRight && geo.meLeft);
      pass(`${tag}: no sideways scroll inside the window`, geo.dialogX === 0, String(geo.dialogX));
      const low = geo.pairs.filter(p => !p.disabled).map(p => ({ ...p, r: ratio(p.fg, p.bg) })).filter(p => p.r < 4.5);
      pass(`${tag}: every text in the chat is at least 4.5:1 on its own ground`, low.length === 0, JSON.stringify(low.map(p => `${p.t} ${p.r.toFixed(2)}`)));
      pass(`${tag}: the word AI appears nowhere in the window (164)`, !/\bAI\b|בינה מלאכותית/.test(geo.text));
      const pageX = await page.evaluate(() => { window.scrollTo({ left: -1e5, behavior: 'instant' }); return window.scrollX; });
      pass(`${tag}: no sideways scroll on the page`, pageX === 0, String(pageX));
      await page.screenshot({ path: join(OUT, `${label.replace(/\W+/g, '_')}${path.replace(/\W+/g, '_')}answer.png`) });
      await page.close();

      // ── 2. a ceiling ──────────────────────────────────────────────────────
      const capped = await openWindow(ctx, path, () => ({ status: 429, body: { error: 'limit', reason: 'ip_hour', note: 'x' } }));
      await capped.page.getByRole('textbox', { name: 'ההודעה שלכם' }).fill('אפשר עוד שאלה?');
      await capped.page.getByRole('button', { name: 'שליחה', exact: true }).click();
      await capped.page.waitForFunction(() => !document.querySelector('dialog[open] input[aria-label="ההודעה שלכם"]'));
      const cappedLink = await capped.page.$eval('dialog[open] [role="log"] a', a => decodeURIComponent(a.href)).catch(() => '');
      pass(`${tag}: at the ceiling the input goes, and a WhatsApp link carries the question`, cappedLink.includes('השאלה שלי: אפשר עוד שאלה?'), cappedLink.slice(-60));
      await capped.page.close();

      // ── 3. not deployed yet ───────────────────────────────────────────────
      const missing = await openWindow(ctx, path, () => ({ status: 404, body: { code: 'NOT_FOUND', message: 'Requested function was not found' } }));
      await missing.page.getByRole('textbox', { name: 'ההודעה שלכם' }).fill('יש הנחה?');
      await missing.page.getByRole('button', { name: 'שליחה', exact: true }).click();
      await missing.page.waitForFunction(() => [...document.querySelectorAll('dialog[open] [role="log"] li')].some(li => li.textContent.includes('כרגע אין לי אפשרות לענות כאן')));
      const href = await missing.page.$eval('dialog[open] [role="log"] a', a => decodeURIComponent(a.href));
      const stillOpen = await missing.page.$('dialog[open] input[aria-label="ההודעה שלכם"]');
      const linkBox = await missing.page.$eval('dialog[open] [role="log"] a', a => a.getBoundingClientRect().height);
      pass(`${tag}: the WhatsApp link in the bubble is at least 44px to tap`, linkBox >= 44, String(linkBox));
      pass(`${tag}: function not deployed → "כרגע אין לי אפשרות לענות כאן" and WhatsApp with the question; the chat stays open`,
        href.startsWith('https://wa.me/') && href.includes('השאלה שלי: יש הנחה?') && !!stillOpen, href.slice(-40));
      await missing.page.screenshot({ path: join(OUT, `${label.replace(/\W+/g, '_')}${path.replace(/\W+/g, '_')}fallback.png`) });
      await missing.page.close();
    }
    await ctx.close();
  }), (async () => {
  // The widths between: the footer's own margin is narrower than she is there.
  for (const width of [360, 900, 1100, 1280, 1393]) {
    const c = await browser.newContext({ viewport: { width, height: 760 }, locale: 'he-IL' });
    await floats(c, '/pricing', `${width}px /pricing`, null, { open: false });
    await c.close();
  }

  // ── 4. a server that never answers: the 30 s deadline ends in WhatsApp ────
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL' });
  const hang = await openWindow(ctx, '/pricing', () => 'hang');
  await hang.page.getByRole('textbox', { name: 'ההודעה שלכם' }).fill('שלום?');
  await hang.page.getByRole('button', { name: 'שליחה', exact: true }).click();
  const typing = await hang.page.waitForSelector('dialog[open] [role="log"] li >> text=כותבת תשובה', { state: 'attached', timeout: 3000 }).then(() => true).catch(() => false);
  const t0 = Date.now();
  await hang.page.waitForFunction(() => [...document.querySelectorAll('dialog[open] [role="log"] li')].some(li => li.textContent.includes('כרגע אין לי אפשרות לענות כאן')), null, { timeout: 45000 }).catch(() => {});
  const waited = (Date.now() - t0) / 1000;
  const fell = (await bubbles(hang.page)).some(t => t.includes('כרגע אין לי אפשרות לענות כאן'));
  pass('a server that never answers: "כותבת תשובה" while waiting, then WhatsApp at the deadline', typing && fell && waited < 40, `${waited.toFixed(1)} s`);
  await ctx.close();
  })()]);
} finally {
  await browser.close();
  server.stop();
}
console.log(`\nscreenshots: ${OUT}`);
console.log(fails ? `\n${fails} of ${total} FAILED` : `\nall ${total} passed`);
process.exit(fails ? 1 : 0);
