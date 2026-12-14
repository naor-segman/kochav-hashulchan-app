// Reserve tables only with the host's explicit yes (WORKPLAN 188), in a real
// browser. Two tables of 10 + one reserve of 10, three families of 10: the
// automatic run seats two, and asks about the third. "Wait" leaves the reserve
// empty; on the next run, "seat at the reserve" fills it. Read back from
// localStorage.
//
//   npm run build && node qa/reserveConfirm.mjs
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const ev = {
  id: 'e1', name: 'רזרבה', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests: [0, 1, 2].map(i => ({ id: 'g' + i, name: 'משפחה ' + (i + 1), count: 10, side: 'bride', group: 'משפחה', rsvp: 'confirmed', companions: Array.from({ length: 9 }, (_, k) => 'בן ' + (k + 1)) })),
  tables: [
    { id: 't1', name: 'שולחן 1', capacity: 10 },
    { id: 't2', name: 'שולחן 2', capacity: 10 },
    { id: 'r1', name: 'רזרבה 1', capacity: 10, reserve: true },
  ],
  seating: {}, constraints: [], lockedGuests: [], lockedTables: [], createdAt: 1, updatedAt: 1,
};

const { base, stop } = await startPreview(5198);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  await p.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(p);
  await p.evaluate((e) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify({ events: [e], activeEventId: 'e1' })), ev);
  await assertSeedHeld(p);
  await p.goto(`${base}/events/e1/seating`, { waitUntil: 'domcontentloaded' });
  const button = (re) => p.waitForFunction((src) => [...document.querySelectorAll('button')].some(x => new RegExp(src).test(x.textContent)), re.source, { timeout: 20000 });
  // Find-and-click in one step, retried: a dialog that is closing can still be
  // in the DOM for a moment while the next one opens.
  const click = (re) => p.waitForFunction((src) => {
    const el = [...document.querySelectorAll('button')].find(x => new RegExp(src).test(x.textContent));
    if (!el) return false;
    el.click();
    return true;
  }, re.source, { timeout: 20000 });
  const seating = () => p.evaluate(() => JSON.parse(localStorage.getItem('kochav_hashulchan_v1')).events[0].seating);
  await button(/הושבה אוטומטית/);
  await p.keyboard.press('Escape');

  await click(/הושבה אוטומטית/);
  await button(/^להושיב בשולחנות הרזרבה$/);
  const dialog = await p.evaluate(() => document.querySelector('[role="dialog"], [role="alertdialog"]')?.innerText || '');
  // The question counts records and seats since 192 (SeatingScreen.reserveCopy
  // test): "רשומה אחת נשארה בלי שולחן (10 מקומות). בשולחנות הרזרבה יש לה מקום
  // (10 מקומות)." — "נשארו 10 מקומות" was the copy before it.
  ok(/נשארה בלי שולחן \(10 מקומות\)/.test(dialog) && /בשולחנות הרזרבה יש לה מקום/.test(dialog), 'the dialog says how many are left and that the reserve has room', dialog.replace(/\s+/g, ' ').slice(0, 120));
  let s = await seating();
  ok(Object.values(s).length === 2 && !Object.values(s).includes('r1'), 'before any answer: two families seated, none at the reserve', JSON.stringify(s));
  await click(/^לחכות — אדבר עם האולם$/);
  await p.waitForTimeout(400);
  s = await seating();
  ok(!Object.values(s).includes('r1'), '"wait": the reserve stays empty', JSON.stringify(s));

  // Once something is seated the run button reads "חשבו מחדש", and the run
  // first asks whether to recompute (its confirm button says the same).
  await click(/^חשבו מחדש$/);
  await p.waitForFunction(() => document.querySelector('[role="dialog"], [role="alertdialog"]'), null, { timeout: 10000 });
  await p.evaluate(() => [...document.querySelector('[role="dialog"], [role="alertdialog"]').querySelectorAll('button')].find(x => /^חשבו מחדש$/.test(x.textContent)).click());
  await button(/^להושיב בשולחנות הרזרבה$/);
  await click(/^להושיב בשולחנות הרזרבה$/);
  await p.waitForTimeout(400);
  s = await seating();
  ok(Object.values(s).filter(t => t === 'r1').length === 1 && Object.keys(s).length === 3, 'the explicit yes: the third family at the reserve', JSON.stringify(s));
  ok(errs.length === 0, 'no page errors', errs.join(' | '));
} finally {
  await b.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
