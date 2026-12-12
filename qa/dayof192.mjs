/* The day-of screens on a phone and a desktop — the 192 audit's dayof group,
 * measured in a real browser on a real build.
 *
 *   node qa/dayof192.mjs [--outDir <built dist>] [--port N] [--seed <seed.json>]
 *                        [--stubOutDir <dist built with VITE_SUPABASE_URL=http://127.0.0.1:6399>]
 *                        [--only door,messages,tasks,costs,signedout]
 *
 * Every check reads the result back out of the page (geometry with
 * getBoundingClientRect / elementFromPoint, values out of localStorage), never
 * out of the code that produced it. Exit code 1 on any failure.
 *
 * Without --seed it builds its own small event, so the harness runs anywhere.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { startPreview } from "./lib/preview.mjs";

const req = createRequire(new URL("../", import.meta.url).pathname);
const { chromium, devices } = req("playwright");

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg("--port", 5341));
const OUT_DIR = arg("--outDir", null);
const SEED = arg("--seed", null);
// A build with Supabase configured (VITE_SUPABASE_URL set), for the signed-out
// checks: without it the app has no accounts and those screens say so instead.
const STUB_DIR = arg("--stubOutDir", null);
const ONLY = arg("--only", "").split(",").filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? "  " + JSON.stringify(detail) : ""}`);
};

function seedJson() {
  let state;
  if (SEED) state = JSON.parse(readFileSync(SEED, "utf8"));
  else {
    const guests = [];
    const first = ["מאיה", "אליה", "יוסי", "דנה", "רון", "נועה", "עומר", "שירה"];
    const last  = ["כהן", "לוי", "מזרחי", "אזולאי", "ביטון", "פרץ"];
    for (let i = 0; i < 60; i++) {
      const count = 1 + (i % 3);
      guests.push({
        id: `g${i}`, name: `${first[i % 8]} ${last[i % 6]}`, count, rsvp: "confirmed",
        phone: `05${i % 10}-12345${String(i).padStart(2, "0")}`,
        companions: count > 1 ? [`מאיה ${last[(i + 1) % 6]}`] : [],
        side: i % 2 ? "groom" : "bride",
      });
    }
    state = { activeEventId: "e1", events: [{
      id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01",
      guests, tables: Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `שולחן ${i + 1}`, capacity: 12, shape: "round" })),
      seating: Object.fromEntries(guests.map((g, i) => [g.id, `t${i % 8}`])),
      constraints: [],
    }] };
  }
  const ev = state.events.find(e => e.id === "e1") || state.events[0];
  ev.costs = { categories: [
    { id: "venue", name: "אולם", budget: "40000", actual: "12000" },
    { id: "catering", name: "קייטרינג", budget: "90000", actual: "95000" },
    { id: "music", name: "מוזיקה", budget: "", actual: "" },
  ] };
  ev.guests = ev.guests.map((g, i) => (i < 3 ? { ...g, estGift: 500 } : g));
  return JSON.stringify(state);
}

const VIEWS = {
  phone: () => ({ ...devices["iPhone 13"] }),
  desktop: () => ({ viewport: { width: 1440, height: 900 } }),
};
const TOURS = ["start", "dashboard", "hub", "guests", "seating", "setup", "tables", "constraints", "rsvps", "collab",
  "tasks", "costs", "quotes", "vendors", "announce", "site", "share", "messages", "entrance", "nametags", "album", "floorplan", "account"];

async function ctxFor(browser, view, { unseen = [] } = {}) {
  const c = await browser.newContext({ ...VIEWS[view](), locale: "he-IL", serviceWorkers: "block", timezoneId: "Asia/Jerusalem" });
  await c.addInitScript(({ s, TOURS, unseen }) => {
    if (sessionStorage.getItem("__seeded")) return;
    sessionStorage.setItem("__seeded", "1");
    localStorage.setItem("kochav_hashulchan_v1", s);
    localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    const o = {}; TOURS.filter(k => !unseen.includes(k)).forEach(k => { o[k] = 1; });
    localStorage.setItem("kochav_tour_v1", JSON.stringify(o));
  }, { s: seedJson(), TOURS, unseen });
  return c;
}

/** Go to a page and wait for its title. A run once timed out waiting for the
 *  first h1 of /rsvps (the kernel was killing processes for memory at the
 *  time; a rerun passed): one slow first paint is retried once, with a
 *  longer wait, before it counts as a failure (192 r3). */
async function gotoTitled(p, url, text) {
  for (let attempt = 1; ; attempt++) {
    try {
      await p.goto(url, { waitUntil: "load", timeout: 30_000 });
      await p.waitForSelector("h1", { timeout: attempt === 1 ? 15_000 : 45_000 });
      if (text) await p.waitForFunction((t) => document.body.innerText.includes(t), text, { timeout: attempt === 1 ? 15_000 : 45_000 });
      await sleep(500);
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
      console.log(`(retrying ${url}: ${e.name})`);
    }
  }
}

/** Sideways scroll of the page, measured the way CLAUDE.md prescribes. */
const sideways = (p) => p.evaluate(() => {
  window.scrollTo({ left: -1e5, behavior: "instant" });
  const x = window.scrollX;
  window.scrollTo({ left: 0, behavior: "instant" });
  return x;
});

/** The box an element's centre actually hits, grown to what elementFromPoint still returns. */
const hitBox = (p, sel) => p.evaluate((sel) => {
  const el = typeof sel === "string" ? document.querySelector(sel) : null;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const owns = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
  const reach = (dx, dy) => { let d = 0; while (d < 60 && owns(cx + dx * (d + 1), cy + dy * (d + 1))) d++; return d; };
  if (!owns(cx, cy)) return { w: 0, h: 0 };
  return { w: reach(-1, 0) + reach(1, 0) + 1, h: reach(0, -1) + reach(0, 1) + 1 };
}, sel);

const OPTS = OUT_DIR ? ["--outDir", OUT_DIR] : [];
const { base, stop } = await startPreview(PORT, process.cwd(), OPTS);
const browser = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium",
  // AutomationControlled off: navigator.webdriver is false, so the guided
  // tour behaves as it does for a person (useScreenTour skips webdriver).
  args: ["--no-proxy-server", "--disable-blink-features=AutomationControlled"],
});

try {
  for (const view of ["phone", "desktop"]) {
    // ── Door: the tour does not open by itself (DP-02) ──
    if (want("door")) {
      const c = await ctxFor(browser, view, { unseen: ["entrance"] });
      const p = await c.newPage();
      await p.goto(base + "/events/e1/entrance");
      await p.waitForSelector('input[aria-label="חיפוש אורח"]');
      await sleep(3500);
      const st = await p.evaluate(() => ({
        modal: !!document.querySelector('[aria-modal="true"]'),
        focus: document.activeElement?.getAttribute("aria-label"),
      }));
      check(`[${view}] door: no tour opens by itself, focus stays in search`, !st.modal && st.focus === "חיפוש אורח", st);
      await p.keyboard.type("מאיה");
      const v = await p.inputValue('input[aria-label="חיפוש אורח"]');
      check(`[${view}] door: typing reaches the search box`, v === "מאיה", v);
      await c.close();
    }

    // ── Door: results above the keyboard, own names first (M-07, DP-03) ──
    if (want("door")) {
      const c = await ctxFor(browser, view);
      const p = await c.newPage();
      await p.goto(base + "/events/e1/entrance");
      await p.waitForSelector('input[aria-label="חיפוש אורח"]');
      await sleep(400);
      if (view === "phone") await p.setViewportSize({ width: 390, height: 330 });   // keyboard up
      await p.fill('input[aria-label="חיפוש אורח"]', "מאיה");
      await sleep(300);
      const g = await p.evaluate(() => {
        const btn = document.querySelector("main button[aria-pressed]");
        const row = btn?.closest("div")?.parentElement;
        const name = row?.querySelector("span")?.textContent || "";
        const via = !!row?.textContent.includes("נמצא/ה דרך");
        const r = btn?.getBoundingClientRect();
        return { top: r && Math.round(r.top), bottom: r && Math.round(r.bottom), vh: innerHeight, name, via };
      });
      check(`[${view}] door: first result's mark button is above the keyboard edge`, g.bottom !== undefined && g.bottom <= g.vh, g);
      check(`[${view}] door: first result is a guest whose own name matches`, g.name.includes("מאיה") && !g.via, g);
      // Scroll the results: the search box stays in reach under the bar.
      await p.evaluate(() => window.scrollBy({ top: 600, behavior: "instant" }));
      await sleep(200);
      const s = await p.evaluate(() => {
        const i = document.querySelector('input[aria-label="חיפוש אורח"]').getBoundingClientRect();
        const b = document.querySelector("header").getBoundingClientRect();
        return { inputTop: Math.round(i.top), barBottom: Math.round(b.bottom), scrollY: Math.round(scrollY) };
      });
      check(`[${view}] door: search box sticks under the bar while results scroll`,
        s.scrollY > 0 && s.inputTop >= s.barBottom && s.inputTop - s.barBottom < 30, s);
      check(`[${view}] door: no sideways scroll while searching`, (await sideways(p)) === 0);
      if (view === "phone") await p.setViewportSize(VIEWS.phone().viewport);
      await c.close();
    }

    // ── Door: un-mark offers undo (DP-13) ──
    if (want("door")) {
      const c = await ctxFor(browser, view);
      const p = await c.newPage();
      await p.goto(base + "/events/e1/entrance");
      await p.waitForSelector('input[aria-label="חיפוש אורח"]');
      await p.fill('input[aria-label="חיפוש אורח"]', "מאיה כהן");
      await sleep(200);
      const btn = p.locator("main button[aria-pressed]").first();
      await btn.click();
      await sleep(800);                       // past the double-tap window
      await btn.click();
      await sleep(200);
      const strip = await p.evaluate(() => [...document.querySelectorAll('[role="status"]')].map(n => n.textContent).find(t => t.includes("בוטלה ההגעה")) || null);
      const hit = await hitBox(p, 'main [role="status"] button');
      check(`[${view}] door: un-mark shows 'בוטלה ההגעה … החזירו'`, !!strip, strip);
      check(`[${view}] door: 'החזירו' is at least 44x44`, hit && hit.w >= 44 && hit.h >= 44, hit);
      if (strip) { await p.locator('main [role="status"] button').click(); await sleep(300); }
      const pressed = await btn.getAttribute("aria-pressed");
      check(`[${view}] door: 'החזירו' puts the row back`, pressed === "true", pressed);
      await c.close();
    }

    // ── Door: the walk-in sheet's buttons are on screen (M-15) ──
    if (want("door")) {
      const c = await ctxFor(browser, view);
      const p = await c.newPage();
      await p.goto(base + "/events/e1/entrance");
      await p.waitForSelector('input[aria-label="חיפוש אורח"]');
      await p.getByRole("button", { name: /אורח שהגיע/ }).first().click();
      await sleep(400);
      const heights = view === "phone" ? [664, 330] : [900];
      for (const h of heights) {
        await p.setViewportSize({ width: view === "phone" ? 390 : 1440, height: h });
        await sleep(300);
        const m = await p.evaluate(() => {
          const save = [...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.includes("הוסיפו וסמנו"));
          const r = save.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, hits: save === hit || save.contains(hit) };
        });
        check(`[${view}] walk-in: 'הוסיפו וסמנו כהגיעו' fully on screen at height ${h}`, m.bottom <= m.vh && m.top >= 0 && m.hits, m);
      }
      await c.close();
    }

    // ── Messages (DP-04, DP-05) ──
    if (want("messages")) {
      const c = await ctxFor(browser, view);
      const p = await c.newPage();
      await p.goto(base + "/events/e1/messages");
      await p.waitForSelector('[data-tour="messages.guests"]');
      // Two guests whose WhatsApp was "opened": their rows ask "נשלח? כן / לא".
      await p.evaluate(() => {
        const ids = [...JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === "e1").guests]
          .filter(g => g.phone && g.rsvp !== "declined").slice(0, 2).map(g => g.id);
        sessionStorage.setItem("kh_msg_opened:e1", JSON.stringify({ invitation: Object.fromEntries(ids.map(id => [id, Date.now()])) }));
      });
      await p.reload();
      await p.waitForSelector("[data-ask-sent]");
      await p.evaluate(() => document.querySelector("[data-ask-sent]").scrollIntoView({ block: "center", behavior: "instant" }));
      await sleep(300);
      const yes = await hitBox(p, "[data-ask-sent]");
      const geo = await p.evaluate(() => {
        const y = document.querySelector("[data-ask-sent]");
        const n = y.nextElementSibling;
        const a = y.getBoundingClientRect(), b = n.getBoundingClientRect();
        return { gap: Math.round(Math.max(a.left - b.right, b.left - a.right)) };
      });
      const no = await p.evaluate(() => {
        const n = document.querySelector("[data-ask-sent]").nextElementSibling;
        n.setAttribute("data-probe-no", "");
        return true;
      }) && await hitBox(p, "[data-probe-no]");
      if (view === "phone") {
        check(`[${view}] messages: 'כן' is at least 44x44`, yes.w >= 44 && yes.h >= 44, yes);
        check(`[${view}] messages: 'לא' is at least 44x44`, no.w >= 44 && no.h >= 44, no);
        check(`[${view}] messages: 'כן' and 'לא' are at least 10px apart`, geo.gap >= 10, geo);
      }
      const list = await p.evaluate(() => {
        const l = document.querySelector('[data-tour="messages.guests"]');
        const cs = getComputedStyle(l);
        return { overflowY: cs.overflowY, maxHeight: cs.maxHeight, inner: l.scrollHeight > l.clientHeight + 1 };
      });
      check(`[${view}] messages: the guest list is not a scroll box of its own`, list.overflowY === "visible" && list.maxHeight === "none" && !list.inner, list);
      const tools = await p.evaluate(() => ({
        search: !!document.querySelector('input[aria-label="חיפוש אורח ברשימת השליחה"]'),
        phone: !!document.querySelector('[data-tour="messages.guests"] [dir="ltr"]'),
      }));
      check(`[${view}] messages: a long stage has a search box and shows phones`, tools.search && tools.phone, tools);
      // The verifier: with the list in the page flow, an open 126-row stage
      // was ~7,800px on a phone. The first 25 rows, the rest behind a button.
      const tall = await p.evaluate(() => {
        const l = document.querySelector('[data-tour="messages.guests"]');
        const more = [...document.querySelectorAll("button")].find(b => b.textContent.includes("הציגו את כל הרשימה"));
        if (more) { more.setAttribute("data-probe-more", ""); more.scrollIntoView({ block: "center", behavior: "instant" }); }
        return { rows: l.children.length, listH: Math.round(l.getBoundingClientRect().height), more: !!more };
      });
      const moreHit = tall.more ? await hitBox(p, "[data-probe-more]") : null;
      check(`[${view}] messages: a long stage shows 25 rows and a button for the rest`, tall.rows === 25 && tall.more, tall);
      if (view === "phone") check(`[${view}] messages: 'הציגו את כל הרשימה' is at least 44px tall`, moreHit && moreHit.h >= 44, moreHit);
      if (tall.more) {
        await p.click("[data-probe-more]");
        await sleep(200);
        const all = await p.evaluate(() => document.querySelector('[data-tour="messages.guests"]').children.length);
        check(`[${view}] messages: the button shows the whole list`, all > 25, all);
      }
      check(`[${view}] messages: no sideways scroll`, (await sideways(p)) === 0);
      // Every stage, not only the one open by default (192 r3): "פרטי הגעה"
      // previews the guest's personal entry-card link — a long percent-encoded
      // /card/… URL with no break point — and the page scrolled sideways
      // (scrollX -235) and zoomed out on a phone. The link exists only with an
      // invite token, so the event gets one.
      await p.evaluate(() => {
        const s = JSON.parse(localStorage.getItem("kochav_hashulchan_v1"));
        const ev = s.events.find(e => e.id === "e1");
        ev.tokens = { ...(ev.tokens || {}), invite: ev.tokens?.invite || "tok-invite-0000" };
        localStorage.setItem("kochav_hashulchan_v1", JSON.stringify(s));
      });
      await p.reload();
      await p.waitForSelector('[data-tour="messages.guests"]');
      await sleep(300);
      const ih0 = await p.evaluate(() => innerHeight);
      const stages = await p.evaluate(() => [...document.querySelectorAll("main button[aria-expanded]")].map(b => b.innerText.split("\n")[0].trim()).filter(Boolean));
      let sawCard = false;
      for (let i = 0; i < stages.length; i++) {
        const opened = await p.evaluate((i) => {
          const b = [...document.querySelectorAll("main button[aria-expanded]")][i];
          if (!b) return false;
          if (b.getAttribute("aria-expanded") !== "true") b.click();
          return true;
        }, i);
        if (!opened) continue;
        await sleep(250);
        const st = await p.evaluate(() => ({
          ih: innerHeight,
          card: [...document.querySelectorAll('[data-tour="messages.preview"]')].some(n => n.textContent.includes("/card/")),
        }));
        sawCard ||= st.card;
        const sx = await sideways(p);
        check(`[${view}] messages: stage '${stages[i]}' open — no sideways scroll, no zoom-out`, sx === 0 && st.ih === ih0, { sx, ih: st.ih, ih0, card: st.card });
      }
      check(`[${view}] messages: a stage previews the entry-card link (so the check above measured it)`, sawCard, stages);
      await c.close();
    }

    // ── Tasks and vendors: ✎ far down brings the form in BELOW the sticky
    //    bars (DP-06; the verifier found 88px left it under the desktop's
    //    area bar) ──
    if (want("tasks")) {
      const c = await ctxFor(browser, view);
      const p = await c.newPage();
      for (const [path, ready] of [["/events/e1/tasks", "tasks"], ["/events/e1/vendors", "vendors"]]) {
        await p.goto(base + path);
        await p.waitForSelector("h1");
        await sleep(400);
        // Enough rows to scroll: tasks load the starter list, vendors get 12.
        if (ready === "tasks") {
          const starter = p.locator('[data-tour="tasks.starter"]');
          if (await starter.count()) { await starter.click(); await sleep(300); }
        } else {
          await p.evaluate(() => {
            const s = JSON.parse(localStorage.getItem("kochav_hashulchan_v1"));
            const ev = s.events.find(e => e.id === "e1");
            ev.vendors = Array.from({ length: 12 }, (_, i) => ({ id: `v${i}`, name: `ספק ${i}`, category: "אחר", status: "booked", phone: "", price: "", paid: "", notes: "" }));
            localStorage.setItem("kochav_hashulchan_v1", JSON.stringify(s));
          });
          await p.reload(); await p.waitForSelector("h1"); await sleep(400);
        }
        const edits = p.locator('button[aria-label^="עריכת"]:visible');
        const n = await edits.count();
        if (n < 2) { check(`[${view}] ${ready}: found ✎ buttons to press`, false, n); continue; }
        await edits.nth(n - 1).click();
        await sleep(200);
        await p.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
        await sleep(200);
        await edits.nth(Math.max(0, n - 2)).click();
        await sleep(1500);   // reset.css scrolls smoothly; ~3,000px takes a while
        const m = await p.evaluate(() => {
          let bottom = 0;
          const bars = [...document.querySelectorAll("header, nav")]
            .map(el => ({ el, r: el.getBoundingClientRect() }))
            .filter(({ el, r }) => r.height > 0 && /sticky|fixed/.test(getComputedStyle(el).position))
            .sort((a, b) => a.r.top - b.r.top);
          for (const { r } of bars) if (r.top <= bottom + 2) bottom = Math.max(bottom, r.bottom);
          const form = document.querySelector("[class*='formCard']");
          const r = form?.getBoundingClientRect();
          return { sticky: Math.round(bottom), formTop: r && Math.round(r.top), vh: innerHeight };
        });
        check(`[${view}] ${ready}: the edit form opens below the sticky bars`, m.formTop !== undefined && m.formTop >= m.sticky && m.formTop < m.vh, m);
      }
      await c.close();
    }

    // ── Costs (DP-16, DP-19, DP-20, AV-24, DP-01) ──
    if (want("costs")) {
      const c = await ctxFor(browser, view);
      const p = await c.newPage();
      await p.goto(base + "/events/e1/costs");
      await p.waitForSelector('[data-tour="costs.categories"]');
      await sleep(400);
      const labels = await p.evaluate(() => {
        const row = [...document.querySelectorAll("[data-label]")].filter(n => n.closest("div")?.parentElement?.textContent.includes("סה״כ"));
        const totals = [...document.querySelectorAll("span")].find(s => s.textContent === "סה״כ").closest("div").parentElement;
        return [...totals.querySelectorAll("[data-label]")].map(n => ({
          label: n.dataset.label,
          before: getComputedStyle(n, "::before").content,
        })).concat(row.length ? [] : []);
      });
      const shown = labels.filter(l => l.before && l.before !== "none" && l.before !== "normal").map(l => l.before);
      if (view === "phone") check(`[${view}] costs: totals cells print their labels`, shown.length === 3, labels);
      else check(`[${view}] costs: totals cells carry labels (header row labels them on desktop)`, labels.length === 3, labels);

      const chart = await p.evaluate(() => {
        const out = [];
        // The longest label the chart draws, "נרשמו בדף המתנה", appears only
        // with gifts declared on a signed-in event; put its words in a row.
        const first = document.querySelector("[class*='bigLabel']");
        if (first) first.textContent = "נרשמו בדף המתנה";
        for (const lab of document.querySelectorAll("[class*='bigLabel']")) {
          const track = lab.parentElement.querySelector("[class*='bigTrack']");
          const a = lab.getBoundingClientRect(), b = track.getBoundingClientRect();
          // The label's text, not its box: a Range measures the painted glyphs.
          const rg = document.createRange(); rg.selectNodeContents(lab);
          const t = rg.getBoundingClientRect();
          const overlaps = !(t.right <= b.left || t.left >= b.right || t.bottom <= b.top || t.top >= b.bottom);
          out.push({ text: lab.textContent, overlaps, clipped: t.width > a.width + 1 });
        }
        return out;
      });
      check(`[${view}] costs: income-chart labels do not run into the bars`, chart.length > 0 && chart.every(x => !x.overlaps && !x.clipped), chart);

      const ph = await p.evaluate(() => {
        const i = [...document.querySelectorAll("input[placeholder='0']")].find(x => !x.value);
        const parse = (s) => s.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
        const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const fg = parse(getComputedStyle(i, "::placeholder").color), bg = parse(getComputedStyle(i).backgroundColor);
        const [L1, L2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
        return { fg, bg, ratio: Math.round(((L1 + 0.05) / (L2 + 0.05)) * 100) / 100 };
      });
      check(`[${view}] costs: amount placeholder ≥ 4.5:1 on its ground`, ph.ratio >= 4.5, ph);

      const del = p.getByRole("button", { name: "הסירו את אולם" });
      if (await del.count()) await del.click();
      else await p.getByRole("button", { name: "הסירו" }).first().click();   // the name it had before 192 AV-04
      await sleep(200);
      const dlg = await p.evaluate(() => document.querySelector('[role="dialog"], [role="alertdialog"]')?.textContent || null);
      check(`[${view}] costs: removing a row with money asks first`, !!dlg && dlg.includes("אולם"), dlg);
      if (dlg) { await p.getByRole("button", { name: "ביטול" }).click(); await sleep(300); }
      const stored = await p.evaluate(() => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === "e1").costs.categories.map(c => c.name));
      check(`[${view}] costs: cancel keeps the row`, stored.includes("אולם"), stored);
      // An empty row goes without a question — and focus must not land in a
      // text field, or a phone raises its keyboard over the table (verifier).
      await p.getByRole("button", { name: "הסירו את מוזיקה" }).click();
      await sleep(250);
      const after = await p.evaluate(() => ({ tag: document.activeElement?.tagName, label: document.activeElement?.getAttribute("aria-label") }));
      check(`[${view}] costs: removing an empty row leaves focus on a button, not a text field`, after.tag === "BUTTON", after);
      check(`[${view}] costs: no sideways scroll`, (await sideways(p)) === 0);
      await c.close();
    }
  }
  // ── Signed out, Supabase configured: collab and RSVPs (DP-07, DP-08) ──
  if (STUB_DIR && want("signedout")) {
    const stub = await startPreview(PORT + 1, process.cwd(), ["--outDir", STUB_DIR]);
    try {
      for (const view of ["phone", "desktop"]) {
        const c = await ctxFor(browser, view);
        await c.route("http://127.0.0.1:6399/**", r => r.abort());   // no session: nothing to fetch
        const p = await c.newPage();
        for (const [path, title, tour] of [["/events/e1/collab", "הטבלה השיתופית עובדת עם חשבון", "collab.offline"], ["/events/e1/rsvps", "כדי לקבל אישורי הגעה צריך חשבון", "rsvps.offline"]]) {
          await gotoTitled(p, stub.base + path, title);
          const m = await p.evaluate(({ title, tour }) => {
            const card = document.querySelector(`[data-tour="${tour}"]`);
            const h = card && [...card.querySelectorAll("h2")].find(x => x.textContent === title);
            // The CARD's own sign-up — not the first such link on the page,
            // which is the draft banner at the top (192 r3: the check passed on
            // the banner while the card's button sat below the fold).
            const link = card && [...card.querySelectorAll("a")].find(a => a.textContent.includes("פתחו חשבון חינם"));
            const r = link?.getBoundingClientRect();
            const hit = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return {
              title: !!h,
              linkTop: r && Math.round(r.top), linkBottom: r && Math.round(r.bottom), vh: innerHeight,
              hits: !!hit && (hit === link || link.contains(hit)),
              live: document.body.innerText.includes("הקישור פעיל"),
              jargon: document.body.innerText.includes("סונכרן לענן"),
            };
          }, { title, tour });
          check(`[${view}] signed out ${path}: the account card's own sign-up is on the first screen`, m.title && m.linkTop >= 0 && m.linkBottom <= m.vh && m.hits, m);
          check(`[${view}] signed out ${path}: no 'הקישור פעיל', no 'סונכרן לענן'`, !m.live && !m.jargon, m);
        }
        await c.close();
      }
    } finally { await stub.stop(); }
  }
} finally {
  await browser.close();
  await stop();
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
