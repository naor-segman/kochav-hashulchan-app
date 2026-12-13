// The greeter at the door when the signal comes and goes (29.9 second
// review, סב12). Measured before the fix: three check-ins in a dead spot all
// reverted under one line that named nobody; when the signal came back 0 of
// them were re-sent; the line stayed up even after the other greeter checked
// those families in; and a reload with no signal replaced the whole door with
// "שגיאת חיבור — נסו לרענן את הדף".
//
// Production-shaped build pointed at a stub this script answers.
//   node qa/doorOutbox.mjs
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startPreview } from './lib/preview.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium } = createRequire(ROOT + '/')('playwright');
const SUPA = 'http://127.0.0.1:4797';
const OUT  = mkdtempSync(join(tmpdir(), 'dooroutbox-'));
let fails = 0;
const ok = (c, what, detail = '') => {
  if (!c) fails++;
  console.log(`  ${c ? 'ok  ' : 'FAIL'} ${what}${detail ? '  — ' + detail : ''}`);
};

execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: ROOT, stdio: 'inherit',
  env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'qa-dummy-key' },
});
const server = await startPreview(4796, ROOT, ['--outDir', OUT]);
const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium',
  args: ['--no-proxy-server'],
});

// A stub server with state: the guests' arrivedSeats, what the mark RPC does
// (ok | fail), and whether the data RPC answers at all.
function stub() {
  const st = {
    seats: { g1: [], g2: [] }, marks: [], markMode: 'ok', dataMode: 'ok', delays: [], dataDelay: 0,
    data() {
      return {
        id: '11111111-1111-4111-8111-111111111111', name: 'החתונה של דנה ויוסי', writes_open: true,
        guests: [{ id: 'g1', name: 'יעל כהן', count: 2, arrivedSeats: st.seats.g1 },
                 { id: 'g2', name: 'איתי לוי', count: 1, arrivedSeats: st.seats.g2 }],
        tables: [{ id: 't1', name: 'שולחן 1', capacity: 10 }], seating: { g1: 't1', g2: 't1' },
      };
    },
  };
  st.route = r => {
    const u = r.request().url();
    if (u.includes('hostess_mark_arrival_by_token')) {
      const b = JSON.parse(r.request().postData() || '{}');
      st.marks.push({ ...b, mode: st.markMode });
      const wait = st.delays.shift() || 0;
      if (wait) {
        // A slow network: the server applies the write only when it answers.
        return new Promise(done => setTimeout(() => {
          st.seats[b.guest_id] = b.seats; done(r.fulfill({ status: 204, body: '' }));
        }, wait));
      }
      if (st.markMode === 'fail') return r.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"unavailable"}' });
      st.seats[b.guest_id] = b.seats;
      return r.fulfill({ status: 204, body: '' });
    }
    if (u.includes('hostess_data_by_token')) {
      if (st.dataMode === 'down') return r.abort('internetdisconnected');
      const body = JSON.stringify(st.data());          // the server's state NOW
      if (st.dataDelay) {                             // …delivered later
        const wait = st.dataDelay; st.dataDelay = 0;
        return new Promise(done => setTimeout(() => done(r.fulfill({ status: 200, contentType: 'application/json', body })), wait));
      }
      return r.fulfill({ status: 200, contentType: 'application/json', body });
    }
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  };
  return st;
}

async function door(st) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await ctx.route(SUPA + '/**', st.route);
  const p = await ctx.newPage();
  await p.clock.install();
  await p.goto(server.base + '/hostess/xxxxxxxx');
  await p.waitForTimeout(800);
  return { ctx, p };
}
const text = p => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim());
const tapFamily = async (p, q) => {
  await p.fill('input[type="search"]', q);
  await p.waitForTimeout(250);
  await p.locator('button', { hasText: /כולם הגיעו|הגיע\/ה/ }).first().click();
  await p.waitForTimeout(400);
};
// The counter steps aside while a name is in the search box, so the results
// sit right under it above a phone keyboard (EntranceScreen, 192 M-07 /
// DP-03). Every check below types a name first, so "N מתוך 3" was simply not
// on the page and four checks read `undefined` against a door that was right.
// The count is read with the search cleared — not an action on any data —
// and the search is put back for whatever the check taps next.
const countNow = async p => {
  const q = await p.inputValue('input[type="search"]').catch(() => '');
  if (q) { await p.fill('input[type="search"]', ''); await p.waitForTimeout(150); }
  const n = (await text(p)).match(/(\d+) מתוך 3/)?.[1];
  if (q) await p.fill('input[type="search"]', q);
  return n;
};
const refresh = async p => { await p.clock.runFor(26000); await p.waitForTimeout(600); };

try {
  console.log('── a failed check-in is named, and re-sent when the signal is back');
  {
    const st = stub();
    const { ctx, p } = await door(st);
    st.markMode = 'fail';
    await tapFamily(p, 'יעל');
    let t = await text(p);
    ok(/לא נשמר: .*יעל כהן/.test(t), 'the failure names the family', t.match(/לא נשמר[^—]*/)?.[0] || t.slice(0, 120));
    // 192 DP-11: a failed save that is not the LINK refusing it is queued and
    // re-sent, and the family stays checked in on screen with a "ממתין לשליחה"
    // tag (EntranceScreen, greeter192 test) — it used to spring back while the
    // line promised a retry. This check expected the old spring-back.
    const held = await countNow(p);
    ok(held === '2' && /ממתין לשליחה/.test(t), 'the family stays checked in, marked as waiting to be sent', `${held} מתוך 3`);
    st.markMode = 'ok';
    await refresh(p);
    t = await text(p);
    const resent = st.marks.filter(m => m.mode === 'ok' && m.guest_id === 'g1');
    ok(resent.length === 1 && JSON.stringify(resent[0].seats) === '[0,1]', 'the check-in was re-sent once, with the seats asked for', JSON.stringify(st.marks));
    ok(JSON.stringify(st.seats.g1) === '[0,1]', 'the server has the family in', JSON.stringify(st.seats.g1));
    ok(!/לא נשמר/.test(t), 'the failure line is gone');
    const shown = await countNow(p);
    ok(shown === '2', 'and the count shows them', `${shown} מתוך 3`);
    await ctx.close();
  }

  console.log('\n── the other greeter checked them in meanwhile: nothing re-sent, the line goes');
  {
    const st = stub();
    const { ctx, p } = await door(st);
    st.markMode = 'fail';
    await tapFamily(p, 'יעל');
    st.seats.g1 = [0, 1];          // the other greeter's phone, which had signal
    st.markMode = 'ok';
    await refresh(p);
    const t = await text(p);
    ok(st.marks.filter(m => m.mode === 'ok').length === 0, 'no second write', JSON.stringify(st.marks));
    ok(!/לא נשמר/.test(t), 'the failure line is gone');
    await ctx.close();
  }

  console.log('\n── a reload with no signal keeps the list');
  {
    const st = stub();
    st.seats.g2 = [0];
    const { ctx, p } = await door(st);
    ok(/1 מתוך 3/.test(await text(p)), 'loaded online');
    st.dataMode = 'down';
    await p.reload();
    await p.waitForTimeout(800);
    const t = await text(p);
    ok(/החתונה של דנה ויוסי/.test(t) && /1 מתוך 3/.test(t), 'the event and its count are still on screen', t.slice(0, 120));
    ok(/אין חיבור כרגע — הרשימה מעודכנת לשעה/.test(t), 'and it says the list is not fresh');
    ok(!/נסו לרענן/.test(t), 'no advice to refresh');
    st.dataMode = 'ok';
    await refresh(p);
    ok(!/הרשימה מעודכנת לשעה/.test(await text(p)), 'the note goes once a refresh works');
    await ctx.close();
  }

  console.log('\n── two taps on one family, the first still on the wire when a refresh lands (סב22)');
  {
    const st = stub();
    const { ctx, p } = await door(st);
    await p.fill('input[type="search"]', 'יעל');
    await p.waitForTimeout(250);
    await p.locator('button[aria-label^="סימון חלקי"]').first().click();
    await p.waitForTimeout(200);
    const chip = name => p.evaluate(n => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === n)?.click(), name);
    st.delays = [800, 3000];            // seat 1 answers at 0.8 s, seat 2 at 3 s
    await chip('יעל כהן');
    await p.waitForTimeout(50);
    await chip('אורח 2');
    await p.waitForTimeout(1500);       // the first write is back, the second is not
    await p.clock.runFor(26000);        // …and the refresh lands now, reading [0]
    await p.waitForTimeout(400);
    const mid = await countNow(p);
    ok(mid === '2', 'the second tap is still on screen while it is being saved', `shows ${mid} of 3; server has ${JSON.stringify(st.seats.g1)}`);
    await p.waitForTimeout(2500);
    ok(JSON.stringify(st.seats.g1) === '[0,1]', 'and the server ends with both', JSON.stringify(st.seats.g1));
    await ctx.close();
  }

  console.log('\n── a double tap is one tap; a deliberate second tap still undoes (סב24)');
  {
    const st = stub();
    const { ctx, p } = await door(st);
    await p.fill('input[type="search"]', 'יעל');
    await p.waitForTimeout(250);
    const big = p.locator('button', { hasText: /כולם הגיעו|כל 2 הגיעו/ }).first();
    await big.click();
    await p.waitForTimeout(180);
    await big.click();
    await p.waitForTimeout(600);
    ok(st.marks.length === 1 && JSON.stringify(st.seats.g1) === '[0,1]', 'two taps 180 ms apart: one write, the family is in',
       `${st.marks.length} writes, server ${JSON.stringify(st.seats.g1)}`);
    await p.waitForTimeout(900);
    await big.click();
    await p.waitForTimeout(600);
    ok(JSON.stringify(st.seats.g1) === '[]', 'a tap a second later still un-checks', JSON.stringify(st.seats.g1));
    await ctx.close();
  }

  console.log('\n── a slow refresh that left before a tap must not undo it (סב35)');
  {
    const st = stub();
    const { ctx, p } = await door(st);
    await p.fill('input[type="search"]', 'יעל');
    await p.waitForTimeout(250);
    st.dataDelay = 1500;                // the next refresh reads [] now, answers in 1.5 s
    await p.clock.runFor(26000);        // …it leaves
    await p.waitForTimeout(100);
    await p.locator('button', { hasText: /כולם הגיעו/ }).first().click();   // the tap saves at once
    await p.waitForTimeout(2200);       // the stale answer has landed
    const n = await countNow(p);
    ok(JSON.stringify(st.seats.g1) === '[0,1]' && n === '2', 'the family stays checked in on screen', `shows ${n} of 3; server ${JSON.stringify(st.seats.g1)}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.stop();
  rmSync(OUT, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
