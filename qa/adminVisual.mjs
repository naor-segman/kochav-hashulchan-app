/* The admin panel's visual pass, by execution (WORKPLAN 176, spec §12 track 4
 * step 3). Every screen of the mock build, at 320 (touch), 390 (iPhone 13),
 * 768, 1024 and 1440:
 *
 *   1. horizontal overflow, the RTL way (scrollTo far left, scrollX !== 0);
 *   2. the sticky top bar does not cover the page title;
 *   3. CONTRAST of every visible text run against ITS OWN ground — the
 *      background composited up the ancestor chain, not white (bug class 5);
 *      4.5:1, or 3:1 for large text; disabled controls exempt (WCAG);
 *   4. BIDI, measured with Range rects (bug class 7): "A מתוך B" and
 *      "A / B" paint A to the right of B; "187.7 MB" paints number then unit;
 *      no digit-slash-digit with no spaces in RTL text at all;
 *   5. on touch: every control at least 44×44 (inline links inside a sentence
 *      exempt, WCAG 2.5.8's inline exception);
 *   6. no `class="undefined"` (bug class 9) and no console error.
 *
 * Then, at 1440, every enabled button in <main> is clicked, one per fresh
 * load, and the page must survive it: no thrown error, a heading still on
 * screen. That is the property qa/adminFlow.mjs held for the old panel.
 *
 * This replaces, for the new panel, qa/adminMobile.mjs (overflow, the top bar
 * over content, columns off-screen on a phone — the new tables become cards
 * below 768, and overflow is measured here at 320), qa/adminBidi.mjs (painted
 * number order), qa/adminFlow.mjs (every control survives a click) and
 * qa/adminNav.mjs (the nav's DOM — now in adminRpcMock.mjs and
 * AdminLayout.test.jsx). Those ran on vite.admin-preview.config.js against
 * screens that no longer exist; they were retired with it in track 4.
 *
 *   node qa/adminVisual.mjs              # builds the mock site first
 *   node qa/adminVisual.mjs --no-build   # reuse the last mock build
 *   node qa/adminVisual.mjs --out <dir>  # measure a build made elsewhere (the prove-fail)
 */
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { REPO, DEFAULT_OUT, buildAdmin, siteHeaders, serveAdmin, makeOpenPage, hScroll, launch, checklist } from './lib/adminMock.mjs';
import { IDS } from './fixtures/adminRpc.js';

const flag = (f) => process.argv.includes(f);
const SHOTS = join(REPO, 'qa', 'shots', 'admin-visual');
mkdirSync(SHOTS, { recursive: true });
const { pass, done } = checklist();

const at = process.argv.indexOf('--out');
const OUT = at > 0 ? process.argv[at + 1] : DEFAULT_OUT;
if (at < 0) buildAdmin({ out: OUT, reuse: flag('--no-build') && existsSync(join(OUT, 'index.html')) });
const server = await serveAdmin(OUT, siteHeaders());
const openPage = makeOpenPage(server.base);

const ROUTES = [
  '/admin/dashboard', '/admin/customers', `/admin/customers/${IDS.U(1)}`, '/admin/events', `/admin/events/${IDS.E(1)}`,
  '/admin/purchases', '/admin/plans', '/admin/limits', '/admin/overrides', '/admin/errors', '/admin/feedback',
  '/admin/ai', '/admin/audit', '/admin/admins', '/admin/templates', '/admin/settings',
];
const WIDTHS = [
  ['320', { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, true],
  ['390', { device: 'iPhone 13' }, true],
  ['768', { viewport: { width: 768, height: 1024 } }, false],
  ['1024', { viewport: { width: 1024, height: 768 } }, false],
  ['1440', { viewport: { width: 1440, height: 900 } }, false],
];

/** Everything measured on one loaded page, inside the page. */
function measure(touch) {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const visible = (el) => {
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  /** The element's ground: backgrounds composited from the page down to it; null if an image/gradient is in the way. */
  const ground = (el) => {
    const chain = [];
    for (let e = el; e; e = e.parentElement) chain.unshift(e);
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    let opacity = 1;
    for (const e of chain) {
      const s = getComputedStyle(e);
      if (s.backgroundImage && s.backgroundImage !== 'none') return null;
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) bg = over(c, bg);
      opacity *= Number(s.opacity);
    }
    return { bg, opacity };
  };
  const out = { contrast: [], bidi: [], slash: [], targets: [], undef: document.querySelectorAll('[class~="undefined"]').length, checked: { text: 0, pairs: 0, targets: 0 } };

  // 3. contrast, per text node's parent element
  const seen = new Set();
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.data.trim()) continue;
    const el = n.parentElement;
    if (!el || seen.has(el) || el.closest('svg, script, style, noscript')) continue;
    seen.add(el);
    if (!visible(el)) continue;
    if (el.closest('[disabled], [aria-disabled="true"]')) continue;
    const g = ground(el);
    if (!g) continue;
    const s = getComputedStyle(el);
    const fg0 = parse(s.color);
    if (!fg0) continue;
    const fg = over({ ...fg0, a: fg0.a * g.opacity }, g.bg);
    const size = parseFloat(s.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    const got = ratio(fg, g.bg);
    out.checked.text++;
    if (got < need - 0.005) out.contrast.push(`${got.toFixed(2)}<${need} "${n.data.trim().slice(0, 30)}" <${el.tagName.toLowerCase()} class="${el.className}">`);
  }

  // 4. bidi: the deepest element holding each number pair
  const els = [...document.body.querySelectorAll('*')].filter((e) => !e.closest('svg, script, style') && visible(e));
  const rectOf = (el, start, end) => {
    const idx = []; let text = '';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) { idx.push([t, text.length]); text += t.data; }
    const at = (off) => { for (let i = idx.length - 1; i >= 0; i--) if (idx[i][1] <= off) return [idx[i][0], off - idx[i][1]]; return null; };
    const a = at(start), b = at(end - 1);
    if (!a || !b) return null;
    const r = document.createRange(); r.setStart(a[0], a[1]); r.setEnd(b[0], b[1] + 1);
    const rects = [...r.getClientRects()];
    return { rect: rects[0] ?? r.getBoundingClientRect(), nodes: [a[0], b[0]] };
  };
  const lca = (x, y) => { const s = new Set(); for (let e = x.parentElement; e; e = e.parentElement) s.add(e); for (let e = y.parentElement; e; e = e.parentElement) if (s.has(e)) return e; return null; };
  for (const el of els) {
    const text = el.textContent;
    if (!/\d/.test(text)) continue;
    const rtl = getComputedStyle(el).direction === 'rtl';
    // "A מתוך B" is read right to left wherever it sits — even inside an LTR
    // box (the Hebrew word decides). "A / B" only where the line is RTL.
    for (const m of text.matchAll(/(\d[\d,.]*)( מתוך | \/ )(\d[\d,.]*)/g)) {
      if (m[2] === ' / ' && !rtl) continue;
      const A = rectOf(el, m.index, m.index + m[1].length);
      const B = rectOf(el, m.index + m[1].length + m[2].length, m.index + m[0].length);
      if (!A || !B || lca(A.nodes[0], B.nodes[1]) !== el) continue;
      if (Math.abs(A.rect.top - B.rect.top) > A.rect.height) continue; // wrapped to two lines: order is by line
      out.checked.pairs++;
      if (!(A.rect.left > B.rect.left)) out.bidi.push(`"${m[0]}" paints ${m[1]} LEFT of ${m[3]} <${el.tagName.toLowerCase()}>`);
    }
    for (const m of text.matchAll(/(\d[\d,.]*) ?(MB|GB|KB)\b/g)) {
      const A = rectOf(el, m.index, m.index + m[1].length);
      const B = rectOf(el, m.index + m[0].length - m[2].length, m.index + m[0].length);
      if (!A || !B || lca(A.nodes[0], B.nodes[1]) !== el) continue;
      if (Math.abs(A.rect.top - B.rect.top) > A.rect.height) continue;
      out.checked.pairs++;
      if (!(A.rect.left < B.rect.left)) out.bidi.push(`"${m[0]}" paints the unit before the number <${el.tagName.toLowerCase()}>`);
    }
    for (const m of rtl ? text.matchAll(/\d\/\d/g) : []) {
      const A = rectOf(el, m.index, m.index + 3);
      if (!A || A.nodes[0].parentElement !== el && lca(A.nodes[0], A.nodes[1]) !== el) continue;
      if (getComputedStyle(A.nodes[0].parentElement).direction !== 'rtl') continue;
      out.slash.push(`"${text.slice(Math.max(0, m.index - 8), m.index + 11)}" <${el.tagName.toLowerCase()}>`);
    }
  }
  // 7. tables: a word is never broken mid-letter, and the naming column stays readable
  out.broken = [];
  for (const table of document.querySelectorAll('main table')) {
    if (!visible(table)) continue;
    for (const td of table.querySelectorAll('tbody td')) {
      const tw2 = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      for (let t = tw2.nextNode(); t; t = tw2.nextNode()) {
        for (const m of t.data.matchAll(/\S{4,}/g)) {
          const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length);
          const tops = new Set([...r.getClientRects()].map((x) => Math.round(x.top)));
          if (tops.size > 1) out.broken.push(`"${m[0].slice(0, 24)}" broken over ${tops.size} lines`);
        }
      }
    }
    const first = table.querySelector('tbody td');
    const em = first ? parseFloat(getComputedStyle(first).fontSize) : 0;
    if (innerWidth >= 768 && first && first.getBoundingClientRect().width < 9 * em) out.broken.push(`first column ${Math.round(first.getBoundingClientRect().width)}px`);
  }
  out.broken = [...new Set(out.broken)];
  out.bidi = [...new Set(out.bidi)];
  out.slash = [...new Set(out.slash)];

  // 5. touch targets
  if (touch) {
    for (const el of document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="switch"]')) {
      if (!visible(el) || el.closest('[aria-hidden="true"]')) continue;
      const s = getComputedStyle(el);
      // A link inside a sentence is exempt (WCAG 2.5.8's inline exception) —
      // but only INSIDE one. A link alone on its line (the customer's email
      // on a purchase card, 112×18) was exempted just for being display:inline
      // (review 13.12). "Alone" = its nearest non-inline box holds no other
      // text than the link's own.
      if (el.tagName === 'A' && s.display === 'inline') {
        let box = el.parentElement;
        while (box && getComputedStyle(box).display === 'inline') box = box.parentElement;
        const rest = (box?.textContent ?? '').replace(el.textContent, '').replace(/[\s·•|,–—-]/g, '');
        if (rest) continue;
      }
      if (el.matches('input[type="checkbox"], input[type="radio"]') && el.closest('label') && el.closest('label').getBoundingClientRect().height >= 44) continue;
      const r = el.getBoundingClientRect();
      if (r.top < -50) continue;                                         // the skip link, parked off screen
      out.checked.targets++;
      if (r.height < 43.5 || r.width < 43.5) out.targets.push(`${Math.round(r.width)}×${Math.round(r.height)} <${el.tagName.toLowerCase()}> "${(el.getAttribute('aria-label') || el.textContent || el.placeholder || '').trim().slice(0, 24)}"`);
    }
  }
  return out;
}

const browser = await launch();
try {
  for (const [label, opts, touch] of WIDTHS) {
    const { page: pg, context: ctx, log: lg } = await openPage(browser, opts.device ? { device: opts.device } : { contextOptions: opts });
    const fails = { scroll: [], cover: [], contrast: [], bidi: [], slash: [], targets: [], undef: [], broken: [] };
    let checked = { text: 0, pairs: 0, targets: 0 };
    for (const path of ['/admin/login', '/admin/reset-password?token_hash=x&type=recovery', ...ROUTES]) {
      await pg.goto(`${server.base}${path}`, { waitUntil: 'networkidle' });
      await pg.waitForSelector('h1', { timeout: 8000 });
      await pg.waitForTimeout(200);
      // Chromium's touch emulation can answer (pointer: fine) on the first
      // loads of a fresh context; a real phone never does. Measure only once
      // the page sees the pointer it is emulating.
      if (touch && !(await pg.evaluate(() => matchMedia('(pointer: coarse)').matches))) {
        await pg.reload({ waitUntil: 'networkidle' }); await pg.waitForSelector('h1'); await pg.waitForTimeout(200);
      }
      if (touch && !(await pg.evaluate(() => matchMedia('(pointer: coarse)').matches))) fails.targets.push(`${path}: the page never saw a coarse pointer`);
      const name = path.split('/').slice(2).join('-').slice(0, 20) || 'root';
      const x = await hScroll(pg);
      if (x !== 0) fails.scroll.push(`${path} scrollX=${x}`);
      const cover = await pg.evaluate(() => { const h = document.querySelector('header'); const t = document.querySelector('main h1, h1'); if (!h || !t || !t.closest('main')) return null; return { bar: h.getBoundingClientRect().bottom, title: t.getBoundingClientRect().top }; });
      if (cover && cover.title < cover.bar) fails.cover.push(`${path} title ${cover.title} under bar ${cover.bar}`);
      const m = await pg.evaluate(measure, touch);
      checked = { text: checked.text + m.checked.text, pairs: checked.pairs + m.checked.pairs, targets: checked.targets + m.checked.targets };
      for (const k of ['contrast', 'bidi', 'slash', 'targets', 'broken']) for (const f of m[k]) fails[k].push(`${name}: ${f}`);
      if (m.undef) fails.undef.push(`${path}: ${m.undef}`);
    }
    // Screenshots after every measurement: a fullPage capture re-sets the
    // device metrics, and on the emulated phone the next page then answered
    // (pointer: fine) — observed, 390 only. Measure first, photograph after.
    if (label === '390' || label === '1440') {
      for (const path of ROUTES) {
        await pg.goto(`${server.base}${path}`, { waitUntil: 'networkidle' });
        await pg.waitForSelector('h1', { timeout: 8000 });
        await pg.screenshot({ path: join(SHOTS, `${label}-${path.split('/').slice(2).join('-').slice(0, 20)}.png`), fullPage: true });
      }
    }
    const uniq = (a) => [...new Set(a)];
    pass(`${label}: no horizontal scroll on any of ${ROUTES.length + 1} screens`, fails.scroll.length === 0, fails.scroll.join(' | '));
    pass(`${label}: the top bar never covers a page title`, fails.cover.length === 0, fails.cover.join(' | '));
    pass(`${label}: contrast on each text's own ground (${checked.text} runs)`, fails.contrast.length === 0 && checked.text > 200, uniq(fails.contrast).slice(0, 8).join(' | '));
    pass(`${label}: number pairs paint in reading order (${checked.pairs} measured)`, fails.bidi.length === 0 && checked.pairs > 5, uniq(fails.bidi).slice(0, 8).join(' | '));
    pass(`${label}: no digit/digit with no spaces in RTL text`, fails.slash.length === 0, uniq(fails.slash).slice(0, 8).join(' | '));
    if (touch) pass(`${label}: every control is at least 44×44 (${checked.targets} measured)`, fails.targets.length === 0 && checked.targets > 50, uniq(fails.targets.map((f) => f.replace(/^[^:]+: /, ""))).slice(0, process.env.ALL ? 999 : 12).join(' | '));
    pass(`${label}: in tables, no word broken mid-letter and the naming column readable`, fails.broken.length === 0, uniq(fails.broken).slice(0, 8).join(' | '));
    pass(`${label}: no class="undefined"`, fails.undef.length === 0, fails.undef.join(' | '));
    pass(`${label}: no console error on any screen`, lg.console.length === 0, lg.console.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // Long addresses on a phone (review 13.12): the fixtures' emails are 16–22
  // characters, and the cards that carry an unbreakable LTR address scrolled
  // the page sideways only from about 60. Every screen again, every address
  // lengthened to 62–67 characters with no hyphen, at 320 and on the iPhone 13.
  for (const [label, opts] of WIDTHS.filter(([, , touch]) => touch)) {
    const { page: pg, context: ctx, log: lg } = await openPage(browser, { ...(opts.device ? { device: opts.device } : { contextOptions: opts }), longEmails: true });
    const scroll = [];
    let shown = 0;
    for (const path of ROUTES) {
      await pg.goto(`${server.base}${path}`, { waitUntil: 'networkidle' });
      await pg.waitForSelector('h1', { timeout: 8000 });
      await pg.waitForTimeout(150);
      shown += await pg.evaluate((tail) => document.body.textContent.split(tail).length - 1, '.eventsandcelebrationsteam@');
      const x = await hScroll(pg);
      if (x !== 0) scroll.push(`${path} scrollX=${x}`);
      if (label === '390' && ['/admin/events', '/admin/feedback', '/admin/audit', '/admin/overrides', '/admin/purchases'].includes(path)) {
        await pg.screenshot({ path: join(SHOTS, `390-long-${path.split('/').slice(2).join('-')}.png`), fullPage: true });
      }
    }
    pass(`${label}, long emails: no horizontal scroll on any of ${ROUTES.length} screens (${shown} long addresses on screen)`, scroll.length === 0 && shown > 20, scroll.join(' | '));
    pass(`${label}, long emails: no console error`, lg.console.length === 0, lg.console.slice(0, 3).join(' | '));
    await ctx.close();
  }

  // Every enabled button in <main>, one per fresh load, at 1440: the page survives.
  if (!flag('--no-clicks')) {
    const { page, context, log } = await openPage(browser, { viewport: { width: 1440, height: 900 } });
    const broken = [];
    let clicked = 0;
    for (const path of ROUTES) {
      await page.goto(`${server.base}${path}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('h1');
      const n = await page.locator('main button:not([disabled])').count();
      for (let i = 0; i < n; i++) {
        await page.goto(`${server.base}${path}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('h1');
        const btn = page.locator('main button:not([disabled])').nth(i);
        if (!(await btn.count()) || !(await btn.isVisible())) continue;
        const what = (await btn.innerText()).trim().slice(0, 24);
        const before = log.console.length;
        try { await btn.click({ timeout: 2000 }); } catch { continue; }
        clicked++;
        await page.waitForTimeout(250);
        await page.keyboard.press('Escape');
        const alive = await page.evaluate(() => !!document.querySelector('h1, [role="dialog"]'));
        if (log.console.length > before || !alive) broken.push(`${path} "${what}" ${log.console.slice(before).join(';').slice(0, 120)}`);
      }
    }
    pass(`1440: every button in <main> survives a click (${clicked} clicked)`, broken.length === 0 && clicked > 40, broken.slice(0, 6).join(' | '));
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
done(`\nscreenshots: ${SHOTS}`);
