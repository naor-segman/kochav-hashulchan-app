/* 192 — the tables screen on a phone, measured in a real browser.
 *
 * The owner, on his own iPhone: "כל הממשק בטלפון לא כזה נוח". The audit's
 * findings in the tables area that only layout can show are measured here —
 * jsdom has no layout. Each check prints PASS/FAIL with the numbers; the exit
 * code is the number of failures.
 *
 *   node qa/tables192.mjs [--outDir <built dist>] [--port 5331] [--only list,sketch,…]
 *
 * Build first (npx vite build --outDir <dir>). Seeds its own events; no
 * network, no account.
 *
 * Rules this file keeps (CLAUDE.md): tap targets by elementFromPoint, never by
 * the box; sideways overflow by scrollTo({left:-1e5}) then scrollX !== 0,
 * never scrollWidth; Chromium from the /opt/pw-browsers/chromium symlink with
 * --no-proxy-server.
 */
import { createRequire } from "module";
import { startPreview } from "./lib/preview.mjs";
import { outDir } from "./lib/outDir.mjs";

import { assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DIST = arg("--outDir", null);
const PORT = Number(arg("--port", 5331));
const ONLY = (arg("--only", "") || "").split(",").filter(Boolean);
const OUT = outDir("tables192");
const want = (k) => ONLY.length === 0 || ONLY.includes(k);

// ── A hall like a real one: 30 tables on a venue map, a dance floor, a bar
//    beside table 28, a reserve table, 220 guests seated round them. ────────
function seed() {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const guests = Array.from({ length: 220 }, (_, i) => ({ id: `g${i}`, name: `אורח ${i}`, count: 1 + (i % 3 === 0 ? 1 : 0),
    side: i % 2 ? "bride" : "groom", rsvp: i % 9 === 0 ? "declined" : "confirmed" }));
  const tables = Array.from({ length: 30 }, (_, i) => ({ id: `e1-t${i}`, name: i === 29 ? "רזרבה 1" : `שולחן ${i + 1}`,
    capacity: i % 7 === 0 ? 12 : 10, shape: i % 7 === 0 ? "rect" : "round", reserve: i === 29, type: i % 7 === 0 ? "knight" : "regular" }));
  const seating = {};
  guests.forEach((g, i) => { if (g.rsvp !== "declined" && i % 3 !== 0) seating[g.id] = tables[i % 29].id; });
  const cols = 7;
  const floorPlan = { aspect: 1.6,
    tablePositions: Object.fromEntries(tables.map((t, i) => [t.id, { x: 0.06 + (i % cols) * (0.88 / (cols - 1)), y: 0.1 + Math.floor(i / cols) * 0.12, len: 0.05 }])),
    elements: [{ id: "el1", kind: "dancefloor", label: "רחבת ריקודים", x: 0.5, y: 0.9, len: 0.3, wid: 0.1 },
               { id: "el2", kind: "bar", label: "בר", x: 0.95, y: 0.5, len: 0.05, wid: 0.15 }] };
  void rnd;
  const e1 = { id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-10", guests, tables, seating, constraints: [], floorPlan, createdAt: 1, updatedAt: 1 };
  const e2 = { id: "e2", name: "בר המצווה", type: "בר מצווה", date: "2027-03-01", guests: [], tables: [], seating: {}, constraints: [], createdAt: 2, updatedAt: 2 };
  return { events: [e1, e2], activeEventId: "e1" };
}

// A drawn PNG to upload as a sketch.
async function png(b) {
  const pg = await b.newPage({ viewport: { width: 800, height: 500 } });
  await pg.setContent('<body style="margin:0;background:#eee"><div style="position:absolute;inset:40px;border:6px solid #333"></div></body>');
  const buf = await pg.screenshot({ type: "png" });
  await pg.close();
  return buf;
}

let fails = 0;
const check = (name, ok, detail) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`); };

const VIEWS = { iphone: () => ({ ...devices["iPhone 13"] }), desk: () => ({ viewport: { width: 1440, height: 900 } }),
  "iphone-landscape": () => ({ ...devices["iPhone 13 landscape"] }) };

async function open(b, base, view, { path = "/events/e1/tables", mutate } = {}) {
  const ctx = await b.newContext({ ...VIEWS[view](), locale: "he-IL" });
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  p.errs = [];
  p.on("pageerror", e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(base + "/app");
  // Seed after the app has mounted: it writes its own empty store on mount,
  // and since App.jsx left the entry chunk (192 P-11) that write can land
  // after the seed. Then the section opened an empty event and its first
  // click timed out — a different section each run ("marker", "tray",
  // "taps"), passing alone, failing in a sweep (13.12; qa/announceNames.mjs).
  await p.waitForFunction(() => !document.querySelector("[data-boot]"));
  await p.waitForTimeout(300);
  const s = seed(); if (mutate) mutate(s);
  await p.evaluate((s) => {
    localStorage.setItem("kochav_hashulchan_v1", JSON.stringify(s));
    localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem("kochav_tour_v1", JSON.stringify({ tables: 1, floorplan: 1, dashboard: 1, hub: 1, seating: 1, guests: 1 }));
  }, s);
  await assertSeedHeld(p);
  await p.goto(base + path, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(1000);
  return { ctx, p };
}
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === "e1"));
const tab = async (p, name) => { await p.getByRole("button", { name }).first().click(); await p.waitForTimeout(400); };
const sideways = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: "instant" }); return x; });

/** The real hit box of an element: from its centre outward, how far does
 *  elementFromPoint still land on it (or inside it)? Scrolled into view first. */
async function hitBox(loc) {
  await loc.scrollIntoViewIfNeeded();
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const own = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
    if (!own(cx, cy)) return { w: 0, h: 0, centre: false, box: [Math.round(r.width), Math.round(r.height)] };
    let l = 0, rr = 0, t = 0, bb = 0;
    while (l < 80 && own(cx - l - 1, cy)) l++;
    while (rr < 80 && own(cx + rr + 1, cy)) rr++;
    while (t < 80 && own(cx, cy - t - 1)) t++;
    while (bb < 80 && own(cx, cy + bb + 1)) bb++;
    return { w: l + rr + 1, h: t + bb + 1, centre: true, box: [Math.round(r.width), Math.round(r.height)] };
  });
}

/** One section on one view; a section that throws is a failure, not a crash. */
async function section(name, fn) {
  try { await fn(); } catch (e) { check(`${name} ran to the end`, false, String(e.message || e).split("\n")[0].slice(0, 200)); }
}

const { base, stop } = await startPreview(PORT, process.cwd(), DIST ? ["--outDir", DIST] : []);
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });
console.log("out:", OUT);
try {
  // ── T-01: the list tab ────────────────────────────────────────────────────
  if (want("list")) for (const view of ["iphone", "desk"]) await section(`[${view}] list`, async () => {
    const { ctx, p } = await open(b, base, view);
    await tab(p, "רשימת שולחנות");
    const vw = await p.evaluate(() => innerWidth);
    const rows = await p.evaluate((vw) => {
      const btns = [...document.querySelectorAll("button")].filter(x => ["עריכה", "מחקו"].includes(x.innerText.trim()));
      const off = btns.filter(x => { const q = x.getBoundingClientRect(); return q.left < 0 || q.right > vw; }).length;
      return { buttons: btns.length, offScreen: off };
    }, vw);
    check(`[${view}] list: every עריכה / מחקו is on screen`, rows.buttons === 60 && rows.offScreen === 0, rows);
    const e = await hitBox(p.getByRole("button", { name: "עריכה", exact: true }).nth(1));
    const d = await hitBox(p.getByRole("button", { name: "מחקו", exact: true }).nth(1));
    if (view === "iphone") check(`[${view}] list: עריכה / מחקו hit ≥44 tall`, e.h >= 44 && d.h >= 44 && e.w >= 44 && d.w >= 44, { e, d });
    check(`[${view}] list: page does not scroll sideways`, (await sideways(p)) === 0, {});
    await p.screenshot({ path: `${OUT}/list-${view}.png` });
    // Editing שולחן 2: every field and both buttons on screen.
    // The list is in number order — "רזרבה 1" is the second row — so by name.
    await p.locator("div[class*=tRowNamed]").filter({ has: p.getByText("שולחן 2", { exact: true }) })
      .getByRole("button", { name: "עריכה", exact: true }).click();
    await p.waitForTimeout(300);
    const ed = await p.evaluate((vw) => {
      const f = document.querySelector("form[aria-label^='עריכת']");
      if (!f) return null;
      return [...f.querySelectorAll("input,select,button")].map(x => { const q = x.getBoundingClientRect(); return { t: x.getAttribute("aria-label") || x.innerText.trim(), l: Math.round(q.left), r: Math.round(q.right), h: Math.round(q.height), in: q.left >= 0 && q.right <= vw }; });
    }, vw);
    check(`[${view}] list edit: every field and שמרו / ביטול on screen`, !!ed && ed.length === 6 && ed.every(x => x.in), ed);
    await p.screenshot({ path: `${OUT}/list-edit-${view}.png` });
    const save = p.getByRole("button", { name: "שמרו" });
    if (view === "iphone") { const h = await hitBox(save); check(`[${view}] list edit: שמרו hit ≥44`, h.h >= 44 && h.w >= 44, h); }
    const seats = p.locator("form[aria-label^='עריכת'] input[type=number]");
    await seats.fill("14");
    await seats.press("Enter");
    await p.waitForTimeout(900);
    const t2 = (await stored(p)).tables.find(t => t.name === "שולחן 2");
    const formsLeft = await p.locator("form[aria-label^='עריכת']").count();
    check(`[${view}] list edit: Enter in seats saves`, t2.capacity === 14 && formsLeft === 0, { capacity: t2.capacity, formsLeft });
    check(`[${view}] no page errors`, p.errs.length === 0, p.errs);
    await ctx.close();
  });
  // ── T-05 / T-04: the sketch with the venue map's own sizes; a swipe scrolls ─
  if (want("sketch")) {
    const image = await png(b);
    for (const view of ["iphone", "desk"]) await section(`[${view}] sketch`, async () => {
      const { ctx, p } = await open(b, base, view);
      await tab(p, "סקיצת אולם");
      await p.locator('input[type=file][accept="image/*"]').first().setInputFiles({ name: "hall.png", mimeType: "image/png", buffer: image });
      await p.waitForTimeout(1200);
      const geo = await p.evaluate(() => {
        const s = document.querySelector('[data-tour="tables.sketch"]');
        const chips = [...document.querySelectorAll("[data-table-chip]")].map(c => c.getBoundingClientRect());
        let overlaps = 0;
        for (let i = 0; i < chips.length; i++) for (let j = i + 1; j < chips.length; j++) {
          const a = chips[i], c = chips[j];
          if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) overlaps++;
        }
        const r = s.getBoundingClientRect();
        return { w: Math.round(r.width), chips: chips.length, chipW: Math.round(chips[0]?.width), chipH: Math.round(chips[0]?.height), overlaps };
      });
      check(`[${view}] sketch: 30 tables at the map's sizes, none overlapping`, geo.chips === 30 && geo.overlaps === 0, geo);
      check(`[${view}] sketch: page does not scroll sideways`, (await sideways(p)) === 0, {});
      await p.screenshot({ path: `${OUT}/sketch-${view}.png`, fullPage: false });
      if (view === "iphone") {
        // A quick swipe up that starts on a table scrolls the page and moves
        // nothing; a held finger moves the table.
        const cdp = await ctx.newCDPSession(p);
        await p.evaluate(() => document.querySelector('[data-tour="tables.sketch"]').scrollIntoView({ block: "center", behavior: "instant" }));
        await p.waitForTimeout(300);
        const pt = await p.evaluate(() => {
          const s = document.querySelector('[data-tour="tables.sketch"]').getBoundingClientRect();
          for (const c of document.querySelectorAll("[data-table-chip]")) {
            const r = c.querySelector("svg").getBoundingClientRect();
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            if (x > 0 && x < innerWidth && y > s.top + s.height * 0.4 && y < s.top + s.height * 0.8) {
              const h = document.elementFromPoint(x, y);
              if (h && c.contains(h)) return { x, y, name: c.querySelector("[aria-label]").getAttribute("aria-label") };
            }
          }
          return null;
        });
        const before = JSON.stringify((await stored(p)).floorPlan.tablePositions);
        const y0 = await p.evaluate(() => scrollY);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pt.x, y: pt.y }] });
        for (let i = 1; i <= 8; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: pt.x, y: pt.y - i * 15 }] }); await p.waitForTimeout(12); }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await p.waitForTimeout(900);
        const after = JSON.stringify((await stored(p)).floorPlan.tablePositions);
        const y1 = await p.evaluate(() => scrollY);
        check(`[iphone] sketch: a quick swipe on a table scrolls the page and moves no table`, before === after && y1 !== y0, { table: pt?.name, scrollY: [y0, y1], moved: before !== after });
        // Held, then moved: the table moves, the page stays.
        await p.evaluate(() => document.querySelector('[data-tour="tables.sketch"]').scrollIntoView({ block: "center", behavior: "instant" }));
        await p.waitForTimeout(300);
        const pt2 = await p.evaluate((name) => {
          const c = [...document.querySelectorAll("[data-table-chip]")].find(c => c.querySelector("[aria-label]").getAttribute("aria-label") === name);
          const r = c.querySelector("svg").getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, pt.name);
        const y2 = await p.evaluate(() => scrollY);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pt2.x, y: pt2.y }] });
        await p.waitForTimeout(400);
        for (let i = 1; i <= 8; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: pt2.x, y: pt2.y - i * 6 }] }); await p.waitForTimeout(20); }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await p.waitForTimeout(900);
        const moved = JSON.stringify((await stored(p)).floorPlan.tablePositions) !== after;
        const y3 = await p.evaluate(() => scrollY);
        check(`[iphone] sketch: a held finger moves the table and not the page`, moved && Math.abs(y3 - y2) < 2, { moved, scrollY: [y2, y3] });
      }
      check(`[${view}] sketch: no page errors`, p.errs.length === 0, p.errs);
      await ctx.close();
    });
  }
  // ── T-06: no photo on this device — the sketch tab shows the saved hall;
  //    a table added later is placed from the hall tab ──────────────────────
  if (want("place")) for (const view of ["iphone", "desk"]) await section(`[${view}] place`, async () => {
    const { ctx, p } = await open(b, base, view, { mutate: (s) => {
      s.events[0].tables.push({ id: "e1-new", name: "שולחן 31", capacity: 10, shape: "round", type: "regular" });
    } });
    const placeBtn = p.getByRole("button", { name: "מקמו את שולחן 31 במפה" });
    const hb = await hitBox(placeBtn);
    check(`[${view}] place: 'מקמו' is a ≥44 target`, hb.h >= 44 && hb.w >= 44, hb);
    // 192 r3: the marker took focus under the iPhone's sticky top bar (its
    // centre was the breadcrumb) and the hint was off the screen; "ביטול"
    // dropped focus to <body>.
    const pb = await placeBtn.boundingBox();
    if (view === "desk") await p.mouse.click(pb.x + pb.width / 2, pb.y + pb.height / 2); else await p.touchscreen.tap(pb.x + pb.width / 2, pb.y + pb.height / 2);
    await p.waitForTimeout(900);
    const seen = await p.evaluate(() => {
      const c = document.querySelector("[data-place-cursor]"), r = c.getBoundingClientRect();
      const hint = document.querySelector("p[role=status][class*=placeHint]"), hr = hint.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const hat = document.elementFromPoint(hr.left + 12, hr.top + hr.height / 2);
      return { focused: document.activeElement === c, cursorOwn: !!at && (at === c || c.contains(at)), hintOwn: !!hat && hint.contains(hat),
        cursor: Math.round(r.top), hint: Math.round(hr.top), onScreen: r.bottom <= innerHeight && hr.top >= 0 };
    });
    check(`[${view}] place: the focused marker and the hint are on screen, each its own (not under the top bar)`, seen.focused && seen.cursorOwn && seen.hintOwn && seen.onScreen, seen);
    await p.getByRole("button", { name: "ביטול", exact: true }).focus();
    await p.keyboard.press("Enter");
    await p.waitForTimeout(300);
    const back = await p.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.tagName);
    check(`[${view}] place: 'ביטול' hands focus back to 'מקמו'`, back === "מקמו את שולחן 31 במפה", { focus: back });
    await placeBtn.click();
    const room = p.getByRole("group", { name: "מפת האולם" }).first();
    await room.scrollIntoViewIfNeeded();
    // A free spot on the floor, a little left of the middle of the third row.
    const spot = await room.evaluate((r) => {
      const q = r.getBoundingClientRect();
      for (let fy = 0.62; fy < 0.8; fy += 0.02) for (let fx = 0.3; fx < 0.7; fx += 0.02) {
        const x = q.left + q.width * fx, y = q.top + q.height * fy;
        if (x > 0 && x < innerWidth && document.elementFromPoint(x, y) === r) return { x, y, fx, fy };
      }
      return null;
    });
    await p.mouse.click(spot.x, spot.y);
    await p.waitForTimeout(700);
    const pos = (await stored(p)).floorPlan.tablePositions["e1-new"];
    check(`[${view}] place: the table is written where the room was tapped`, !!pos && Math.abs(pos.x - spot.fx) < 0.02 && Math.abs(pos.y - spot.fy) < 0.02, { pos, spot });
    const drawn = await p.getByRole("button", { name: /^שולחן 31, / }).count();
    check(`[${view}] place: it is drawn on the map, not under it`, drawn === 1 && (await p.getByText("עוד לא על המפה").count()) === 0, { drawn });
    if (view === "desk") {
      // The keyboard's way (verifier): a second waiting table, placed with
      // the arrows and Enter, lands on the map and takes focus.
      await p.evaluate(() => {
        const s = JSON.parse(localStorage.getItem("kochav_hashulchan_v1"));
        s.events[0].tables.push({ id: "e1-new2", name: "שולחן 32", capacity: 10, shape: "round", type: "regular" });
        localStorage.setItem("kochav_hashulchan_v1", JSON.stringify(s));
      });
      await p.reload({ waitUntil: "domcontentloaded" });
      await p.waitForTimeout(1000);
      await p.getByRole("button", { name: "מקמו את שולחן 32 במפה" }).focus();
      await p.keyboard.press("Enter");
      await p.waitForTimeout(200);
      const m0 = await p.evaluate(() => ({ label: document.activeElement?.getAttribute("aria-label"), left: document.activeElement?.style.left }));
      await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowLeft");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(600);
      const pos2 = (await stored(p)).floorPlan.tablePositions["e1-new2"];
      const focused = await p.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.tagName);
      check(`[desk] place: the keyboard places a table — arrows, then Enter`, (m0.label || "").startsWith("המקום של שולחן 32") && !!pos2
        && Math.abs(pos2.x - (parseFloat(m0.left) / 100 - 0.04)) < 0.002 && /^שולחן 32, /.test(focused || ""), { m0, pos2, focused });
    }
    await tab(p, "סקיצת אולם");
    const sk = await p.evaluate(() => ({ invented: document.body.innerText.includes("פריסה משוערת"),
      room: !!document.querySelector('[role=group][aria-label="מפת האולם"]'),
      note: document.body.innerText.includes("שמורה רק במכשיר שבו הועלתה") }));
    check(`[${view}] place: the sketch tab draws the saved hall, with where its photo is`, !sk.invented && sk.room && sk.note, sk);
    check(`[${view}] place: page does not scroll sideways`, (await sideways(p)) === 0, {});
    await p.screenshot({ path: `${OUT}/saved-hall-${view}.png` });
    check(`[${view}] place: no page errors`, p.errs.length === 0, p.errs);
    await ctx.close();
  });
  // ── T-13 / M-16 / AV-22: a fixture beside a table opens, not the table ──
  if (want("fixture")) for (const view of ["iphone", "desk"]) await section(`[${view}] fixture`, async () => {
    const { ctx, p } = await open(b, base, view);
    const bar = p.getByRole("button", { name: "בר — לחצו לעריכה" });
    const hb = await hitBox(bar);
    const sample = await bar.evaluate((el) => {
      const r = el.getBoundingClientRect(); let hit = 0, tot = 0;
      for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
        tot++; const h = document.elementFromPoint(r.left + 0.5 + (r.width - 1) * i / 10, r.top + 0.5 + (r.height - 1) * j / 10);
        if (h && (h === el || el.contains(h))) hit++;
      }
      return { hit, tot };
    });
    check(`[${view}] fixture: 'בר' is its own at its centre and over its whole mark`, hb.centre && sample.hit === sample.tot, { hb, sample });
    if (view === "iphone") check(`[${view}] fixture: 'בר' hit ≥44`, hb.w >= 44 && hb.h >= 44, hb);
    // Its name is drawn, not only an icon with a tooltip a finger never sees
    // (192 AV-22, verifier).
    const named = await bar.evaluate((el) => ({ text: el.innerText.trim(), visible: el.getBoundingClientRect().width >= 30 }));
    check(`[${view}] fixture: 'בר' shows its name`, named.text === "בר" && named.visible, named);
    await bar.screenshot({ path: `${OUT}/fixture-bar-${view}.png` }).catch(() => {});
    await bar.click();
    await p.waitForTimeout(300);
    const dlg = await p.evaluate(() => document.querySelector("dialog[open]")?.getAttribute("aria-label"));
    check(`[${view}] fixture: a tap on 'בר' opens the bar, not a table`, dlg === "בר", { dialog: dlg });
    await ctx.close();
  });
  // ── 192 r3: a dense hall (150 tables) — the bar finds no free spot and
  //    stays a small mark beside table 64. Its finger reach took 36 of 121
  //    points of table 64's drawing on a phone; a tap there opened "בר". ────
  if (want("dense")) for (const view of ["iphone", "desk"]) await section(`[${view}] dense`, async () => {
    const { ctx, p } = await open(b, base, view, { mutate: (s) => {
      const e = s.events[0], n = 150, cols = Math.ceil(Math.sqrt(n * 1.6));
      e.tables = Array.from({ length: n }, (_, i) => ({ id: `e1-t${i}`, name: i === n - 1 ? "רזרבה 1" : `שולחן ${i + 1}`,
        capacity: i % 7 === 0 ? 12 : 10, shape: i % 7 === 0 ? "rect" : "round", reserve: i === n - 1, type: i === 0 ? "knight" : "regular" }));
      e.floorPlan.tablePositions = Object.fromEntries(e.tables.map((t, i) => [t.id, { x: 0.06 + (i % cols) * (0.88 / (cols - 1)), y: 0.1 + Math.floor(i / cols) * 0.12, len: 0.05 }]));
      e.seating = {};
    } });
    const r = await p.evaluate(() => {
      const t = document.querySelector('button[aria-label^="שולחן 64,"]');
      t.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const svg = t.querySelector("svg").getBoundingClientRect();
      const f = document.querySelector('[aria-label="בר — לחצו לעריכה"]'); const fq = f.getBoundingClientRect();
      let onBar = 0;
      for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) { const h = document.elementFromPoint(svg.left + svg.width * i / 10, svg.top + svg.height * j / 10); if (h && f.contains(h)) onBar++; }
      const c = document.elementFromPoint(fq.left + fq.width / 2, fq.top + fq.height / 2);
      return { onBar, compact: fq.width < 30, barOwnCentre: !!c && f.contains(c), cx: fq.left + fq.width / 2, cy: fq.top + fq.height / 2 };
    });
    check(`[${view}] dense: no point of table 64's drawing lands on the bar`, r.onBar === 0, { onBar: r.onBar, of: 121, compact: r.compact });
    check(`[${view}] dense: the bar's mark is its own at its centre`, r.barOwnCentre, {});
    if (view === "desk") await p.mouse.click(r.cx, r.cy); else await p.touchscreen.tap(r.cx, r.cy);
    await p.waitForTimeout(400);
    const dlg = await p.evaluate(() => document.querySelector("dialog[open]")?.getAttribute("aria-label"));
    check(`[${view}] dense: a tap on the mark opens the bar`, dlg === "בר", { dialog: dlg });
    await ctx.close();
  });
  // ── T-13 / M-17 / 192 r3: a landmark's ✕ on the sketch ──────────────────
  //    r3: the ✕ was always there on a touch screen with a finger's reach over
  //    table 28 — 42 of 121 of the table's points removed the bar, silently.
  //    Now: picked first (tap / click / focus), drawn beside the landmark,
  //    and a removal offers "החזירו" (r3 verifier: in the corner on a
  //    desktop, only its button takes a tap, reachable by the keyboard).
  if (want("marker")) {
    const image = await png(b);
    const tap = (p, view, x, y) => view === "desk" ? p.mouse.click(x, y) : p.touchscreen.tap(x, y);
    for (const view of ["iphone", "iphone-landscape", "desk"]) await section(`[${view}] marker`, async () => {
      const { ctx, p } = await open(b, base, view);
      await tab(p, "סקיצת אולם");
      await p.locator('input[type=file][accept="image/*"]').first().setInputFiles({ name: "hall.png", mimeType: "image/png", buffer: image });
      await p.waitForTimeout(1200);
      const marker = p.getByRole("group", { name: "בר — הזיזו עם החצים" });
      await marker.scrollIntoViewIfNeeded();
      check(`[${view}] marker: no landmark shows a ✕ before it is picked`, (await p.getByRole("button", { name: /^הסירו (בר|רחבת ריקודים)$/ }).count()) === 0, {});
      // Table 28, beside the bar: none of its points is a ✕, and taps on it
      // (one, then a second at the same point) remove nothing.
      const t28 = await p.evaluate(() => {
        const c = [...document.querySelectorAll("[data-table-chip]")].find(c => c.querySelector("[aria-label]").getAttribute("aria-label").startsWith("שולחן 28,"));
        c.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const q = c.getBoundingClientRect(); let onX = 0;
        for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
          const h = document.elementFromPoint(q.left + q.width * i / 10, q.top + q.height * j / 10);
          if (/^הסירו/.test(h?.closest("button")?.getAttribute("aria-label") || "")) onX++;
        }
        return { onX, pts: [[0.5, 0.9], [0.8, 0.8], [0.5, 0.5]].map(([a, c2]) => ({ x: q.left + q.width * a, y: q.top + q.height * c2 })) };
      });
      check(`[${view}] marker: no point of table 28 lands on a ✕`, t28.onX === 0, { onX: t28.onX, of: 121 });
      for (const pt of t28.pts) { await tap(p, view, pt.x, pt.y); await p.waitForTimeout(250); await tap(p, view, pt.x, pt.y); await p.waitForTimeout(250); }
      const kept = (await stored(p)).floorPlan.elements.map(e => e.label);
      check(`[${view}] marker: single and double taps on table 28 keep every landmark`, kept.includes("בר") && kept.includes("רחבת ריקודים"), kept);
      // Those taps picked table 28, which then comes over the bar: a tap on
      // the bare sketch puts it down again.
      const bare = await p.evaluate(() => {
        const img = document.querySelector('img[alt="מפת אולם"]'), r = img.getBoundingClientRect();
        for (let y = Math.max(r.top, 90) + 4; y < Math.min(r.bottom, innerHeight) - 4; y += 8)
          for (let x = Math.max(r.left, 0) + 4; x < Math.min(r.right, innerWidth) - 4; x += 8) {
            const h = document.elementFromPoint(x, y);
            if (h === img || h === img.parentElement) return { x, y };
          }
        return null;
      });
      await tap(p, view, bare.x, bare.y);
      await p.waitForTimeout(250);
      await marker.scrollIntoViewIfNeeded();
      const onName = await marker.evaluate((el) => { const r = el.querySelector("[class*=venueLabel]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      if (view !== "desk") {
        // A finger held on the name drags the bar (192 M-17).
        const x0 = (await stored(p)).floorPlan.elements.find(e => e.label === "בר").x;
        const cdp = await ctx.newCDPSession(p);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: onName.x, y: onName.y }] });
        await p.waitForTimeout(400);
        for (let i = 1; i <= 8; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: onName.x - i * 6, y: onName.y }] }); await p.waitForTimeout(20); }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await p.waitForTimeout(700);
        const barNow = (await stored(p)).floorPlan.elements.find(e => e.label === "בר");
        check(`[${view}] marker: a finger held on the name drags the bar`, !!barNow && x0 - barNow.x > 0.03, { x: [x0, barNow?.x] });
      } else {
        // Delete on a focused landmark hands focus on (192 AV-17) — since r3
        // to "החזירו", which stands just before the sketch in the page. r3
        // verifier: it was last in the page, dozens of Tabs away; it said
        // "הוסר" of "רחבת ריקודים"; its 8 s ran out under focus.
        await p.getByRole("group", { name: "רחבת ריקודים — הזיזו עם החצים" }).focus();
        await p.keyboard.press("Delete");
        await p.waitForTimeout(400);
        const f = await p.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.tagName);
        const left0 = (await stored(p)).floorPlan.elements.map(e => e.label);
        check(`[desk] marker: Delete removes the landmark and focus moves to "החזירו"`, !left0.includes("רחבת ריקודים") && f === "החזירו את \u201cרחבת ריקודים\u201d לסקיצה", { focus: f, left: left0 });
        const said = await p.evaluate(() => [...document.querySelectorAll("[role=status]")].map(e => e.textContent).find(t => /^הסרתם/.test(t)) || null);
        check(`[desk] marker: the removal is said "הסרתם את “רחבת ריקודים” מהסקיצה…", never "הוסר"`, /^הסרתם את \u201cרחבת ריקודים\u201d מהסקיצה/.test(said || "") && !/הוסר/.test(await p.evaluate(() => document.body.innerText)), { said });
        await p.keyboard.press("Tab");
        const f1 = await p.evaluate(() => document.activeElement?.getAttribute("aria-label"));
        await p.keyboard.press("Shift+Tab");
        const f2 = await p.evaluate(() => document.activeElement?.getAttribute("aria-label"));
        check(`[desk] marker: from "החזירו" one Tab reaches the sketch's landmark, one Shift+Tab comes back`, f1 === "בר — הזיזו עם החצים" && f2 === "החזירו את \u201cרחבת ריקודים\u201d לסקיצה", { f1, f2 });
        await p.waitForTimeout(10000);
        check(`[desk] marker: focused, "החזירו" outlasts its 8 s`, (await p.getByRole("button", { name: /^החזירו/ }).count()) === 1, {});
        await p.keyboard.press("Enter");
        await p.waitForTimeout(400);
        const f3 = await p.evaluate(() => document.activeElement?.getAttribute("aria-label"));
        check(`[desk] marker: Enter on "החזירו" brings it back, focus on it`, (await stored(p)).floorPlan.elements.map(e => e.label).includes("רחבת ריקודים") && f3 === "רחבת ריקודים — הזיזו עם החצים", { focus: f3 });
      }
      // Picked by a tap on its name: the ✕ appears, its own at its centre, ≥44 on touch.
      await marker.scrollIntoViewIfNeeded();
      const nm = await marker.evaluate((el) => { const r = el.querySelector("[class*=venueLabel]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await tap(p, view, nm.x, nm.y);
      await p.waitForTimeout(400);
      const x = p.getByRole("button", { name: "הסירו בר" });
      const hb = await hitBox(x);
      check(`[${view}] marker: a tap on the bar shows its ✕, its own at its centre`, hb.centre, hb);
      if (view !== "desk") check(`[${view}] marker: 'הסירו בר' hit ≥44`, hb.w >= 44 && hb.h >= 44, hb);
      check(`[${view}] marker: the tap that picked it kept it`, (await stored(p)).floorPlan.elements.map(e => e.label).includes("בר"), {});
      const xc = await x.evaluate(el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await tap(p, view, xc.x, xc.y);
      await p.waitForTimeout(500);
      const left = (await stored(p)).floorPlan.elements.map(e => e.label);
      check(`[${view}] marker: the ✕ removes the bar`, !left.includes("בר"), left);
      const UNDO = p.getByRole("button", { name: /^החזירו/ });
      const undo = await hitBox(UNDO);
      check(`[${view}] marker: "החזירו" is offered, its own at its centre${view !== "desk" ? ", ≥44 tall" : ""}`, undo.centre && (view === "desk" || undo.h >= 44), undo);
      // r3 verifier: at 1440 the strip sat over the landmark palette. Only its
      // button takes a tap now — its words let a tap through — and on a
      // desktop it sits in the corner; whatever is under the button is
      // counted, and on a desktop must be nothing of the editor's.
      const geo = await UNDO.evaluate((btn) => {
        const bar = btn.parentElement, r = btn.getBoundingClientRect(), w = bar.querySelector("span").getBoundingClientRect();
        bar.style.visibility = "hidden";
        const under = document.elementFromPoint(w.left + w.width / 2, w.top + w.height / 2);
        bar.style.visibility = "";
        const through = document.elementFromPoint(w.left + w.width / 2, w.top + w.height / 2);
        const ed = document.querySelector('[data-tour="tables.sketch"]').closest("main")?.querySelectorAll('[data-tour^="tables."] button, [data-tour^="tables."] [tabindex="0"]') ?? [];
        const hits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        return { through: through === under, coveredControls: [...ed].filter(e => hits(e.getBoundingClientRect(), r)).map(e => e.getAttribute("aria-label") || e.textContent.trim()).slice(0, 5),
          box: [r.left, r.top, r.width, r.height].map(Math.round), vw: innerWidth };
      });
      check(`[${view}] marker: a tap on the strip's words goes through to what they cover`, geo.through, geo);
      if (view === "desk") check(`[desk] marker: "החזירו" sits in the corner, over none of the editor's controls`, geo.coveredControls.length === 0 && geo.box[0] + geo.box[2] > geo.vw * 0.75, geo);
      else console.log(`      [${view}] controls under "החזירו" at this scroll:`, JSON.stringify(geo.coveredControls));
      if (view === "desk") {
        await p.mouse.move(geo.box[0] + geo.box[2] / 2, geo.box[1] + geo.box[3] / 2);
        await p.waitForTimeout(10000);
        check(`[desk] marker: under the mouse, "החזירו" outlasts its 8 s`, (await UNDO.count()) === 1, {});
      }
      const uc = await UNDO.evaluate(el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await tap(p, view, uc.x, uc.y);
      await p.waitForTimeout(500);
      check(`[${view}] marker: "החזירו" puts the bar back`, (await stored(p)).floorPlan.elements.map(e => e.label).includes("בר"), {});
      check(`[${view}] marker: page does not scroll sideways`, (await sideways(p)) === 0, {});
      check(`[${view}] marker: no page errors`, p.errs.length === 0, p.errs);
      await ctx.close();
    });
  }
  // ── T-12: what a finger has to hit, on an iPhone ─────────────────────────
  if (want("taps")) await section("[iphone] taps", async () => {
    const image = await png(b);
    const { ctx, p } = await open(b, base, "iphone");
    const at = async (label, loc) => { const h = await hitBox(loc); check(`[iphone] taps: ${label} ≥44×44`, h.centre && h.w >= 44 && h.h >= 44, h); };
    await at("hall table 'שולחן 1' (long)", p.getByRole("button", { name: /^שולחן 1, / }));
    await at("hall table 'שולחן 2' (round)", p.getByRole("button", { name: /^שולחן 2, / }));
    await at("'לראות את כל האולם'", p.getByRole("button", { name: "לראות את כל האולם" }));
    await p.getByRole("button", { name: "לראות את כל האולם" }).click();
    await p.waitForTimeout(500);
    // The whole hall fitted into one window: a table cannot have more than the
    // room between it and the next row without taking that row's taps. It has
    // to get all of it, up to 44.
    const dlg = p.locator("dialog[open]");
    const pitch = await dlg.evaluate((d) => {
      const c = (n) => { const r = [...d.querySelectorAll("button")].find(x => (x.getAttribute("aria-label") || "").startsWith(n + ","))?.getBoundingClientRect(); return r ? r.top + r.height / 2 : null; };
      return Math.round(c("שולחן 9") - c("שולחן 2"));
    });
    const wh = await hitBox(dlg.getByRole("button", { name: /^שולחן 9, / }));
    check(`[iphone] taps: a table in the whole-hall window gets ≥44 or its whole row pitch`, wh.centre && wh.w >= 44 && wh.h >= Math.min(44, pitch - 1), { ...wh, pitch });
    await p.keyboard.press("Escape");
    await p.waitForTimeout(300);
    await tab(p, "סקיצת אולם");
    await p.locator('input[type=file][accept="image/*"]').first().setInputFiles({ name: "hall.png", mimeType: "image/png", buffer: image });
    await p.waitForTimeout(1200);
    await at("'סדרו את השולחנות על הסקיצה'", p.getByRole("button", { name: /סדרו את השולחנות/ }));
    await at("'החליפו תמונה'", p.getByRole("button", { name: "החליפו תמונה" }));
    await at("size −", p.getByRole("button", { name: "הקטינו את כל השולחנות" }));
    await at("size +", p.getByRole("button", { name: "הגדילו את כל השולחנות" }));
    await at("'סיור'", p.getByRole("button", { name: "סיור בעורך הסקיצה" }));
    await at("landmark palette 'חופה'", p.getByRole("button", { name: "חופה", exact: true }));
    await ctx.close();
  });
  // ── T-12 (verifier): the tray's 'שולחן אחר' form on a phone ─────────────
  //    It spanned two columns: on a phone it took a row of its own and left a
  //    hole beside the last kind, and its 'הוסיפו' was 34px tall.
  //    r3: at 320 the one-cell form's − and + were drawn past the cell and
  //    its number field (36px) clipped "100".
  if (want("tray")) for (const [view, w] of [["iphone", null], ["iphone", 360], ["iphone", 320], ["desk", null]]) await section(`[${view}${w ? " " + w : ""}] tray`, async () => {
    const { ctx, p } = await open(b, base, view);
    if (w) await p.setViewportSize({ width: w, height: 780 });
    await p.getByRole("button", { name: /שולחן אחר/ }).click();
    await p.waitForTimeout(300);
    const g = await p.evaluate(() => {
      const form = document.querySelector("select[aria-label='צורה']").parentElement;
      const grid = form.parentElement;
      const cells = [...grid.children].map(c => c.getBoundingClientRect());
      const cols = new Set(cells.map(r => Math.round(r.left))).size;
      const rows = new Set(cells.map(r => Math.round(r.top))).size;
      const fr = form.getBoundingClientRect();
      const inside = [...form.querySelectorAll("button, input, select")].every(el => {
        const r = el.getBoundingClientRect(); return r.left >= fr.left - 0.5 && r.right <= fr.right + 0.5; });
      return { cells: cells.length, cols, rows, holes: cols * rows - cells.length, inside };
    });
    check(`[${view}${w ? " " + w : ""}] tray: the 'שולחן אחר' form takes its own cell — no hole, nothing sticks out`, g.holes === 0 && g.inside, g);
    const num = p.locator("input[aria-label='מקומות בשולחן החדש']");
    await num.fill("100");
    const fit = await num.evaluate(e => ({ sw: e.scrollWidth, cw: e.clientWidth, w: Math.round(e.getBoundingClientRect().width) }));
    check(`[${view}${w ? " " + w : ""}] tray: "100" fits its seats field`, fit.sw <= fit.cw, fit);
    for (const name of ["פחות מקומות", "יותר מקומות"]) {
      const h = await hitBox(p.getByRole("button", { name }).last());
      check(`[${view}${w ? " " + w : ""}] tray: '${name}' is its own at its centre${view === "iphone" ? ", ≥44" : ""}`, h.centre && (view !== "iphone" || (h.w >= 44 && h.h >= 44)), h);
    }
    if (view === "iphone") {
      const add = await hitBox(p.getByRole("button", { name: "הוסיפו", exact: true }));
      check(`[${view}${w ? " " + w : ""}] tray: its 'הוסיפו' is drawn ≥44 tall`, add.centre && add.h >= 44 && add.box[1] >= 44, add);
    }
    check(`[${view}${w ? " " + w : ""}] tray: page does not scroll sideways`, (await sideways(p)) === 0, {});
    await p.screenshot({ path: `${OUT}/tray-other-${view}${w || ""}.png` });
    await ctx.close();
  });
  // ── T-09 / T-15 / AV-05 / T-02 in a real browser ─────────────────────────
  if (want("sheet")) for (const view of ["iphone", "desk"]) await section(`[${view}] sheet`, async () => {
    const { ctx, p } = await open(b, base, view);
    const t5 = p.getByRole("button", { name: /^שולחן 5, / });
    if (view === "desk") { await t5.focus(); await p.keyboard.press("Enter"); } else await t5.tap();
    await p.waitForTimeout(300);
    const sheet = p.locator("dialog[open]");
    // T-15: the seats are a numeric field a phone does not zoom into.
    const seats = sheet.getByRole("spinbutton", { name: "מקומות לשולחן" });
    const sf = await seats.evaluate(el => ({ mode: el.inputMode, font: parseFloat(getComputedStyle(el).fontSize) }));
    check(`[${view}] sheet: seats are a numeric field (≥16px on touch)`, sf.mode === "numeric" && (view === "desk" || sf.font >= 16), sf);
    await seats.fill("24"); await seats.press("Enter"); await p.waitForTimeout(500);
    check(`[${view}] sheet: typed seats are saved`, (await stored(p)).tables.find(t => t.name === "שולחן 5").capacity === 24, {});
    // T-09: a taken name — the first tap on "סיימתי" lands, the sheet stays
    // with the reason, nothing is thrown away.
    const name = sheet.getByLabel("שם השולחן");
    await name.fill("שולחן 6");
    const done = sheet.getByRole("button", { name: "סיימתי" });
    await done.scrollIntoViewIfNeeded();
    const y0 = (await done.boundingBox()).y;
    if (view === "desk") await done.click(); else await done.tap();
    await p.waitForTimeout(300);
    const y1 = await done.evaluate(el => el.getBoundingClientRect().y).catch(() => null);
    const alert = await sheet.getByRole("alert").textContent().catch(() => null);
    check(`[${view}] sheet: a taken name keeps the sheet open with the reason, and 'סיימתי' did not move`,
      (await p.locator("dialog[open]").count()) === 1 && /כבר יש שולחן/.test(alert || "") && y1 !== null && Math.abs(y1 - y0) < 1, { y: [y0, y1], alert });
    await name.fill("הורי החתן");
    if (view === "desk") await done.click(); else await done.tap();
    await p.waitForTimeout(500);
    check(`[${view}] sheet: fixed, it closes and saves`, (await p.locator("dialog[open]").count()) === 0
      && (await stored(p)).tables.some(t => t.name === "הורי החתן"), {});
    if (view === "desk") {
      const f = await p.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.tagName);
      check(`[desk] sheet: focus returns to the table that opened it`, /^הורי החתן, /.test(f || ""), { focus: f });
    }
    await ctx.close();
    // T-02: 99999 guests is refused.
    const e2 = await open(b, base, view, { path: "/events/e2/tables" });
    await e2.p.getByLabel(/כמה אורחים בערך/).fill("99999");
    const dis = await e2.p.getByRole("button", { name: /בנו לי את האולם/ }).isDisabled();
    const err = await e2.p.getByRole("alert").textContent().catch(() => null);
    check(`[${view}] quick build: 99999 is refused with a reason`, dis && err === "מספר שלם בין 1 ל-2000", { dis, err });
    await e2.ctx.close();
  });
} finally {
  await b.close();
  await stop();
}
console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails);
