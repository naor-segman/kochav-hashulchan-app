/* Night 2, track 3 (spec night2 §8.6, WORKPLAN 176) — the browser flows for
 * what track 3 added, at 1440×900 and on the iPhone 13, on the mock build:
 *
 *   1. לקוח → "מה קרה בחשבון": the timeline from the detail already loaded,
 *      newest first, the fixture's error line, an event link that opens the
 *      event; and a block whose "החשבון נחסם." survives the row's remount.
 *   2. מדריך: reached from the nav (sidebar / drawer), the table of contents
 *      jumps, the technical details open only on a tap, a link goes to its
 *      screen.
 *   3. הגדרות → "מה מחובר" reads the real state: the address the panel is on,
 *      MFA from whoami (and it follows an enrolment), the notice on air.
 *
 * Every page also: no direct table request, no unmocked RPC, nothing outside
 * the mock, no CSP violation, no console error, no sideways scroll.
 */
import { join } from 'path';
import { hScroll, ALLOWED_TABLE } from './adminMock.mjs';
import { IDS } from '../fixtures/adminRpc.js';

const SIZES = [['1440×900', { viewport: { width: 1440, height: 900 } }], ['iPhone 13', { device: 'iPhone 13' }]];

export async function night2Track3({ browser, openPage, BASE, pass, SHOTS }) {
  const go = async (page, path) => {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('h1', { timeout: 8000 });
  };
  const clean = async (label, page, log) => {
    const csp = await page.evaluate(() => window.__csp);
    const bad = log.tables.filter((t) => !ALLOWED_TABLE(t));
    const x = await hScroll(page);
    pass(`${label}: no direct table request, no unmocked RPC, nothing outside, no CSP violation, no console error, no h-scroll`,
      bad.length === 0 && log.unmocked.length === 0 && log.outside.length === 0 && csp.length === 0 && log.console.length === 0 && x === 0,
      [...bad.map((t) => `${t.method} ${t.table}`), ...log.unmocked, ...log.outside, ...csp, ...log.console, x ? `scrollX=${x}` : ''].filter(Boolean).join(' | '));
  };
  const shot = (page, name, label) => page.screenshot({ path: join(SHOTS, `n3-${name}-${label.replace(/\W+/g, '')}.png`), fullPage: true });

  for (const [label, opts] of SIZES) {
    const phone = label === 'iPhone 13';

    // 1. the customer timeline
    {
      const { page, context, log } = await openPage(browser, opts);
      await go(page, `/admin/customers/${IDS.U(1)}`);
      const tl = page.getByTestId('timeline');
      await tl.waitFor();
      const lines = await tl.locator('li').allInnerTexts();
      const detailCalls = log.rpc.filter((r) => r.name === 'admin_user_detail').length;
      pass(`${label}: מה קרה בחשבון — ${lines.length} lines, newest first, the error line, one detail request`,
        lines.length >= 8 && /עדכון אחרון באירוע/.test(lines[0]) && lines.some((l) => /נתקל בשגיאה באתר/.test(l)) && /נרשם לאתר/.test(lines.at(-1) ?? '') && detailCalls === 1,
        `${lines.length} lines · first "${(lines[0] ?? '').replace(/\s+/g, ' ').slice(0, 60)}" · detail calls ${detailCalls}`);
      // Dates are LTR islands in the Hebrew line.
      const dirs = await tl.locator('bdi').evaluateAll((els) => els.map((e) => e.getAttribute('dir')));
      pass(`${label}: every timeline date sits in <bdi dir="ltr">`, dirs.length >= 8 && dirs.every((d) => d === 'ltr'), dirs.join(','));
      await shot(page, 'timeline', label);
      await tl.getByRole('link', { name: 'פתח אירוע „החתונה של דנה ויוסי”' }).click();
      await page.waitForURL(`**/admin/events/${IDS.E(1)}`);
      await page.waitForSelector('h1');
      pass(`${label}: a timeline event link opens the event`, (await page.locator('h1').innerText()).includes('החתונה של דנה ויוסי'));
      // The block's success line survives the row's ban → unban remount.
      await go(page, `/admin/customers/${IDS.U(1)}`);
      await page.getByRole('button', { name: 'חסימת החשבון' }).click();
      await page.getByRole('button', { name: 'חסימה', exact: true }).click();
      await page.getByText('החשבון נחסם.').waitFor({ timeout: 5000 }).catch(() => {});
      const row = page.getByTestId('row-ban');
      pass(`${label}: after a block the row reads "ביטול חסימה" AND still says "החשבון נחסם."`,
        (await row.getByText('ביטול חסימה', { exact: true }).count()) === 1 && (await row.getByText('החשבון נחסם.').count()) === 1);
      await clean(`${label} timeline`, page, log);
      await context.close();
    }

    // 2. the guide
    {
      const { page, context, log } = await openPage(browser, opts);
      await go(page, '/admin/dashboard');
      if (phone) await page.getByRole('button', { name: /תפריט/ }).click();
      const nav = phone ? page.locator('[role="dialog"]') : page.locator('nav').first();
      await nav.getByRole('link', { name: 'מדריך' }).click();
      await page.waitForURL('**/admin/guide');
      await page.waitForSelector('h1');
      const h2 = await page.locator('main h2').allInnerTexts();
      // Nine sections since 195.7b ("איך מטפלים בפנייה").
      pass(`${label}: מדריך from the nav — one h1, the table of contents and the nine sections`,
        (await page.locator('h1').innerText()) === 'מדריך' && h2.length === 10 && h2[1] === 'הכניסה הראשונה (5 צעדים)' && h2[3] === 'איך מטפלים בפנייה' && h2[9] === 'מה עוד לא בנוי', h2.join(' | '));
      await page.getByRole('navigation', { name: 'בעמוד הזה' }).getByRole('link', { name: 'איבדתי את הטלפון עם הקוד' }).click();
      // reset.css: scroll-behavior smooth. 700 ms measured mid-scroll on a loaded
      // machine (31.12: 343px on the way to 0), so wait until it stops moving.
      await page.waitForFunction(() => {
        const y = window.scrollY, last = window.__y; window.__y = y;
        return y > 0 && y === last;
      }, null, { polling: 150, timeout: 5000 });
      const lost = await page.evaluate(() => { const r = document.getElementById('lost').getBoundingClientRect(); return { top: Math.round(r.top), h: innerHeight, hash: location.hash }; });
      pass(`${label}: the table of contents jumps to the section`, lost.top >= 0 && lost.top < lost.h / 2 && lost.hash === '#lost', JSON.stringify(lost));
      const details = page.locator('#lost details');
      const closedBefore = !(await details.evaluate((d) => d.open));
      const hiddenText = await page.getByText('Authentication → Users').isVisible();
      await details.locator('summary').click();
      const openAfter = await details.evaluate((d) => d.open);
      pass(`${label}: "פרטים טכניים" is closed until tapped, then shows the dashboard path`, closedBefore && !hiddenText && openAfter && await page.getByText(/Authentication → Users/).isVisible());
      await shot(page, 'guide', label);
      await page.locator('#first').getByRole('link', { name: 'מצב המערכת' }).click();
      await page.waitForURL('**/admin/health');
      await page.waitForSelector('h1');
      pass(`${label}: a guide link opens its screen`, (await page.locator('h1').innerText()) === 'מצב המערכת');
      await clean(`${label} guide`, page, log);
      await context.close();
    }

    // 3. settings — what is connected, from the real state
    {
      const { page, context, log } = await openPage(browser, { ...opts, mfa: { factors: [], aal: 'aal1' },
        stateOpts: { notice: { active: true, kind: 'info', message: 'גרסה חדשה עלתה', version: 2 } } });
      await go(page, '/admin/settings');
      const list = page.getByTestId('connections');
      await list.locator('[data-row="notice"]').waitFor({ timeout: 8000 });
      const row = (k) => list.locator(`[data-row="${k}"]`).innerText();
      const domain = await row('domain');
      pass(`${label}: דומיין לפאנל shows the address the browser loaded, and that the domain is still waiting`,
        domain.includes('פועל בכתובת הזמנית — הדומיין מחכה להגדרה') && domain.includes(new URL(BASE).hostname), domain.replace(/\s+/g, ' '));
      pass(`${label}: כניסה בשני שלבים reads whoami — "לא מופעלת" before an enrolment`, (await row('mfa')).includes('לא מופעלת'));
      pass(`${label}: הודעה ללקוחות reads admin_site_notice — on air`, (await row('notice')).includes('מוצגת עכשיו ללקוחות'));
      // Enrol, and the row follows (the guard re-reads whoami on success).
      await page.getByRole('button', { name: 'הפעלה' }).click();
      await page.getByLabel('הקוד מהאפליקציה').fill('123456');
      await page.getByText(/מופעל/).first().waitFor({ timeout: 8000 });
      await page.waitForFunction(() => document.querySelector('[data-row="mfa"]')?.textContent.includes('מופעלת') && !document.querySelector('[data-row="mfa"]')?.textContent.includes('לא מופעלת'), null, { timeout: 8000 }).catch(() => {});
      const after = await row('mfa');
      pass(`${label}: after an enrolment the row says "מופעלת"`, after.includes('מופעלת') && !after.includes('לא מופעלת'), after.replace(/\s+/g, ' '));
      await shot(page, 'settings', label);
      await clean(`${label} settings`, page, log);
      await context.close();
    }
  }
}
