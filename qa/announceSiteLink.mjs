/* "אתר האירוע" inside the announcements editor's hint — its whole tap area,
 * on every tab and toggle state that shows it (sweep 13.12, review finding).
 *
 * The link is one line of text inside a hint, so on a touch screen it gets
 * invisible padding below the text to reach 44px (AnnouncementsEditorScreen
 * .inlineLink). hitAreaFull and mobile open the editor on its defaults, where
 * the hint is the last thing in the card. On "שמרו את התאריך" with "כפתור
 * אישור הגעה" ticked a SECOND hint followed it and painted over 18-26px of
 * that padding — the fix did nothing there, and the gate was green.
 *
 * So, in each state: walk the link's box in 2px rows at three x positions and
 * ask elementFromPoint who gets the tap. Every row must go to the link; the
 * box must be ≥44px tall on touch; it must end inside its card (not on the
 * gap between cards); and the "קישור לאתר האירוע" toggle row right above must
 * keep its own 44px.
 *
 *   npx vite build --outDir <dist> && node qa/announceSiteLink.mjs --outDir <dist> [--port 4917]
 *
 * Exit code = number of failures.
 */
import { createRequire } from 'module';
import { startPreview } from './lib/preview.mjs';
import { seedAfterMount, assertEventSeeded } from './lib/seed.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DIST = arg('--outDir', null);
const PORT = Number(arg('--port', 4917));

const ann = (kind, extra) => ({ enabled: false, mode: 'design', ready: null, headline: 'כותרת', subheadline: '', message: '',
  showCountdown: kind === 'saveTheDate', showLocation: false, showSite: true, ...extra });

function store(announcements) {
  return { activeEventId: 'e1', events: [{
    id: 'e1', name: 'החתונה של דנה ויוסי', type: 'חתונה', date: '2027-06-01', brideName: 'דנה', groomName: 'יוסי',
    venue: 'אולמי הגן הקסום', guests: [], tables: [], seating: {}, constraints: [],
    tokens: { invite: 'i1' }, eventSite: { enabled: false }, announcements, createdAt: 1, updatedAt: 1,
  }] };
}

// [label, which tab to open, announcements]
const STATES = [
  ['save-the-date, RSVP ticked', 'שמרו את התאריך', { saveTheDate: ann('saveTheDate', { showRsvp: true }) }],
  ['save-the-date, RSVP off',    'שמרו את התאריך', { saveTheDate: ann('saveTheDate', { showRsvp: false }) }],
  ['invitation',                 'הזמנה',          { invitation: ann('invitation', { showRsvp: true }) }],
];
const VIEWS = {
  'iPhone 13': { ...devices['iPhone 13'] },
  '320 touch': { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  '750x342 touch': { viewport: { width: 750, height: 342 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

let fails = 0;
const check = (name, ok, detail) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${JSON.stringify(detail)}`); };

const server = await startPreview(PORT, process.cwd(), DIST ? ['--outDir', DIST] : []);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-proxy-server'] });
try {
  for (const [view, opts] of Object.entries(VIEWS)) {
    for (const [label, tab, announcements] of STATES) {
      const ctx = await browser.newContext({ ...opts, locale: 'he-IL', serviceWorkers: 'block' });
      const p = await ctx.newPage();
      await p.goto(server.base + '/app', { waitUntil: 'domcontentloaded' });
      await seedAfterMount(p, { kochav_hashulchan_v1: store(announcements),
        kochav_consent_v1: { analytics: false, at: '2026-12-13T00:00:00.000Z' } });
      await p.goto(server.base + '/events/e1/announce', { waitUntil: 'domcontentloaded' });
      await assertEventSeeded(p, 'e1');
      await p.locator('button[aria-pressed]', { hasText: tab }).first().click();
      const link = p.locator('a[href="/events/e1/site"]', { hasText: 'אתר האירוע' }).first();
      await link.waitFor({ timeout: 8000 });
      // Centre it, so no sticky bar or fixed button sits on it.
      await link.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await p.waitForTimeout(250);
      const r = await link.evaluate((el) => {
        const rects = [...el.getClientRects()];
        const top = Math.min(...rects.map(q => q.top)), bottom = Math.max(...rects.map(q => q.bottom));
        const left = Math.min(...rects.map(q => q.left)), right = Math.max(...rects.map(q => q.right));
        const card = el.closest('[data-tour="announce.show"]').getBoundingClientRect();
        const toggle = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'קישור לאתר האירוע');
        const tr = toggle.getBoundingClientRect();
        const rows = [], missed = [];
        for (let y = top + 1; y < bottom - 0.5; y += 2) {
          for (const fx of [0.2, 0.5, 0.8]) {
            const x = left + (right - left) * fx, hit = document.elementFromPoint(x, y);
            rows.push(Math.round(y - top));
            if (!hit || !el.contains(hit)) missed.push(`${Math.round(y - top)}@${fx}:${hit ? hit.tagName + '.' + (hit.className || '').toString().slice(0, 20) : 'null'}`);
          }
        }
        // The toggle row: its own height, walked at the x where the link sits
        // (clamped into the row — on a wide screen the toggles are a grid).
        let tHits = 0;
        const tx = Math.min(Math.max((left + right) / 2, tr.left + 2), tr.right - 2);
        for (let y = tr.top + 0.5; y < tr.bottom; y += 1) { const h = document.elementFromPoint(tx, y); if (h && toggle.contains(h)) tHits++; }
        return { h: Math.round(bottom - top), toggleOnScreen: tr.top >= 0, past: Math.round(bottom - card.bottom), missed, toggleH: tHits };
      });
      const tag = `${view} · ${label}`;
      check(`${tag}: link box ≥44px`, r.h >= 44, { h: r.h });
      check(`${tag}: every row of the box taps the link`, r.missed.length === 0, { missed: r.missed.slice(0, 8), n: r.missed.length });
      check(`${tag}: tap area ends inside its card`, r.past <= 0, { pastCardBottom: r.past });
      check(`${tag}: the toggle above keeps 44px`, r.toggleOnScreen && r.toggleH >= 43, { toggleRows: r.toggleH, onScreen: r.toggleOnScreen });
      // And a real tap at the bottom of the box opens the event site.
      const box = await link.evaluate(el => { const q = [...el.getClientRects()]; return { x: (q[0].left + q[0].right) / 2, y: Math.max(...q.map(z => z.bottom)) - 4 }; });
      await p.touchscreen.tap(box.x, box.y);
      await p.waitForTimeout(500);
      check(`${tag}: a tap 4px above the box's bottom opens /site`, p.url().endsWith('/events/e1/site'), { url: p.url().replace(server.base, '') });
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  server.stop();
}
console.log(`\n${fails} failure(s)`);
process.exit(fails);
