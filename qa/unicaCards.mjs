/* 175 — the Unica cards on the host's screens, in a real browser at iPhone 13
 * and 1440×900, on a real build.
 *
 *   npm run build && node qa/unicaCards.mjs [--outDir <built dist>] [--port N]
 *
 * Reads everything back out of the page: which card is on screen (and that it
 * is the only one), that its photo actually loaded, the 44px targets, the
 * contrast of every line against the card's own ground, no sideways scroll,
 * that "לא עכשיו" lands in localStorage and survives a reload, and that the
 * host's other screens and the guest pages carry no card at all.
 * Exit 1 on any failure.
 */
import { createRequire } from "node:module";
import { startPreview } from "./lib/preview.mjs";

const req = createRequire(new URL("../", import.meta.url).pathname);
const { chromium, devices } = req("playwright");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg("--port", 5353));
const OUT_DIR = arg("--outDir", null);

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? "  " + JSON.stringify(detail) : ""}`);
};

const TOURS = ["start", "dashboard", "hub", "guests", "seating", "setup", "tables", "constraints", "rsvps", "collab",
  "tasks", "costs", "quotes", "vendors", "announce", "site", "share", "messages", "entrance", "nametags", "album", "floorplan", "account"];
// The event's date as LOCAL calendar parts, n days from today (bug class 2).
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const state = ({ date, vendors }) => JSON.stringify({ activeEventId: "e1", events: [{
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date,
  guests: [{ id: "g1", name: "ישראל ישראלי", count: 2, rsvp: "confirmed" }],
  tables: [{ id: "t1", name: "שולחן 1", capacity: 10, shape: "round" }], seating: {}, constraints: [], vendors,
}] });
const V_HALL = { id: "v1", name: "אולמי הגן", category: "venue", status: "quoted", price: "40000" };
const V_PHOTO = { id: "v2", name: "סטודיו אור", category: "photographer", status: "quoted", price: "9000" };

const VIEWS = { phone: { ...devices["iPhone 13"] }, desktop: { viewport: { width: 1440, height: 900 } } };
const { base, stop } = await startPreview(PORT, process.cwd(), OUT_DIR ? ["--outDir", OUT_DIR] : []);
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });

async function open(view, seed, { unseen = [] } = {}) {
  const c = await browser.newContext({ ...VIEWS[view], locale: "he-IL", serviceWorkers: "block", timezoneId: "Asia/Jerusalem" });
  await c.addInitScript(({ s, TOURS, unseen }) => {
    if (sessionStorage.getItem("__seeded")) return;
    sessionStorage.setItem("__seeded", "1");
    localStorage.setItem("kochav_hashulchan_v1", s);
    localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem("kochav_tour_v1", JSON.stringify(Object.fromEntries(TOURS.filter(k => !unseen.includes(k)).map(k => [k, 1]))));
  }, { s: seed, TOURS, unseen });
  return { c, p: await c.newPage() };
}
async function go(p, path) {
  await p.goto(base + path, { waitUntil: "load" });
  await p.waitForSelector("h1", { timeout: 30000 });
  await p.waitForTimeout(700);
}
const cards = (p) => p.evaluate(() => [...document.querySelectorAll("[data-unica-card]")].map(el => el.getAttribute("data-unica-card")));
const sideways = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: "instant" }); return x; });

/** The card measured: photo loaded, 44px targets, contrast on the card's own ground. */
async function measure(p) {
  await p.evaluate(() => document.querySelector("[data-unica-card]")?.scrollIntoView({ block: "center", behavior: "instant" }));
  await p.waitForFunction(() => { const i = document.querySelector("[data-unica-card] img"); return !i || (i.complete && i.naturalWidth > 0); }, null, { timeout: 10000 }).catch(() => {});
  return p.evaluate(() => {
    const card = document.querySelector("[data-unica-card]");
    const rgb = (s) => s.match(/[\d.]+/g).slice(0, 4).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    // The ground an element actually sits on: the nearest ancestor with a fill.
    const ground = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] > 0) return c; } return [255, 255, 255]; };
    const ratio = (el) => { const a = lum(rgb(getComputedStyle(el).color)), b = lum(ground(el)); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100; };
    const img = card.querySelector("img");
    const texts = [...card.querySelectorAll("p, h2, h3, h4, a, button")].map(el => ({ t: el.textContent.trim().slice(0, 24), r: ratio(el) }));
    const targets = [...card.querySelectorAll("a, button")].map(el => { const r = el.getBoundingClientRect(); return { t: el.textContent.trim().slice(0, 16), h: Math.round(r.height), w: Math.round(r.width) }; });
    const cr = card.getBoundingClientRect();
    return {
      photo: img ? { ok: img.complete && img.naturalWidth > 0, w: img.naturalWidth, src: img.getAttribute("src") } : null,
      minContrast: Math.min(...texts.map(x => x.r)), texts,
      smallTargets: targets.filter(x => x.h < 44 || x.w < 24), targets,
      inside: cr.left >= -1 && cr.right <= window.innerWidth + 1,
      who: /Unica — החברה שמאחורי Unica Plan/.test(card.textContent),
      transliterated: /יוניקה/.test(card.textContent),
      links: [...card.querySelectorAll("a")].map(a => ({ href: a.href, target: a.target, rel: a.rel })),
    };
  });
}

try {
  for (const view of Object.keys(VIEWS)) {
    // ── Hub, suppliers started, two months out: the planning card ──
    {
      const { c, p } = await open(view, state({ date: inDays(60), vendors: [V_HALL] }));
      await go(p, "/events/e1");
      check(`[${view}] hub 60 days out, a supplier in: exactly one card, "planning"`, JSON.stringify(await cards(p)) === '["planning"]', await cards(p));
      const m = await measure(p);
      check(`[${view}] hub card: the photo loaded`, m.photo?.ok, m.photo);
      check(`[${view}] hub card: every line ≥ 4.5:1 on its own ground`, m.minContrast >= 4.5, m.texts);
      check(`[${view}] hub card: every target ≥ 44px tall`, m.smallTargets.length === 0, m.targets);
      check(`[${view}] hub card: inside the viewport, says who Unica is, never "יוניקה"`, m.inside && m.who && !m.transliterated, m);
      check(`[${view}] hub card: links open in a new tab, noopener`, m.links.every(l => l.target === "_blank" && /noopener/.test(l.rel)) && m.links[0]?.href.startsWith("https://unica-events.co.il"), m.links);
      check(`[${view}] hub: no sideways scroll`, (await sideways(p)) === 0);
      // "לא עכשיו" → gone, in the store, and still gone after a reload.
      await p.click("[data-unica-card] button");
      await p.waitForTimeout(300);
      const stored = await p.evaluate(() => JSON.parse(localStorage.getItem("kochav_unica_cards_v1") || "{}"));
      const today = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
      check(`[${view}] "לא עכשיו": the card leaves, and the store holds e1.planning = today`, (await cards(p)).length === 0 && stored?.e1?.planning === today, stored);
      await p.reload({ waitUntil: "load" }); await p.waitForSelector("h1"); await p.waitForTimeout(700);
      check(`[${view}] "לא עכשיו" survives a reload`, (await cards(p)).length === 0, await cards(p));
      await c.close();
    }
    // ── Hub on a first visit (tour not yet seen): no card ──
    {
      const { c, p } = await open(view, state({ date: inDays(60), vendors: [V_HALL] }), { unseen: ["hub"] });
      await go(p, "/events/e1");
      check(`[${view}] hub before its tour: no card`, (await cards(p)).length === 0, await cards(p));
      await c.close();
    }
    // ── Hub, no supplier yet: no card ──
    {
      const { c, p } = await open(view, state({ date: inDays(60), vendors: [] }));
      await go(p, "/events/e1");
      check(`[${view}] hub with no supplier: no card`, (await cards(p)).length === 0, await cards(p));
      await c.close();
    }
    // ── Hub in the last week: weekBefore, WhatsApp with the date ──
    {
      const { c, p } = await open(view, state({ date: inDays(4), vendors: [] }));
      await go(p, "/events/e1");
      check(`[${view}] hub 4 days out: exactly one card, "weekBefore"`, JSON.stringify(await cards(p)) === '["weekBefore"]', await cards(p));
      const m = await measure(p);
      const wa = m.links.find(l => l.href.startsWith("https://wa.me/"));
      const text = wa ? new URL(wa.href).searchParams.get("text") : "";
      const [, , d] = inDays(4).split("-").map(Number);
      check(`[${view}] week card: WhatsApp first, with the event's day written`, m.links[0]?.href === wa?.href && text.includes(`ב-${d} ב`), text);
      check(`[${view}] week card: contrast, 44px, photo`, m.minContrast >= 4.5 && m.smallTargets.length === 0 && m.photo?.ok, { c: m.minContrast, s: m.smallTargets, p: m.photo });
      check(`[${view}] hub (week): no sideways scroll`, (await sideways(p)) === 0);
      await c.close();
    }
    // ── Quotes tab with a photography offer: the card is filed under "צילום" ──
    {
      const { c, p } = await open(view, state({ date: inDays(90), vendors: [V_HALL, V_PHOTO] }));
      await go(p, "/events/e1/quotes");
      const where = await p.evaluate(() => {
        const card = document.querySelector("[data-unica-card]");
        const sec = card?.closest("section[aria-label]");
        return { n: document.querySelectorAll("[data-unica-card]").length, moment: card?.getAttribute("data-unica-card"),
          section: sec?.getAttribute("aria-label"), heading: card?.querySelector("h2,h3,h4,h5")?.tagName };
      });
      check(`[${view}] quotes: one "vendors" card, inside the צילום group, as an h4`, where.n === 1 && where.moment === "vendors" && where.section === "צילום" && where.heading === "H4", where);
      const m = await measure(p);
      check(`[${view}] quotes card: site + Instagram`, m.links.length === 2 && m.links[0].href.startsWith("https://unica-events.co.il") && /instagram\.com\/Unica\.events_/.test(m.links[1].href), m.links);
      check(`[${view}] quotes card: contrast, 44px, photo, inside`, m.minContrast >= 4.5 && m.smallTargets.length === 0 && m.photo?.ok && m.inside, { c: m.minContrast, s: m.smallTargets, p: m.photo });
      check(`[${view}] quotes: no sideways scroll`, (await sideways(p)) === 0);
      await c.close();
    }
    // ── Quotes tab without photography: after the groups; closed tab: none ──
    {
      const { c, p } = await open(view, state({ date: inDays(90), vendors: [V_HALL] }));
      await go(p, "/events/e1/quotes");
      const w = await p.evaluate(() => { const card = document.querySelector("[data-unica-card]"); return { n: document.querySelectorAll("[data-unica-card]").length, inGroup: !!card?.closest("section[aria-label]"), h: card?.querySelector("h2,h3,h4")?.tagName }; });
      check(`[${view}] quotes with no photography: one card, after the groups, as an h2`, w.n === 1 && !w.inGroup && w.h === "H2", w);
      await go(p, "/events/e1/vendors");
      check(`[${view}] the closed-suppliers tab: no card`, (await cards(p)).length === 0, await cards(p));
      for (const s of ["guests", "tables", "tasks", "costs", "setup"]) {
        await go(p, `/events/e1/${s}`);
        const n = (await cards(p)).length;
        if (n) check(`[${view}] /${s}: no card`, false, n);
      }
      check(`[${view}] guests, tables, tasks, costs, setup: no card on any`, true);
      await c.close();
    }
    // ── Guest pages: never (they cannot load an event here; nothing to show either way) ──
    {
      const { c, p } = await open(view, state({ date: inDays(4), vendors: [] }));
      for (const path of ["/rsvp/tok123", "/invite/tok123", "/invitation/tok123", "/card/tok123"]) {
        await p.goto(base + path, { waitUntil: "load" });
        await p.waitForTimeout(1500);
        const r = await p.evaluate(() => ({ card: !!document.querySelector("[data-unica-card]"), who: /החברה שמאחורי/.test(document.body.innerText) }));
        check(`[${view}] ${path}: no Unica card`, !r.card && !r.who, r);
      }
      await c.close();
    }
  }
} finally {
  await browser.close();
  await stop();
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
