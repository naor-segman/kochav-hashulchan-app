// 160 — group preferences end to end, on an iPhone 13 and at 1440×900.
// The host opens the groups — "העדפות" on "אילוצים והעדפות" since 195.4
// (they were "הקבוצות שלכם" under the hall) — marks a pair and two
// near/far wishes by tapping chips, runs auto-seating, and the result is read
// back out of localStorage — then checked: capacity, "apart", "together", the
// pair used, the wishes moving the groups the right way, and the seating
// equal to the engine's own answer for the same event (so the screen really
// passed the preferences).
//
//   npx vite build --outDir <dist> && node qa/groupPrefsUi.mjs <seed.json> <dist> [port]
import { createRequire } from "module";
import { readFileSync } from "fs";
import { startPreview } from "./lib/preview.mjs";
import { autoAssign, planWithoutGroups, computeViolations, unitOf } from "../src/logic/seating.js";
import { seatingPrefsOf } from "../src/utils/groupPrefs.js";
import { isReserve } from "../src/utils/tableOrder.js";
import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const { chromium, devices } = createRequire("/home/user/kochav-hashulchan-app/")("playwright");

const [seedPath, dist, port = "5740"] = process.argv.slice(2);
if (!seedPath || !dist) { console.error("usage: node qa/groupPrefsUi.mjs <seed.json> <dist> [port]"); process.exit(2); }
const seed = JSON.parse(readFileSync(seedPath, "utf8"));
const EV_ID = seed.activeEventId;
const SHOTS = process.env.SHOTS || null;

let fails = 0;
const ok = (c, what, detail = "") => { if (!c) fails++; console.log(`  ${c ? "ok  " : "FAIL"} ${what}${detail ? "  — " + detail : ""}`); };

const { base, stop } = await startPreview(Number(port), process.cwd(), ["--outDir", dist]);
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });

// Is what the finger lands on the control itself (or inside it)?
async function tapTarget(page, loc, phone) {
  const r = await loc.evaluate(el => {
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return { w: b.width, h: b.height, hits: !!hit && (hit === el || el.contains(hit)) };
  });
  return { ...r, big: !phone || (r.w >= 44 && r.h >= 44) };
}
const sideways = (page) => page.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: "instant" }); return x !== 0; });

try {
  for (const [label, ctxOpts, phone] of [["iPhone 13", { ...devices["iPhone 13"] }, true], ["1440×900", { viewport: { width: 1440, height: 900 } }, false]]) {
    console.log(`\n${label}`);
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", e => errs.push(e.message.slice(0, 200)));
    await page.goto(base + "/app");
    // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
    await waitForMount(page);
    await page.evaluate((s) => {
      localStorage.setItem("kochav_hashulchan_v1", JSON.stringify(s));
      // The guided tour opens itself on a first visit; it is not what is tested here.
      localStorage.setItem("kochav_tour_v1", JSON.stringify({ tables: 1, seating: 1, floorplan: 1, hub: 1 }));
    }, seed);
    await assertSeedHeld(page);
    await page.goto(base + `/events/${EV_ID}/constraints`, { waitUntil: "domcontentloaded" });
    const strip = page.getByRole("region", { name: /^העדפות — איפה כל קבוצה יושבת/ });
    await strip.waitFor({ timeout: 30000 });
    // A tour card, if one still opened, is closed with Escape.
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300);

    const chips = strip.getByRole("list").getByRole("button");
    const names = await chips.evaluateAll(bs => bs.map(b => b.textContent));
    ok(names.length >= 2, "the strip lists the groups", names.join(" | "));
    ok(!(await sideways(page)), "no sideways scroll on the constraints and preferences screen");
    const t0 = await tapTarget(page, chips.first(), phone);
    ok(t0.hits && t0.big, "a group chip is a real tap target", JSON.stringify(t0));
    if (SHOTS) await strip.screenshot({ path: `${SHOTS}/groups-strip-${phone ? "phone" : "desk"}.png` });

    // צבא: may be completed by חברים; far from the bar.
    await strip.getByRole("button", { name: /^צבא/ }).click();
    const sheet = page.getByRole("dialog", { name: "צבא" });
    await sheet.waitFor();
    const friends = sheet.getByRole("button", { name: /^חברים/ });
    const t1 = await tapTarget(page, friends, phone);
    ok(t1.hits && t1.big, "a pair chip in the sheet is a real tap target", JSON.stringify(t1));
    await friends.click();
    ok(await friends.getAttribute("aria-pressed") === "true", "חברים marked for צבא");
    const farBar = sheet.getByRole("button", { name: "רחוק מהבר" });
    const t2 = await tapTarget(page, farBar, phone);
    ok(t2.hits && t2.big, "a near/far chip is a real tap target", JSON.stringify(t2));
    await farBar.click();
    ok(await farBar.getAttribute("aria-pressed") === "true", "רחוק מהבר marked");
    ok(!(await sideways(page)), "no sideways scroll with the sheet open");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/groups-sheet-${phone ? "phone" : "desk"}.png` });
    await sheet.getByRole("button", { name: "סיימתי" }).click();
    await sheet.waitFor({ state: "detached" });
    ok(/משלימים עם חברים/.test(await strip.getByRole("button", { name: /^צבא/ }).textContent()), "the צבא chip says it now");

    // משפחה קרובה: near the dance floor.
    await strip.getByRole("button", { name: /^משפחה קרובה/ }).click();
    const sheet2 = page.getByRole("dialog", { name: "משפחה קרובה" });
    await sheet2.getByRole("button", { name: "קרוב לרחבת הריקודים" }).click();
    await sheet2.getByRole("button", { name: "סיימתי" }).click();

    const prefs = await page.evaluate((id) => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === id).groupPrefs, EV_ID);
    ok(JSON.stringify(prefs.fill) === JSON.stringify([["חברים", "צבא"]])
      && JSON.stringify(prefs.place["צבא"]) === JSON.stringify({ want: "far", kind: "bar" })
      && JSON.stringify(prefs.place["משפחה קרובה"]) === JSON.stringify({ want: "near", kind: "dancefloor" })
      && Object.keys(prefs.place).length === 2,
      "localStorage holds the pair and the two wishes", JSON.stringify(prefs));

    // Run auto-seating.
    await page.goto(base + `/events/${EV_ID}/seating`, { waitUntil: "domcontentloaded" });
    const run = page.getByRole("button", { name: /לחצו להושבה אוטומטית|חשבו מחדש/ }).first();
    await run.waitFor({ timeout: 30000 });
    await page.keyboard.press("Escape").catch(() => {});
    const seatingNow = () => page.evaluate((id) => JSON.stringify(JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === id).seating), EV_ID);
    const before0 = await seatingNow();
    await run.click();
    // "חשבו מחדש" over an existing seating asks first.
    const again = page.getByRole("alertdialog").getByRole("button", { name: "חשבו מחדש" });
    await again.waitFor({ timeout: 5000 }).then(() => again.click()).catch(() => {});
    // Wait for the result to land; someone left standing with the reserve
    // open: the host is asked, and waits.
    const wait = page.getByRole("button", { name: /לחכות/ });
    let asked = false, landed = false;
    const t = Date.now();
    while (Date.now() - t < 90000) {
      if (await wait.isVisible().catch(() => false)) { asked = true; await wait.click(); landed = true; break; }
      if (!landed && (await seatingNow()) !== before0) landed = true;
      if (landed && !/מחשב הושבה/.test(await run.textContent().catch(() => ""))) {
        await page.waitForTimeout(1500);
        if (await wait.isVisible().catch(() => false)) { asked = true; await wait.click(); }
        break;
      }
      await page.waitForTimeout(250);
    }
    ok(landed, "the run finished and wrote a new seating");
    await page.waitForTimeout(500);
    const ev = await page.evaluate((id) => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === id), EV_ID);
    const s = ev.seating;

    // The same run, in Node, on the event as the page saved it.
    const active = ev.guests.filter(g => g.rsvp !== "declined");
    const closed = [...(ev.lockedTables || []), ...ev.tables.filter(isReserve).map(t => t.id)];
    const args = [active, ev.tables, ev.constraints, {}, ev.floorPlan?.tablePositions, closed];
    const engine = autoAssign(...args, seatingPrefsOf(ev));
    const same = active.every(g => (engine[g.id] || null) === (s[g.id] || null));
    ok(same, "the screen's seating is exactly the engine's for these preferences", asked ? "(the reserve question was answered 'wait')" : "");

    const v = computeViolations(active, ev.tables, ev.constraints, s);
    ok(!v.some(x => x.type === "capacity"), "no table over capacity");
    ok(!v.some(x => x.type === "apart"), "no 'apart' pair together");
    ok(!v.some(x => x.type === "together"), "no 'together' pair apart", v.filter(x => x.type === "together").map(x => x.text).join("; "));
    ok(active.every(g => !closed.includes(s[g.id])), "nobody put at the reserve table");

    // Group rules against the plan the engine made before 160.
    const before = planWithoutGroups(...args);
    const seats = (pl) => active.reduce((n, g) => n + (pl[g.id] ? g.count || 1 : 0), 0);
    ok(seats(s) >= seats(before), "seats at least as many as before", `${seats(s)} vs ${seats(before)}`);
    const mixedPairs = (pl) => {
      const at = {};
      for (const g of active) { const u = unitOf(g); if (u && pl[g.id]) (at[pl[g.id]] ||= new Set()).add(u.split("\u0001")[1]); }
      let all = 0, armyFriends = 0, armyOther = 0;
      for (const set of Object.values(at)) {
        const l = [...set];
        for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
          all++;
          const pair = [l[i], l[j]].sort().join("+");
          if (pair === "חברים+צבא") armyFriends++;
          else if (l[i] === "צבא" || l[j] === "צבא") armyOther++;
        }
      }
      return { all, armyFriends, armyOther };
    };
    const mp = mixedPairs(s), mb = mixedPairs(before);
    ok(mp.all < mb.all, "far fewer groups mixed at a table than before", `${mp.all} vs ${mb.all}`);
    ok(mp.armyOther < mb.armyOther, "צבא mixes with groups it was not paired with less than before", `${mp.armyOther} vs ${mb.armyOther}`);
    console.log(`       (צבא with חברים at a table: ${mp.armyFriends}; צבא with any other group: ${mp.armyOther}, before ${mb.armyOther})`);

    // Near / far, against the same event with no wishes.
    const noWish = autoAssign(...args, { ...seatingPrefsOf(ev), place: {} });
    const fx = Object.fromEntries((ev.floorPlan.elements || []).map(e => [e.kind, e]));
    const pos = ev.floorPlan.tablePositions, asp = ev.floorPlan.aspect || 1;
    const mean = (pl, group, kind) => {
      const gs = active.filter(g => (g.group || "").trim() === group && pl[g.id] && pos[pl[g.id]]);
      const n = gs.reduce((k, g) => k + (g.count || 1), 0);
      return gs.reduce((k, g) => k + Math.hypot((pos[pl[g.id]].x - fx[kind].x) * asp, pos[pl[g.id]].y - fx[kind].y) * (g.count || 1), 0) / n;
    };
    const famNow = mean(s, "משפחה קרובה", "dancefloor"), famWas = mean(noWish, "משפחה קרובה", "dancefloor");
    ok(famNow < famWas, "משפחה קרובה sits nearer the dance floor than without the wish", `${famNow.toFixed(3)} vs ${famWas.toFixed(3)}`);
    const armyNow = mean(s, "צבא", "bar"), armyWas = mean(noWish, "צבא", "bar");
    ok(armyNow > armyWas, "צבא sits farther from the bar than without the wish", `${armyNow.toFixed(3)} vs ${armyWas.toFixed(3)}`);

    ok(!errs.length, "no page errors", errs.join(" | "));
    await ctx.close();
  }
} finally {
  await browser.close();
  await stop();
}
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
