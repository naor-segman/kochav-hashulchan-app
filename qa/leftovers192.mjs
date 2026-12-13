/* 192 — a second pair of eyes on the fixes the round's last stage checked only
 * with their own fixer's harness (WORKPLAN 192, the ⚠️ near the end). Written
 * from the WORKPLAN's words, not from those harnesses, and measured
 * differently where it could be: what is under a point (elementFromPoint),
 * where focus actually is (document.activeElement), what the accessibility
 * tree names a control (Playwright's role + name), what the clock does.
 *
 *   node qa/leftovers192.mjs --outDir <dist built with the stub URL> [--port 5810] [--only boot,landing,…]
 *
 * Build first, with the cloud pointed at a host this harness answers:
 *   VITE_SUPABASE_URL=https://stub.supabase.co VITE_SUPABASE_ANON_KEY=stub-anon-key \
 *     npx vite build --outDir <dir>
 *
 * Sections: boot · landing · saving · undo · contacts · cities · othertab.
 * Exit code = number of failures. Phone = iPhone 13, desktop = 1440×900.
 * Chromium from the /opt/pw-browsers/chromium symlink, --no-proxy-server.
 */
import { createRequire } from "module";
import { startPreview } from "./lib/preview.mjs";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DIST = arg("--outDir", null);
const PORT = Number(arg("--port", 5810));
const ONLY = (arg("--only", "") || "").split(",").filter(Boolean);
const want = (k) => ONLY.length === 0 || ONLY.includes(k);
if (!DIST) { console.error("--outDir <dist built with VITE_SUPABASE_URL=https://stub.supabase.co> is required"); process.exit(2); }

let fails = 0;
const check = (name, ok, detail) => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : "  " + JSON.stringify(detail)}`); };
async function section(name, fn) {
  try { await fn(); } catch (e) { check(`${name} ran to the end`, false, String(e.message || e).split("\n")[0].slice(0, 240)); }
}
const VIEWS = { phone: () => ({ ...devices["iPhone 13"] }), desk: () => ({ viewport: { width: 1440, height: 900 } }) };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const TOURS_DONE = JSON.stringify({ tables: 1, floorplan: 1, dashboard: 1, hub: 1, seating: 1, guests: 1, setup: 1 });
const CONSENT = JSON.stringify({ analytics: false, at: "2026-12-01T00:00:00.000Z" });

const { base, stop } = await startPreview(PORT, process.cwd(), ["--outDir", DIST]);
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });

/** A context with every stub.supabase.co call answered by `api` (or {}), and
 *  localStorage seeded before any app script runs. */
async function open(view, { api, seed, path = "/" } = {}) {
  const ctx = await browser.newContext({ ...VIEWS[view](), locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" });
  await ctx.route("**/stub.supabase.co/**", async (route) => {
    const r = route.request(), u = new URL(r.url());
    const out = api ? await api(r, u) : undefined;
    if (out === undefined) return json(route, r.method() === "GET" ? [] : {});
    return json(route, out.body ?? null, out.status ?? 200);
  });
  await ctx.addInitScript(([s, consent, tours]) => {
    if (sessionStorage.getItem("qa-seeded")) return;
    sessionStorage.setItem("qa-seeded", "1");
    localStorage.clear();
    localStorage.setItem("kochav_consent_v1", consent);
    localStorage.setItem("kochav_tour_v1", tours);
    for (const [k, v] of Object.entries(s || {})) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  }, [seed || {}, CONSENT, TOURS_DONE]);
  const p = await ctx.newPage();
  p.setDefaultTimeout(6000);
  p.errs = [];
  p.on("pageerror", e => p.errs.push(e.message.slice(0, 200)));
  if (path) await p.goto(base + path, { waitUntil: "domcontentloaded" });
  return { ctx, p };
}
/** Where focus is, said the way a person would check it. */
const focused = (p) => p.evaluate(() => {
  const a = document.activeElement;
  if (!a || a === document.body) return { body: true };
  const r = a.getBoundingClientRect();
  return { tag: a.tagName, text: (a.getAttribute("aria-label") || a.textContent || "").trim().slice(0, 60),
    onScreen: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
    hit: (() => { const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === a || a.contains(h)); })() };
});
/** The real tap box: from the centre outward, how far elementFromPoint still lands on it. */
const tapBox = (loc) => loc.evaluate((el) => {
  // inline too: on a phone the celebration cards are a sideways strip.
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const own = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
  if (!own(cx, cy)) return { w: 0, h: 0, centre: false };
  let l = 0, rr = 0, t = 0, b = 0;
  while (l < 80 && own(cx - l - 1, cy)) l++;
  while (rr < 80 && own(cx + rr + 1, cy)) rr++;
  while (t < 80 && own(cx, cy - t - 1)) t++;
  while (b < 80 && own(cx, cy + b + 1)) b++;
  return { w: l + rr + 1, h: t + b + 1, centre: true };
});
const sideways = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: "instant" }); return x; });

const TOKENS = { rsvp: "tok-r", invite: "tok-i", gift: "tok-g", album: "tok-a", hostess: "tok-h", collab: "tok-c" };
const baseEvent = (over = {}) => ({ id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-10",
  guests: [{ id: "g1", name: "דנה לוי", count: 1, side: "bride", rsvp: "confirmed" }], tables: [], seating: {}, constraints: [],
  tokens: TOKENS, createdAt: Date.now() - 86400000, updatedAt: Date.now() - 3600000, ...over });

/* ── boot: "טוען…" is on screen with the page, before any script runs ───── */
if (want("boot")) for (const view of ["phone", "desk"]) await section(`[${view}] boot`, async () => {
  const ctx = await browser.newContext({ ...VIEWS[view](), locale: "he-IL", serviceWorkers: "block" });
  let release; const held = new Promise(r => { release = r; });
  // Every script of the app held back: what is painted meanwhile is the HTML
  // and the entry stylesheet alone.
  await ctx.route(/\/assets\/.*\.js$/, async (route) => { await held; await route.continue(); });
  const p = await ctx.newPage();
  const nav = p.goto(base + "/app", { waitUntil: "commit" });
  await nav; await sleep(400);
  const wait = await p.evaluate(() => {
    const el = document.querySelector("[data-boot]");
    if (!el) return null;
    const lab = el.querySelector(".boot-wait-label");
    if (!lab) return { text: null, html: el.innerHTML.slice(0, 120) };
    const r = lab.getBoundingClientRect(), cs = getComputedStyle(lab);
    const root = getComputedStyle(document.documentElement);
    return { text: lab.textContent, role: el.getAttribute("role"), w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top),
      color: cs.color, muted: root.getPropertyValue("--muted").trim(), fontSize: cs.fontSize,
      stepZero: root.getPropertyValue("--step-0").trim(), markColor: getComputedStyle(el.querySelector(".boot-wait-mark")).color };
  });
  check(`[${view}] boot: "טוען…" is painted while every script is still on its way`, !!wait && wait.text === "טוען…" && wait.w > 0 && wait.h > 0 && wait.top < 600, wait);
  check(`[${view}] boot: its tokens resolved (the entry stylesheet is there before the script)`, !!wait && !!wait.muted && !!wait.stepZero && wait.color !== "rgb(0, 0, 0)", wait && { color: wait.color, muted: wait.muted, step0: wait.stepZero });
  check(`[${view}] boot: it is a status, for a screen reader`, wait?.role === "status", wait?.role);
  release();
  await p.waitForFunction(() => !document.querySelector("[data-boot]"), null, { timeout: 15000 });
  await p.waitForTimeout(800);
  const after = await p.evaluate(() => ({ boot: !!document.querySelector("[data-boot]"), main: !!document.querySelector("main, h1"), body: document.body.innerText.slice(0, 80) }));
  check(`[${view}] boot: the app replaces it once it runs`, !after.boot && after.main, after);
  await ctx.close();
});

/* ── landing: the spacing that replaced the --space-* tokens ─────────────── */
if (want("landing")) for (const view of ["phone", "desk"]) await section(`[${view}] landing`, async () => {
  const { ctx, p } = await open(view, { path: "/" });
  await p.waitForTimeout(1200);
  const pairs = await p.evaluate(() => [...document.querySelectorAll('[class*="celebratePair"]:not([class*="celebratePairLink"])')].map(el => {
    const cs = getComputedStyle(el);
    const links = [...el.querySelectorAll("a")].map(a => { const s = getComputedStyle(a); return { t: a.textContent.trim(), pi: [s.paddingInlineStart, s.paddingInlineEnd], mh: s.minHeight }; });
    return { gap: cs.columnGap, rowGap: cs.rowGap, links };
  }));
  check(`[${view}] landing: every "בר / בת", "ברית / בריתה" pair is drawn with its spacing (8px gap, 12px padding)`,
    pairs.length >= 2 && pairs.every(x => x.gap === "8px" && x.links.length === 2 && x.links.every(l => l.pi[0] === "12px" && l.pi[1] === "12px" && l.mh === "44px")), pairs);
  const names = pairs.flatMap(x => x.links.map(l => l.t.replace(/\s*←$/, "")));
  check(`[${view}] landing: the pairs are "בר מצווה"/"בת מצווה" and "ברית"/"בריתה"`, ["בר מצווה", "בת מצווה", "ברית", "בריתה"].every(n => names.includes(n)), names);
  const links = p.locator('[class*="celebratePairLink"]');
  const boxes = [];
  for (let i = 0; i < await links.count(); i++) boxes.push(await tapBox(links.nth(i)));
  check(`[${view}] landing: each of them is a ≥44px tap at its centre`, boxes.length >= 4 && boxes.every(b => b.centre && b.h >= 44 && b.w >= 44), boxes);
  check(`[${view}] landing: no sideways scroll`, (await sideways(p)) === 0, {});
  await ctx.close();
});

/* ── saving: the save chip while a write is out — words and name ─────────── */
if (want("saving")) for (const view of ["phone", "desk"]) await section(`[${view}] saving`, async () => {
  const USER = { id: "u1", aud: "authenticated", role: "authenticated", email: "dana@example.com", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const CLOUD = "11111111-1111-4111-8111-111111111111";
  const ev = baseEvent({ cloudId: CLOUD, version: 1, syncedVersion: 1 });
  let releasePatch; let patches = 0;
  const api = async (r, u) => {
    const path = u.pathname;
    if (path.endsWith("/auth/v1/user")) return { body: USER };
    if (path.includes("/auth/v1/token")) return { body: { access_token: "a", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: USER } };
    if (path.includes("/rest/v1/events") && r.method() === "GET" && u.search.includes("user_id")) {
      return { body: [{ id: CLOUD, user_id: USER.id, name: ev.name, type: ev.type, date: ev.date, version: 1,
        created_at: new Date(ev.createdAt).toISOString(), updated_at: new Date(ev.updatedAt).toISOString(),
        payload: { ...ev, localId: "e1" }, rsvp_token: "tok-r", album_token: "tok-a", invite_token: "tok-i", gift_token: "tok-g", hostess_token: "tok-h", collab_token: "tok-c" }] };
    }
    if (path.includes("/rest/v1/events") && r.method() === "PATCH") {
      patches++;
      await new Promise(res => { releasePatch = res; });
      let v = 2; try { v = JSON.parse(r.postData()).version ?? 2; } catch { /* default */ }
      return { body: [{ version: v }] };
    }
    return undefined;
  };
  const y = Math.floor(Date.now() / 1000) + 31_536_000;
  const { ctx, p } = await open(view, { api, path: "/events/e1/guests", seed: {
    "sb-stub-auth-token": { access_token: "a", refresh_token: "r", token_type: "bearer", expires_in: 31_536_000, expires_at: y, user: USER },
    "kochav_hashulchan_v1::u_u1": { events: [ev], activeEventId: "e1" },
  } });
  await p.waitForTimeout(2000);
  const chip = p.locator("[data-save]");
  const before = await chip.getAttribute("data-save");
  // Any edit that saves at once: a guest added by name.
  const name = p.getByPlaceholder("שם ושם משפחה").first();
  await name.fill("יוסי כהן");
  await name.press("Enter");
  await p.waitForTimeout(2200);           // past the 1.5 s debounce; the write is held
  const now = await chip.evaluate(el => ({ key: el.dataset.save, label: el.getAttribute("aria-label"), title: el.title,
    seen: [...el.querySelectorAll("span")].filter(s => getComputedStyle(s).display !== "none").map(s => s.textContent).join(""),
    text: el.querySelector("span")?.textContent }));
  check(`[${view}] saving: while the write is out the chip is "saving"`, patches >= 1 && now.key === "saving", { patches, before, now });
  check(`[${view}] saving: its words are "שומרים…" (no "שומר..." with three dots)`, now.text === "שומרים…" && !/\.\.\./.test(now.label + now.text), now);
  const named = await p.getByRole("button", { name: "שומרים את השינויים בענן…", exact: true }).count();
  check(`[${view}] saving: the accessibility tree names it "שומרים את השינויים בענן…" — opening with the words on it`, named === 1 && now.label.startsWith(now.text.replace("…", "")), { named, label: now.label });
  if (view === "desk") check(`[desk] saving: the words are visible on a desktop`, now.seen === "שומרים…", now.seen);
  releasePatch?.();
  await p.waitForTimeout(1200);
  check(`[${view}] saving: once it lands the chip says "נשמר בענן"`, (await chip.getAttribute("data-save")) === "synced", await chip.getAttribute("aria-label"));
  await ctx.close();
});

/* ── undo: "החזירו" after a landmark is removed from the sketch ──────────── */
const SKETCH = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#eee"/><rect x="40" y="40" width="720" height="420" fill="none" stroke="#333" stroke-width="6"/></svg>').toString("base64");
function sketchEvent() {
  const tables = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, name: `שולחן ${i + 1}`, capacity: 10, shape: "round", type: "regular" }));
  return baseEvent({ tables, floorPlan: { image: SKETCH, aspect: 1.6,
    tablePositions: Object.fromEntries(tables.map((t, i) => [t.id, { x: 0.12 + (i % 6) * 0.15, y: 0.15 + Math.floor(i / 6) * 0.25, len: 0.06 }])),
    elements: [{ id: "el1", kind: "dancefloor", label: "רחבת ריקודים", x: 0.5, y: 0.85, len: 0.3, wid: 0.12 },
               { id: "el2", kind: "bar", label: "בר", x: 0.93, y: 0.5, len: 0.05, wid: 0.15 }] } });
}
if (want("undo")) for (const view of ["phone", "desk"]) await section(`[${view}] undo`, async () => {
  const seed = { kochav_hashulchan_v1: { events: [sketchEvent()], activeEventId: "e1" } };
  const { ctx, p } = await open(view, { seed, path: "/events/e1/tables" });
  await p.waitForTimeout(1200);
  await p.getByRole("button", { name: "סקיצת אולם" }).first().click();
  await p.waitForTimeout(600);
  const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events[0].floorPlan.elements.map(e => e.label));
  const tap = async (loc) => { if (view === "desk") await loc.click(); else await loc.tap(); };
  const removeDance = async () => {
    const marker = p.getByRole("group", { name: /^רחבת ריקודים/ });
    await marker.scrollIntoViewIfNeeded();
    await tap(marker.locator('[class*="venueLabel"]').first());
    await p.waitForTimeout(250);
    const x = p.getByRole("button", { name: "הסירו רחבת ריקודים" });
    await tap(x);
    await p.waitForTimeout(300);
  };
  const UNDO = p.getByRole("button", { name: /^החזירו/ });

  // Copy.
  await removeDance();
  const said = await p.evaluate(() => [...document.querySelectorAll("[role=status]")].map(e => e.textContent.trim()).filter(t => t.includes("רחבת")));
  check(`[${view}] undo: the strip says "הסרתם את “רחבת ריקודים” מהסקיצה" (not "הוסר/ה")`, said.includes("הסרתם את “רחבת ריקודים” מהסקיצה") && !/הוסר/.test(await p.evaluate(() => document.body.innerText)), said);
  check(`[${view}] undo: "החזירו" is named for what it brings back`, (await p.getByRole("button", { name: "החזירו את “רחבת ריקודים” לסקיצה", exact: true }).count()) === 1, {});

  // Covering: every point of the strip that is not its button lets a tap through.
  const cover = await p.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find(b => b.textContent === "החזירו");
    const bar = btn.parentElement, r = bar.getBoundingClientRect(), br = btn.getBoundingClientRect();
    let pts = 0, caught = 0; const under = new Set();
    for (let x = r.left + 2; x < r.right - 1; x += 6) for (let y = r.top + 2; y < r.bottom - 1; y += 6) {
      if (x >= br.left - 1 && x <= br.right + 1 && y >= br.top - 1 && y <= br.bottom + 1) continue;
      pts++;
      const h = document.elementFromPoint(x, y);
      if (h && bar.contains(h)) caught++;
      else if (h) { const c = h.closest("button, a, input, select, [role=button], [tabindex]"); if (c) under.add((c.getAttribute("aria-label") || c.textContent || "").trim().slice(0, 30)); }
    }
    return { pts, caught, under: [...under], bar: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], vw: innerWidth };
  });
  check(`[${view}] undo: no point of the strip outside "החזירו" catches a tap`, cover.pts > 0 && cover.caught === 0, cover);
  const box = await tapBox(UNDO);
  check(`[${view}] undo: "החזירו" itself is a ≥44 tall tap at its centre`, box.centre && box.h >= 44, box);

  // Timeout, untouched: gone a little after 8 s.
  await sleep(7000);
  check(`[${view}] undo: still offered at 7 s`, (await UNDO.count()) === 1, {});
  await sleep(1600);
  check(`[${view}] undo: gone by 8.6 s when nobody touched it`, (await UNDO.count()) === 0, {});
  check(`[${view}] undo: and the landmark stays removed`, !(await stored()).includes("רחבת ריקודים"), await stored());

  await ctx.close();

  // Each way of holding the strip on a fresh page: under the mouse, under
  // keyboard focus (desktop), and a finger on "החזירו" (phone).

  for (const how of view === "desk" ? ["mouse", "keyboard"] : ["finger"]) {
    const { ctx: c2, p: p2 } = await open(view, { seed, path: "/events/e1/tables" });
    await p2.waitForTimeout(1200);
    await p2.getByRole("button", { name: "סקיצת אולם" }).first().click();
    await p2.waitForTimeout(600);
    const marker = p2.getByRole("group", { name: /^רחבת ריקודים/ });
    await marker.scrollIntoViewIfNeeded();
    const t2 = async (loc) => { if (view === "desk") await loc.click(); else await loc.tap(); };
    await t2(marker.locator('[class*="venueLabel"]').first());
    await p2.waitForTimeout(250);
    if (how === "keyboard") {
      // Enter on the focused ✕: focus goes to "החזירו" (192 r3).
      await p2.getByRole("button", { name: "הסירו רחבת ריקודים" }).focus();
      await p2.keyboard.press("Enter");
    } else {
      await t2(p2.getByRole("button", { name: "הסירו רחבת ריקודים" }));
    }
    await p2.waitForTimeout(300);
    const U = p2.getByRole("button", { name: /^החזירו/ });
    if (how === "mouse") {
      const b = await U.boundingBox();
      await p2.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await sleep(10000);
      check(`[desk] undo: under the mouse it outlasts its 8 s (10 s)`, (await U.count()) === 1, {});
      await p2.mouse.move(700, 450);
      await sleep(6000);
      check(`[desk] undo: the mouse gone, the clock starts again in full (still there 6 s later)`, (await U.count()) === 1, {});
      await sleep(2800);
      check(`[desk] undo: …and it goes 8 s after the mouse left`, (await U.count()) === 0, {});
    } else if (how === "keyboard") {
      const f = await focused(p2);
      check(`[desk] undo: Enter on the ✕ puts focus on "החזירו"`, /^החזירו/.test(f.text || ""), f);
      await sleep(10000);
      check(`[desk] undo: with focus on it, it outlasts its 8 s (10 s)`, (await U.count()) === 1, {});
      await p2.keyboard.press("Tab");
      const f2 = await focused(p2);
      check(`[desk] undo: Tab from it goes into the sketch, not to the top of the page`, !f2.body && f2.onScreen, f2);
      await sleep(6000);
      check(`[desk] undo: focus gone, the clock starts again in full (still there 6 s later)`, (await U.count()) === 1, {});
      await sleep(2800);
      check(`[desk] undo: …and it goes 8 s after focus left`, (await U.count()) === 0, {});
    } else {
      // A finger: "החזירו" brings it back, in its place.
      await U.tap();
      await p2.waitForTimeout(400);
      const back = await p2.evaluate(() => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events[0].floorPlan.elements.map(e => e.id));
      check(`[phone] undo: a tap on "החזירו" puts the landmark back, in its place in the list`, JSON.stringify(back) === JSON.stringify(["el1", "el2"]), back);
      check(`[phone] undo: and the strip goes`, (await U.count()) === 0, {});
    }
    check(`[${view}] undo (${how}): no page errors`, p2.errs.length === 0, p2.errs);
    await c2.close();
  }
});

/* ── contacts: the shared table's side/group question, "שינוי", "ביטול" ──── */
const COLLAB_EV = { id: "22222222-2222-4222-8222-222222222222", name: "החתונה של דנה ויוסי", type: "חתונה", bride_name: "דנה", groom_name: "יוסי" };
const collabApi = async (r, u) => {
  const m = u.pathname.match(/\/rpc\/([a-z_]+)/);
  if (!m) return undefined;
  if (m[1] === "collab_event_by_token") return { body: COLLAB_EV };
  if (m[1] === "collab_list_by_token") return { body: [] };
  return { status: 204, body: null };
};
if (want("contacts")) for (const view of ["phone", "desk"]) await section(`[${view}] contacts`, async () => {
  const { ctx, p } = await open(view, { api: collabApi, path: "/collab/tok-c" });
  await p.waitForTimeout(1500);
  const toggle = p.getByRole("button", { name: /מאנשי הקשר בטלפון/ });
  await toggle.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(400);
  const cancel = p.getByRole("button", { name: "ביטול", exact: true });
  const cBox = await tapBox(cancel);
  check(`[${view}] contacts: "ביטול" in the side/group question is ≥44×44 at its centre`, cBox.centre && cBox.w >= 44 && cBox.h >= 44, cBox);
  await cancel.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(400);
  let f = await focused(p);
  check(`[${view}] contacts: "ביטול" hands focus back to "מאנשי הקשר בטלפון", not to the top of the page`, /מאנשי הקשר בטלפון/.test(f.text || "") && f.onScreen, f);
  check(`[${view}] contacts: and the question is closed`, (await cancel.count()) === 0, {});

  // Answer it by keyboard: a side, then a group.
  await toggle.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(400);
  await p.getByRole("button", { name: "דנה", exact: false }).first().focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(200);
  await p.getByRole("combobox", { name: "הקבוצה של מי שתבחרו" }).selectOption({ index: 1 });
  await p.waitForTimeout(500);
  f = await focused(p);
  check(`[${view}] contacts: both answered, focus moves into the picker`, !f.body && f.onScreen, f);
  // A phone's address book, exported: 30 people.
  const vcf = Array.from({ length: 30 }, (_, i) => `BEGIN:VCARD\nVERSION:3.0\nFN:איש קשר ${i + 1}\nTEL;TYPE=CELL:05${String(20000000 + i * 137).slice(0, 8)}\nEND:VCARD`).join("\n");
  await p.locator('input[type=file][accept*=".vcf"]').setInputFiles({ name: "contacts.vcf", mimeType: "text/vcard", buffer: Buffer.from(vcf) });
  await p.waitForTimeout(800);
  const line = await p.locator("[data-who-change]").evaluate(el => el.parentElement.textContent);
  check(`[${view}] contacts: the footer says where they will go`, /יתווספו ל/.test(line), line);

  const change = p.locator("[data-who-change]");
  const chBox = await tapBox(change);
  check(`[${view}] contacts: "שינוי" is ≥44×44 at its centre`, chBox.centre && chBox.w >= 44 && chBox.h >= 44, chBox);
  await change.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(400);
  f = await focused(p);
  check(`[${view}] contacts: "שינוי" puts focus on the side already chosen`, /דנה/.test(f.text || "") && f.onScreen, f);
  // The other side, by keyboard.
  await p.keyboard.press("Shift+Tab");
  let f0 = await focused(p);
  if (!/יוסי/.test(f0.text || "")) { await p.keyboard.press("Tab"); await p.keyboard.press("Tab"); f0 = await focused(p); }
  if (!/יוסי/.test(f0.text || "")) await p.getByRole("button", { name: "יוסי", exact: false }).first().focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(500);
  f = await focused(p);
  check(`[${view}] contacts: a side changed there hands focus back to "שינוי", on screen and not under anything`, f.text === "שינוי" && f.onScreen && f.hit, f);
  const line2 = await p.locator("[data-who-change]").evaluate(el => el.parentElement.textContent);
  check(`[${view}] contacts: and the footer now names the other side`, /יוסי/.test(line2), line2);
  // The group changed from there too.
  await change.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(300);
  await p.getByRole("combobox", { name: "הקבוצה של מי שתבחרו" }).selectOption({ index: 2 });
  await p.waitForTimeout(500);
  f = await focused(p);
  check(`[${view}] contacts: a group changed there hands focus back to "שינוי" too`, f.text === "שינוי" && f.onScreen, f);
  check(`[${view}] contacts: no sideways scroll`, (await sideways(p)) === 0, {});
  check(`[${view}] contacts: no page errors`, p.errs.length === 0, p.errs);
  await ctx.close();
});

/* ── cities: the comma rule in a pasted list ─────────────────────────────── */
if (want("cities")) await section("[desk] cities", async () => {
  const seed = { kochav_hashulchan_v1: { events: [baseEvent({ guests: [] })], activeEventId: "e1" } };
  const { ctx, p } = await open("desk", { seed, path: "/events/e1/guests" });
  await p.waitForTimeout(1200);
  await p.getByRole("button", { name: "להדביק רשימה שכבר יש לכם" }).click();
  const lines = [
    "שרה לוי, אילת",              // a lone city that is also a name → a note
    "דוד כהן, אילת לוי",          // Ayelet Levi → a second guest
    "עדי לוי, גבעת עדה",          // a place that opens with "גבעת" → a note
    "נועה בר, חיפה הדר",          // a city inside the item → a note
    "אבא אבן, יוסי מזרחי",        // "אבא אבן" is a name → two guests
    "רונית שמש, אמא של הכלה",     // a description → a note
    "משה דיין, שוהם",             // another city-name, alone → a note
    "תמר גל, שוהם כץ, ליאת רון",  // three names, Shoham in the middle → three guests
    "חנה ארד, מגדל העמק",         // two-word place → a note
  ];
  await p.getByLabel("הדביקו כאן את רשימת השמות").fill(lines.join("\n"));
  await p.waitForTimeout(300);
  const btn = p.getByRole("button", { name: /^בדקו .* לפני ההוספה/ });
  const label = await btn.textContent();
  await btn.click();
  await p.waitForTimeout(500);
  await p.getByRole("button", { name: /^\+ הוסיפו/ }).click();
  await p.waitForTimeout(600);
  const got = await p.evaluate(() => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events[0].guests.map(g => [g.name, g.notes || g.note || ""]));
  const has = (name, note) => got.some(([n, t]) => n === name && (note === undefined || t === note));
  const expect = [
    ["שרה לוי", "אילת"], ["דוד כהן", ""], ["אילת לוי", ""], ["עדי לוי", "גבעת עדה"], ["נועה בר", "חיפה הדר"],
    ["אבא אבן", ""], ["יוסי מזרחי", ""], ["רונית שמש", "אמא של הכלה"], ["משה דיין", "שוהם"],
    ["תמר גל", ""], ["שוהם כץ", ""], ["ליאת רון", ""], ["חנה ארד", "מגדל העמק"],
  ];
  const missing = expect.filter(([n, t]) => !has(n, t));
  check(`[desk] cities: the comma rule reads every line as intended (${expect.length} guests)`, missing.length === 0 && got.length === expect.length, { label, missing, got });
  check(`[desk] cities: no guest named after a place`, !got.some(([n]) => /^(אילת|שוהם|גבעת עדה|חיפה הדר|מגדל העמק)$/.test(n)), got.map(g => g[0]));
  await ctx.close();
});

/* ── othertab: another tab signs a different account in (review 13.12) ─────
 * The window between the other tab writing its session to storage and this
 * tab hearing about it — opened here by writing B's session ourselves, with no
 * cross-tab message. supabase-js takes the token from storage on every
 * request, so before the fix A's edit went out with B's token, the stub
 * (emulating row-level security) refused it, and the toast said the server
 * refuses to save the event. */
if (want("othertab")) await section("[desk] othertab", async () => {
  const mk = (id, email) => ({ id, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
  const UA = mk("uA", "dana@example.com"), UB = mk("uB", "yossi@example.com");
  const y = Math.floor(Date.now() / 1000) + 31_536_000;
  const session = (u, tok) => ({ access_token: tok, refresh_token: "r-" + tok, token_type: "bearer", expires_in: 31_536_000, expires_at: y, user: u });
  const CLOUD = "22222222-2222-4222-8222-222222222222";
  const ev = baseEvent({ cloudId: CLOUD, version: 1, syncedVersion: 1 });
  const writes = [];
  const api = async (r, u) => {
    const path = u.pathname, auth = r.headers()["authorization"] || "";
    if (path.endsWith("/auth/v1/user")) return { body: auth.endsWith(" tok-b") ? UB : UA };
    if (path.includes("/rest/v1/events") && r.method() === "GET" && u.search.includes("user_id")) {
      if (!auth.endsWith(" tok-a")) return { body: [] };           // B sees none of A's rows
      return { body: [{ id: CLOUD, user_id: "uA", name: ev.name, type: ev.type, date: ev.date, version: 1,
        created_at: new Date(ev.createdAt).toISOString(), updated_at: new Date(ev.updatedAt).toISOString(),
        payload: { ...ev, localId: "e1" }, rsvp_token: "tok-r", album_token: "tok-a", invite_token: "tok-i", gift_token: "tok-g", hostess_token: "tok-h", collab_token: "tok-c" }] };
    }
    if (path.includes("/rest/v1/events") && (r.method() === "PATCH" || r.method() === "POST")) {
      writes.push({ method: r.method(), token: auth.split(" ")[1] });
      if (!auth.endsWith(" tok-a")) return { status: 403, body: { code: "42501", message: "new row violates row-level security policy for table \"events\"", details: null, hint: null } };
      let v = 2; try { v = JSON.parse(r.postData()).version ?? 2; } catch { /* default */ }
      return { body: [{ version: v }] };
    }
    return undefined;
  };
  const { ctx, p } = await open("desk", { api, path: "/events/e1/guests", seed: {
    "sb-stub-auth-token": session(UA, "tok-a"),
    "kochav_hashulchan_v1::u_uA": { events: [ev], activeEventId: "e1" },
  } });
  await p.waitForTimeout(2000);
  // The other tab signs B in: its session lands in storage; this tab is not told.
  await p.evaluate((s) => localStorage.setItem("sb-stub-auth-token", JSON.stringify(s)), session(UB, "tok-b"));
  const name = p.getByPlaceholder("שם ושם משפחה").first();
  await name.fill("יוסי כהן");
  await name.press("Enter");
  await p.waitForTimeout(2600);           // past the 1.5 s debounce
  const text = await p.evaluate(() => document.body.innerText);
  check("[desk] othertab: nothing of A's is sent with B's session", !writes.some(w => w.token === "tok-b"), writes);
  check("[desk] othertab: the host is not told the server refuses the event", !/השרת לא מאשר/.test(text), text.match(/השרת[^\n]*/)?.[0]);
  check("[desk] othertab: what is said is that another account came in, in another tab", /בלשונית אחרת בדפדפן הזה נכנסו לחשבון אחר/.test(text), {});
  const kept = await p.evaluate(() => JSON.parse(localStorage.getItem("kochav_hashulchan_v1::u_uA")).events[0]);
  check("[desk] othertab: the edit is kept in A's bucket, still owed to the cloud", kept.guests.some(g => g.name === "יוסי כהן") && kept.version !== kept.syncedVersion, { version: kept.version, synced: kept.syncedVersion });
  // The other tab signs out again and A's session is back: it is sent, as A.
  await p.evaluate((s) => localStorage.setItem("sb-stub-auth-token", JSON.stringify(s)), session(UA, "tok-a"));
  await p.evaluate(() => window.dispatchEvent(new Event("online")));
  await p.waitForTimeout(1500);
  check("[desk] othertab: once A's session is back the edit goes, with A's token", writes.some(w => w.token === "tok-a"), writes);
  await ctx.close();
});

await browser.close();
await stop();
console.log(`\n${fails} failure(s)`);
process.exit(fails);
