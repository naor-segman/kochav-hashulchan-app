/* Night 2, track 2 browser flows on the admin mock (WORKPLAN 176, spec night2
 * §8.5): block / unblock / delete, the function not deployed, the notice
 * editor with its preview and undo, the health screen's failed variant on the
 * dashboard, and MFA — enrol, the code after the password, the guard's
 * challenge. Each at 1440×900 and on an iPhone 13, each held to: no direct
 * table request, no unmocked RPC, nothing outside the mock, no CSP violation,
 * no console error, no horizontal scroll. Called from qa/adminRpcMock.mjs
 * (`--n2` runs only these). */
import { join } from 'path';
import { hScroll, ALLOWED_TABLE } from './adminMock.mjs';

const SIZES = [['1440×900', { viewport: { width: 1440, height: 900 } }], ['iPhone 13', { device: 'iPhone 13' }]];
const DANA = 'c0000000-0000-4000-8000-000000000001';

export async function night2Track2({ browser, openPage, BASE, pass, SHOTS }) {
  const go = async (page, path) => {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('h1', { timeout: 8000 });
  };
  // `expected`: HTTP statuses the flow provokes on purpose (a 404 from an
  // undeployed function, a 422 for a wrong code). Chromium logs each as
  // "Failed to load resource …" — that line, for those statuses only, is not
  // an error of the page; any other console line still fails.
  const clean = async (label, page, log, expected = []) => {
    const csp = await page.evaluate(() => window.__csp);
    const okLine = (m) => expected.some((st) => m === `Failed to load resource: the server responded with a status of ${st} (${st === 404 ? 'Not Found' : st === 422 ? 'Unprocessable Entity' : st === 403 ? 'Forbidden' : ''})`);
    log = { ...log, console: log.console.filter((m) => !okLine(m)) };
    const bad = log.tables.filter((t) => !ALLOWED_TABLE(t));
    const x = await hScroll(page);
    pass(`${label}: no direct table request, no unmocked RPC, nothing outside, no CSP violation, no console error, no h-scroll`,
      bad.length === 0 && log.unmocked.length === 0 && log.outside.length === 0 && csp.length === 0 && log.console.length === 0 && x === 0,
      [...bad.map((t) => `${t.method} ${t.table}`), ...log.unmocked, ...log.outside, ...csp, ...log.console, x ? `scrollX=${x}` : ''].filter(Boolean).join(' | '));
  };
  const shot = (page, name, label) => page.screenshot({ path: join(SHOTS, `n2-${name}-${label.replace(/\W+/g, '')}.png`), fullPage: true });

  for (const [label, opts] of SIZES) {
    // 1. ban → "חסום" → unban
    {
      const { page, context, log, state } = await openPage(browser, opts);
      await go(page, `/admin/customers/${DANA}`);
      const row = page.getByTestId('row-ban');
      await row.getByRole('button', { name: 'חסימת החשבון' }).click();
      await row.getByRole('button', { name: 'חסימה', exact: true }).click();
      await page.getByText('ביטול חסימה', { exact: true }).waitFor({ timeout: 8000 });
      const tag = await page.locator('span', { hasText: /^חסום$/ }).count();
      const fn = log.functions.at(-1);
      pass(`${label}: ban — the function got the email it knows, the tag reads "חסום", the row turned into "ביטול חסימה"`,
        fn?.body?.action === 'ban' && fn.body.confirm_email === 'dana.cohen@example.com' && fn.auth?.startsWith('Bearer ') && tag > 0 && Date.parse(state.banned[DANA]) > Date.now(),
        JSON.stringify({ fn: fn?.body, tag }));
      await shot(page, 'banned', label);
      await row.getByRole('button', { name: 'ביטול החסימה' }).first().click();
      await row.getByRole('button', { name: 'ביטול החסימה' }).last().click();
      await page.getByText('חסימת חשבון', { exact: true }).waitFor({ timeout: 8000 });
      pass(`${label}: unban — back to "חסימת חשבון", both audit pairs recorded`,
        state.banned[DANA] === null && ['user.ban', 'user.ban.done', 'user.unban', 'user.unban.done'].every((a) => state.audit.some((r) => r.action === a)));
      await clean(`${label} ban/unban`, page, log);
      await context.close();
    }
    // 2. delete with the typed email → the list, "החשבון נמחק"
    {
      const { page, context, log, state } = await openPage(browser, opts);
      await go(page, `/admin/customers/${DANA}`);
      const row = page.getByTestId('row-delete');
      await row.getByRole('button', { name: 'מחיקת החשבון…' }).click();
      await row.getByRole('button', { name: 'מחיקה…' }).click();
      const dlg = page.getByRole('alertdialog');
      const go1 = dlg.getByRole('button', { name: 'מחיקה לצמיתות' });
      const disabledFirst = await go1.isDisabled();
      await dlg.getByRole('textbox').fill('dana.cohen@example.com');
      await go1.click();
      await page.waitForURL('**/admin/customers', { timeout: 8000 }).catch(() => {});
      const toast = await page.getByText('החשבון נמחק').first().waitFor({ timeout: 5000 }).then(() => 1, () => 0);
      pass(`${label}: delete — disabled until the email is typed, then the list with "החשבון נמחק"`,
        disabledFirst && new URL(page.url()).pathname === '/admin/customers' && toast > 0 && state.deleted.includes(DANA), page.url());
      await clean(`${label} delete`, page, log);
      await context.close();
    }
    // 3. the function not deployed
    {
      const { page, context, log } = await openPage(browser, { ...opts, fnMode: 'notDeployed' });
      await go(page, `/admin/customers/${DANA}`);
      const row = page.getByTestId('row-ban');
      await row.getByRole('button', { name: 'חסימת החשבון' }).click();
      await row.getByRole('button', { name: 'חסימה', exact: true }).click();
      const alert = await row.getByRole('alert').innerText({ timeout: 8000 }).catch(() => '');
      pass(`${label}: not deployed — "הפעולה הזאת תעבוד אחרי הפעלת הפונקציה בשרת (מחכה לאישור שלכם)."`,
        alert.trim() === 'הפעולה הזאת תעבוד אחרי הפעלת הפונקציה בשרת (מחכה לאישור שלכם).', alert);
      await clean(`${label} notDeployed`, page, log, [404]);
      await context.close();
    }
    // 4. notice: edit → preview → save → undo
    {
      const { page, context, log, state } = await openPage(browser, opts);
      await go(page, '/admin/notice');
      await page.getByLabel('פעילה — מוצגת ללקוחות').check();
      await page.getByLabel('אזהרה').check();
      await page.getByLabel('הטקסט').fill('עבודות תחזוקה הלילה בין 02:00 ל־03:00');
      const counter = await page.getByTestId('notice-count').innerText();
      const preview = page.getByTestId('notice-preview').getByTestId('site-notice');
      const pv = { kind: await preview.getAttribute('data-notice-kind'), text: await preview.innerText() };
      await page.getByRole('button', { name: 'שמירה', exact: true }).click();
      await page.getByRole('button', { name: 'אישור', exact: true }).click();
      await page.locator('[data-testid="notice-status"][data-state="shown"]').waitFor({ timeout: 8000 });
      pass(`${label}: notice — counter "{n} מתוך 240", the preview is the customer bar, save shows "מוצגת עכשיו"`,
        /^\d+ מתוך 240$/.test(counter) && pv.kind === 'warning' && pv.text.includes('עבודות תחזוקה הלילה') && state.notice.active && state.notice.version === 1, JSON.stringify({ counter, pv }));
      await shot(page, 'notice', label);
      await page.getByRole('button', { name: 'ביטול', exact: true }).last().click();
      await page.locator('[data-testid="notice-status"][data-state="off"]').waitFor({ timeout: 8000 });
      pass(`${label}: notice — undo re-saves the row as it was (two notice.set audit rows)`,
        !state.notice.active && state.notice.version === 2 && state.audit.filter((a) => a.action === 'notice.set').length === 2);
      await clean(`${label} notice`, page, log);
      await context.close();
    }
    // 5. health failed → a red row on the dashboard; the health screen says "נכשל"
    {
      const { page, context, log } = await openPage(browser, { ...opts, stateOpts: { health: 'failed' } });
      await go(page, '/admin/dashboard');
      const red = page.locator('a[data-severity="red"][href="/admin/health"]');
      await red.waitFor({ timeout: 8000 });
      const foot = await page.getByTestId('purge-footer').innerText();
      pass(`${label}: health failed — a red "מחכה לכם" row to /admin/health, the footer never says "הצליח"`,
        (await red.innerText()).includes('הניקוי הלילי של התמונות נכשל') && /נכשל/.test(foot) && !/הצליח/.test(foot), foot);
      await go(page, '/admin/health');
      const verdict = page.getByTestId('purge-verdict');
      pass(`${label}: the health screen's verdict is "failed"`, (await verdict.getAttribute('data-verdict')) === 'failed');
      await shot(page, 'health-failed', label);
      await clean(`${label} health`, page, log);
      await context.close();
    }
    // 6. MFA enrol in Settings: QR (a data: URL the CSP must allow), a wrong code, the right one, the second-device push
    {
      const { page, context, log, state } = await openPage(browser, { ...opts, mfa: { factors: [], aal: 'aal1' } });
      await go(page, '/admin/settings#mfa');
      await page.getByRole('button', { name: 'הפעלה' }).click();
      const qr = page.getByAltText('קוד QR לסריקה באפליקציה');
      await qr.waitFor({ timeout: 8000 });
      const qrOk = await qr.evaluate((img) => img.complete && img.naturalWidth > 0 && img.src.startsWith('data:image/svg+xml'));
      const secret = await page.getByTestId('mfa-secret').innerText();
      await page.getByLabel('הקוד מהאפליקציה').fill('000000');
      const wrong = await page.getByRole('alert').innerText({ timeout: 8000 }).catch(() => '');
      await page.getByLabel('הקוד מהאפליקציה').fill('123456');
      await page.getByText(/^מופעל ✓/).waitFor({ timeout: 8000 });
      const push = await page.getByText(/מומלץ מאוד: להוסיף מכשיר שני/).count();
      pass(`${label}: MFA enrol — the QR loads under the CSP, the secret is shown, a wrong code says so, 123456 turns it on, the second device is pushed`,
        qrOk && secret === 'JBSWY3DPEHPK3PXP' && /הקוד לא נכון/.test(wrong) && push > 0 && state.mfa.factors.some((f) => f.status === 'verified'), JSON.stringify({ qrOk, secret, wrong }));
      await shot(page, 'mfa-on', label);
      await clean(`${label} MFA enrol`, page, log, [422]);
      await context.close();
    }
    // 7. the code after the password
    {
      const { page, context, log } = await openPage(browser, { ...opts, session: false, mfa: { factors: [{ id: 'f-a', friendly_name: 'מכשיר 1', status: 'verified' }], aal: 'aal1' } });
      await page.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' });
      await page.getByLabel('אימייל').fill('owner@example.com');
      await page.locator('#admin-password').fill('secret');
      await page.getByRole('button', { name: 'כניסה', exact: true }).click();
      await page.getByText('הקלידו את הקוד מאפליקציית האימות').waitFor({ timeout: 8000 });
      const stillLogin = new URL(page.url()).pathname === '/admin/login';
      await page.getByLabel('הקוד מהאפליקציה').fill('123456');
      await page.waitForURL('**/admin/dashboard', { timeout: 8000 }).catch(() => {});
      pass(`${label}: login — the code comes after the password, in the card; 123456 opens the panel`,
        stillLogin && new URL(page.url()).pathname === '/admin/dashboard', page.url());
      await clean(`${label} login challenge`, page, log);
      await context.close();
    }
    // 8. the guard's mfa state → the challenge → allowed
    {
      const { page, context, log } = await openPage(browser, { ...opts, mfa: { factors: [{ id: 'f-a', friendly_name: 'מכשיר 1', status: 'verified' }, { id: 'f-b', friendly_name: 'מכשיר 2', status: 'verified' }], aal: 'aal1' } });
      await page.goto(`${BASE}/admin/customers`, { waitUntil: 'networkidle' });
      await page.getByText('הקלידו את הקוד מאפליקציית האימות').waitFor({ timeout: 8000 });
      const noSoon = (await page.getByText(/בקרוב/).count()) === 0;
      const choices = await page.getByRole('radio').count();
      await shot(page, 'guard-mfa', label);
      await page.getByLabel('מכשיר 2').check();
      await page.getByLabel('הקוד מהאפליקציה').fill('123456');
      await page.getByRole('heading', { level: 1, name: 'לקוחות' }).waitFor({ timeout: 8000 });
      const verify = log.auth.find((a) => /\/factors\/f-b\/verify$/.test(a.path));
      pass(`${label}: guard — mfa required shows the code (no "בקרוב"), a choice of 2 devices, the chosen one verified, the panel opens`,
        noSoon && choices === 2 && !!verify, JSON.stringify({ noSoon, choices }));
      await clean(`${label} guard challenge`, page, log, [403]);
      await context.close();
    }
  }
}


