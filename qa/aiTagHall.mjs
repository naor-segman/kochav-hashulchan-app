/* 174 — "✦ AI" on the venue-map button of the tables screen, in a real
 * browser at iPhone 13 and 1440×900.
 *
 *   VITE_SUPABASE_URL=http://127.0.0.1:6399 VITE_SUPABASE_ANON_KEY=stub-anon-key \
 *     npx vite build --outDir <dir>
 *   node qa/aiTagHall.mjs --outDir <dir> [--port N]
 *
 * The map button needs a build WITH Supabase configured — without it the
 * reading has no server and HallDetect renders nothing.
 *
 * Reads back out of the page: the tag is inside the button, on one line with
 * its label (not dropped under it — the bigBtn's `span` rule once made every
 * span a flex column), its colour pair is --accent-text on --accent-bg at
 * 4.5:1 or more against its OWN ground, the button still clears 44px on the
 * phone, and the page does not scroll sideways. Exit 1 on any failure.
 */
import { createRequire } from "node:module";
import { startPreview } from "./lib/preview.mjs";

const req = createRequire(new URL("../", import.meta.url).pathname);
const { chromium, devices } = req("playwright");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg("--port", 5351));
const OUT_DIR = arg("--outDir", null);

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? "  " + JSON.stringify(detail) : ""}`);
};

const TOURS = ["start", "dashboard", "hub", "guests", "seating", "setup", "tables", "constraints", "rsvps", "collab",
  "tasks", "costs", "quotes", "vendors", "announce", "site", "share", "messages", "entrance", "nametags", "album", "floorplan", "account"];
const seed = (tables) => JSON.stringify({ activeEventId: "e1", events: [{
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01",
  guests: [{ id: "g1", name: "ישראל ישראלי", count: 2 }], tables, seating: {}, constraints: [],
}] });

const { base, stop } = await startPreview(PORT, process.cwd(), OUT_DIR ? ["--outDir", OUT_DIR] : []);
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });
try {
  const VIEWS = { phone: { ...devices["iPhone 13"] }, desktop: { viewport: { width: 1440, height: 900 } } };
  for (const [view, opts] of Object.entries(VIEWS)) {
    for (const [label, tables] of [["empty hall", []], ["hall with tables", [{ id: "t1", name: "שולחן 1", capacity: 10, shape: "round" }]]]) {
      const c = await browser.newContext({ ...opts, locale: "he-IL", serviceWorkers: "block", timezoneId: "Asia/Jerusalem" });
      await c.addInitScript(({ s, TOURS }) => {
        if (sessionStorage.getItem("__seeded")) return;
        sessionStorage.setItem("__seeded", "1");
        localStorage.setItem("kochav_hashulchan_v1", s);
        localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
        localStorage.setItem("kochav_tour_v1", JSON.stringify(Object.fromEntries(TOURS.map(k => [k, 1]))));
      }, { s: seed(tables), TOURS });
      const p = await c.newPage();
      await p.goto(base + "/events/e1/tables", { waitUntil: "load" });
      await p.waitForSelector('[data-tour="tables.map"]', { timeout: 30000 });
      await p.waitForTimeout(400);
      const r = await p.evaluate(() => {
        const btn = document.querySelector('[data-tour="tables.map"]');
        const tag = btn?.querySelector("[data-ai-tag]");
        if (!tag) return { tag: false, text: btn?.textContent };
        const lum = (rgb) => {
          const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const cs = getComputedStyle(tag);
        const a = lum(cs.color), b = lum(cs.backgroundColor);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const tr = tag.getBoundingClientRect();
        // The text it follows: the <b> in the big button, the button itself in the quiet one.
        const host = tag.parentElement;
        const range = document.createRange();
        range.selectNodeContents(host.firstChild);
        const lr = range.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        return {
          // A flex item is "blockified" (the quiet button is inline-flex), so
          // the tag's own display says nothing; a column parent is the bug.
          tag: true, text: tag.textContent, display: cs.display, column: /column/.test(getComputedStyle(host).flexDirection) && /flex/.test(getComputedStyle(host).display), ratio: Math.round(ratio * 100) / 100,
          sameLine: Math.abs((tr.top + tr.bottom) / 2 - (lr.top + lr.bottom) / 2) < lr.height,
          // RTL: the tag comes AFTER the label, i.e. to its left.
          after: tr.right <= lr.left + 1,
          btnH: Math.round(br.height),
        };
      });
      check(`[${view}] ${label}: the tag is inside the map button`, r.tag && r.text === "✦ AI", r);
      if (r.tag) {
        check(`[${view}] ${label}: inline, on the label's line, after it`, !r.column && r.display !== "flex" && r.sameLine && r.after, r);
        check(`[${view}] ${label}: --accent-text on --accent-bg ≥ 4.5:1`, r.ratio >= 4.5, r.ratio);
        if (view === "phone") check(`[${view}] ${label}: button ≥ 44px tall`, r.btnH >= 44, r.btnH);
      }
      const x = await p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const v = window.scrollX; window.scrollTo({ left: 0, behavior: "instant" }); return v; });
      check(`[${view}] ${label}: no sideways scroll`, x === 0, x);
      await c.close();
    }
  }
} finally {
  await browser.close();
  await stop();
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
