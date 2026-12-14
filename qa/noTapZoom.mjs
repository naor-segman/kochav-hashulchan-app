// No zoom when a field is tapped on an iPhone (owner 11.12: "זה מגדיל את המסך
// ומוציא אותו מאיזון"). iOS Safari zooms into any field whose text is under
// 16px and stays zoomed. Measured on an emulated iPhone 13 (touch, coarse
// pointer): every visible text field on every host screen is 16px or more, the
// paste box does not take focus (and the keyboard) on its own, and on a mouse
// the fields keep their designed size.
//
//   npm run build && node qa/noTapZoom.mjs
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire('/home/user/kochav-hashulchan-app/')('playwright');

let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};
const ev = { id: 'e1', name: 'החתונה', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
  guests: [{ id: 'g1', name: 'אבי', count: 2, side: 'bride', group: 'משפחה', rsvp: 'confirmed', companions: ['רות'] }],
  tables: [{ id: 't1', name: 'שולחן 1', capacity: 10 }], seating: {}, constraints: [], createdAt: 1, updatedAt: 1 };
const ROUTES = ['setup', 'tables', 'guests', 'constraints', 'seating', 'site', 'costs', 'tasks', 'vendors', 'messages', 'nametags', 'announce', 'entrance']
  .map(r => '/events/e1/' + r).concat(['/login', '/signup', '/feedback', '/start']);
const sizes = (p) => p.evaluate(() => [...document.querySelectorAll('input, textarea, select')]
  .filter(el => !['checkbox', 'radio', 'range', 'color', 'file', 'hidden'].includes(el.type) && el.offsetParent)
  .map(el => ({ px: parseFloat(getComputedStyle(el).fontSize), what: el.getAttribute('aria-label') || el.placeholder || el.name || el.tagName })));

const { base, stop } = await startPreview(5216);
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  const open = async (ctx) => {
    const p = await ctx.newPage();
    await p.goto(base + '/app');
    // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
    await waitForMount(p);
    await p.evaluate((e) => localStorage.setItem('kochav_hashulchan_v1', JSON.stringify({ events: [e], activeEventId: 'e1' })), ev);
    await assertSeedHeld(p);
    return p;
  };
  console.log('── iPhone (touch)');
  const phone = await b.newContext({ ...devices['iPhone 13'] });
  const p = await open(phone);
  ok(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the emulation is a coarse pointer');
  let checked = 0;
  for (const r of ROUTES) {
    await p.goto(base + r, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    await p.keyboard.press('Escape').catch(() => {});
    if (r.endsWith('/guests')) {
      await p.evaluate(() => [...document.querySelectorAll('button')].find(x => /להדביק רשימה/.test(x.textContent))?.click());
      await p.waitForTimeout(400);
      ok(await p.evaluate(() => document.activeElement?.tagName !== 'TEXTAREA'), 'guests → paste: the box does not take focus by itself on a phone');
    }
    const s = await sizes(p);
    checked += s.length;
    const small = s.filter(x => x.px < 16);
    ok(small.length === 0, `${r}: ${s.length} fields, all ≥ 16px`, small.slice(0, 3).map(x => `${x.what} ${x.px}px`).join(' | '));
  }
  ok(checked > 60, 'a real number of fields was measured', String(checked));
  await phone.close();

  console.log('── desktop (mouse): sizes as designed');
  const desk = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const d = await open(desk);
  await d.goto(base + '/events/e1/guests', { waitUntil: 'domcontentloaded' });
  await d.waitForTimeout(1200);
  await d.keyboard.press('Escape').catch(() => {});
  const ds = await sizes(d);
  ok(ds.some(x => x.px === 15), 'on a mouse the fields keep their 15px', JSON.stringify([...new Set(ds.map(x => x.px))]));
  await d.evaluate(() => [...document.querySelectorAll('button')].find(x => /להדביק רשימה/.test(x.textContent))?.click());
  await d.waitForTimeout(400);
  ok(await d.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), 'on a computer the paste box still takes focus');
  await desk.close();
} finally {
  await b.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
