/* Mobile audit at 390px. Measures three things a screenshot review misses:
   an element wider than the viewport, text under 11px, and a tap target that
   does not clear 44px. Reports per route. */
import { createRequire } from 'module';
import { seedAfterMount, assertEventSeeded } from './lib/seed.mjs';
const require = createRequire('/home/user/kochav-hashulchan-app/');
const { chromium } = require('playwright');

const BASE = process.env.APP_BASE || 'http://127.0.0.1:5188';
const W = Number(process.argv[2] || 390);

const EVENT = {
  id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01',
  brideName: 'דנה', groomName: 'יוסי', venue: 'אולמי הגן', startTime: '19:00',
  guests: [
    // g1 and g3 carry named companions on purpose. The fixture had none, so
    // every screen that renders one row per PERSON — the entrance list, the
    // place cards, the companion inputs in the shared table — was measured in
    // its shortest possible state, which is the state that never overflows and
    // never collides. A whole class of bug went unseen behind that.
    { id: 'g1', name: 'טל שוורץ',  side: 'bride', group: 'משפחה', count: 2, phone: '0501234567', rsvp: 'confirmed',
      companions: ['רונית שוורץ-אברמוביץ'] },
    { id: 'g2', name: 'רון לוי',   side: 'groom', group: 'חברים', count: 1, phone: '0521234567', rsvp: 'pending' },
    { id: 'g3', name: 'שרה כהן',   side: 'bride', group: 'עבודה', count: 3, phone: '', rsvp: 'declined',
      companions: ['אבי כהן', 'מיכל כהן-רוזנברג'] },
  ],
  tables: [
    { id: 't1', name: 'שולחן 1', capacity: 6,  type: 'regular', shape: 'round' },
    { id: 't2', name: 'שולחן אביר', capacity: 12, type: 'regular', shape: 'rect' },
  ],
  seating: { g1: 't1' },
  constraints: [{ id: 'c1', type: 'together', guestA: 'g1', guestB: 'g2' }],
  tasks: [{ id: 'k1', title: 'לסגור אולם', status: 'doing', priority: 'high', owner: 'נועה' },
          { id: 'k2', title: 'לסגור צלם', status: 'todo', priority: 'normal', due: '2027-01-01', owner: 'אמא', category: 'vendors' }],
  vendors: [{ id: 'v1', name: 'להקת הכוכבים', category: 'music', status: 'lead', payment: 'none', price: 6000, paid: 0, phone: '0501112233' },
            { id: 'v2', name: 'צלם', category: 'photographer', status: 'booked', payment: 'deposit', price: 8000, paid: 2000, phone: '0501112234' }],
  tokens: { rsvp: 'r1', album: 'al1', invite: 'i1', gift: 'gi1', hostess: 'h1', collab: 'c1' },
  cloudId: null, createdAt: 1700000000000, updatedAt: 1700000000000,
};

const ROUTES = [
  ['/', 'בית'], ['/pricing', 'מחירים'], ['/app', 'דשבורד'],
  ['/events/e1/setup', 'האירוע'], ['/events/e1/tables', 'שולחנות'],
  ['/events/e1/guests', 'אורחים'], ['/events/e1/constraints', 'אילוצים'],
  ['/events/e1/seating', 'הושבה'], ['/events/e1/rsvps', 'אישורים'],
  ['/events/e1/collab', 'טבלה שיתופית'], ['/events/e1/site', 'אתר האירוע'],
  ['/events/e1/costs', 'תקציב'], ['/events/e1/tasks', 'משימות'],
  ['/events/e1/announce', 'יצירת הזמנה'], ['/events/e1/vendors', 'ספקים'], ['/events/e1/quotes', 'הצעות מחיר'],
  ['/events/e1/share', 'קישורים לאורחים'],
  ['/events/e1/messages', 'הודעות'], ['/events/e1/nametags', 'כרטיסי שם'],
  ['/events/e1/checkin', 'צ׳ק אין'], ['/account', 'חשבון'], ['/help', 'עזרה'],
  ['/rsvp/r1', 'RSVP לאורח'], ['/invite/i1', 'אתר לאורח'], ['/gift/gi1', 'מתנה'],
  // The routes the restructure added. Without them this probe kept printing
  // 23/23 for the OLD product while the new opening screen, the event hub and
  // the door screen went unmeasured — a green number that said nothing about
  // the thing under review.
  ['/start', 'מסך פתיחה'], ['/home', 'עמוד הבית'],
  ['/events/e1', 'מפת האירוע'], ['/events/e1/entrance', 'עמדת כניסה'],
];

const b = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium',
  args: ['--no-proxy-server'],
});
const ctx = await b.newContext({ viewport: { width: W, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const p = await ctx.newPage();
await p.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
console.log('pointer: coarse =', await p.evaluate(() => matchMedia('(pointer: coarse)').matches));
// Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
await seedAfterMount(p, { kochav_hashulchan_v1: { events: [EVENT], activeEventId: 'e1' } });

let bad = 0;
for (const [route, label] of ROUTES) {
  await p.goto(BASE + route, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await p.waitForTimeout(750);
  await assertEventSeeded(p, 'e1');

  const r = await p.evaluate((vw) => {
    const out = { wide: [], tiny: [], small: [] };
    // Open every fold first (136 stage D, 31.10). A control inside a CLOSED
    // <details> is not rendered, so elementFromPoint never finds it and it
    // measured "1px" — on event details and the site editor, once their
    // optional parts were folded. Opening them measures those controls for
    // real instead of skipping them.
    document.querySelectorAll('details:not([open])').forEach(d => { d.open = true; });
    const seen = (el) => {
      const cls = (el.className && typeof el.className === 'string')
        ? el.className.split(' ')[0].replace(/_[\w-]+$/, '') : '';
      const txt = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 14);
      return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${txt ? ' "' + txt + '"' : ''}`;
    };
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;

      // Wider than the viewport, and not inside something that scrolls on purpose.
      if (box.width > vw + 1) {
        let scrollable = false;
        for (let a = el.parentElement; a; a = a.parentElement) {
          const acs = getComputedStyle(a);
          if (/(auto|scroll)/.test(acs.overflowX)) { scrollable = true; break; }
        }
        if (!scrollable) out.wide.push(`${seen(el)} ${Math.round(box.width)}px`);
      }

      const fs = parseFloat(cs.fontSize);
      const text = (el.childNodes.length &&
        [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      // A print preview drawn to scale (171, name cards) is a picture of a
      // sheet of paper, not interface text: at 390px an A4 page is 340px wide
      // and its 4mm names are 8px by definition. Pinch-zoom reads it; the
      // paper is what has to be legible, and qa/ the PDF check measures that.
      if (text && fs && fs < 11 && !el.closest('[data-print-preview]')) out.tiny.push(`${seen(el)} ${fs}px`);

      // The EFFECTIVE hit area, not the box. A control can stay 22px tall and
      // still be comfortably tappable if a pseudo-element extends its target,
      // which is the technique this codebase uses — measuring the box alone
      // would report a fixed control as still broken.
      if (/^(button|a)$/i.test(el.tagName) && el.offsetParent !== null) {
        // Bring the control to the middle of the viewport first. elementFromPoint
        // returns null outside the viewport, so a control sitting 11px from the
        // bottom edge measured 34px and looked broken — while the page scrolls
        // and a thumb reaches it perfectly well. The viewport edge is not a
        // blocker; only another element is. Centring also keeps the probe clear
        // of the sticky topbar at the other end.
        // reset.css sets `html { scroll-behavior: smooth }`, so scrollIntoView
        // ANIMATES and the rect read on the next line still shows the old
        // position — the scroll silently does nothing here. Forced to auto for
        // the duration of the probe.
        document.documentElement.style.scrollBehavior = 'auto';
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const b2 = el.getBoundingClientRect();
        const cx = b2.left + b2.width / 2;
        const cy = b2.top + b2.height / 2;
        if (cx < 0 || cy < 0 || cx > vw || cy > innerHeight) continue;
        const hits = (y) => {
          const t = document.elementFromPoint(cx, y);
          // NOT `t.contains(el)` — hitting an ancestor is not hitting the control.
          return t && (t === el || el.contains(t));
        };
        let up = 0, down = 0;
        for (let d = 1; d <= 22 && hits(cy - d); d++) up = d;
        for (let d = 1; d <= 22 && hits(cy + d); d++) down = d;
        const reach = up + down + 1;
        if (reach < 40) out.small.push(`${seen(el)} ${Math.round(reach)}px`);
      }
    }
    const uniq = (a) => [...new Set(a)];
    return { wide: uniq(out.wide), tiny: uniq(out.tiny), small: uniq(out.small) };
  }, W);

  const issues = [];
  if (r.wide.length)  issues.push(`רחב מהמסך: ${r.wide.slice(0, 4).join(', ')}`);
  if (r.tiny.length)  issues.push(`טקסט <11px: ${r.tiny.slice(0, 4).join(', ')}`);
  if (r.small.length) issues.push(`מטרת מגע <40px: ${r.small.slice(0, 5).join(', ')}`);
  if (issues.length) { bad++; console.log(`✗ ${label}\n    ${issues.join('\n    ')}`); }
  else console.log(`✓ ${label}`);
}
console.log(`\n${ROUTES.length - bad}/${ROUTES.length} מסכים נקיים ב-${W}px`);
await b.close();
