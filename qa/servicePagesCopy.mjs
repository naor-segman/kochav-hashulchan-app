/* 173 / 174 — the service pages, measured as a reader meets them.
 *
 * The owner's ask (7.12): "יותר נגיש, פחות מלל, יותר תמונות". Each of those is
 * a number, so this harness measures them instead of arguing them:
 *
 *   • WORDS a visitor reads inside <main> — header and footer excluded, alt
 *     text excluded (innerText does not carry it), every token with a letter
 *     or a digit counts as one word.
 *   • PICTURES inside <main> that are actually painted — an <img> with a box,
 *     a <video>. A hidden <source> twin is not a second picture.
 *   • The three advantages (174) are on the home page, in its first screenful
 *     of content after the hero: automatic seating, guests from the phone's
 *     contacts, and where AI works.
 *
 * With --budget it FAILS a service page over WORD_BUDGET words or under
 * MIN_PICTURES pictures, and a home page whose advantages are missing. Run it
 * on main before the change to see it fail (it did: see the commit).
 *
 * With SHOTS_DIR set it also saves a full-page screenshot of every route at
 * 390, 320 and 1440 (deviceScaleFactor 1), named <tag>-<route>-<width>.png.
 *
 * Run: node qa/servicePagesCopy.mjs [--budget]
 *   APP_PORT  preview port (default 5841) · APP_DIST  build dir (default dist)
 *   SHOTS_DIR, SHOTS_TAG  where and under what prefix to save screenshots
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { startPreview } from "./lib/preview.mjs";

const require = createRequire("/home/user/kochav-hashulchan-app/");
const { chromium } = require("playwright");

const PORT = Number(process.env.APP_PORT) || 5841;
const DIST = process.env.APP_DIST || "dist";
const SHOTS_DIR = process.env.SHOTS_DIR || "";
const TAG = process.env.SHOTS_TAG || "page";
const BUDGET = process.argv.includes("--budget");

export const WORD_BUDGET = 300;
export const MIN_PICTURES = 3;

const SERVICE_ROUTES = ["/services/seating", "/services/event-site", "/services/planning",
  "/services/rsvp", "/services/event-day", "/services/gifts"];
const ROUTES = ["/home", ...SERVICE_ROUTES];

const results = [];
const check = (name, pass, detail = "") => results.push({ name, pass: !!pass, detail: String(detail) });
const rows = [];

let server = { stop: () => {} };
try {
  server = await startPreview(PORT, undefined, ["--outDir", DIST]);
  const base = `http://127.0.0.1:${PORT}`;
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });

  for (const route of ROUTES) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(base + route, { waitUntil: "networkidle" });
    await page.addStyleTag({ content: "html{scroll-behavior:auto !important}" });
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 50)); }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(800);

    const m = await page.evaluate(() => {
      const main = document.querySelector("main");
      const text = main ? main.innerText : "";
      const words = text.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
      const painted = el => { const r = el.getBoundingClientRect(); return r.width > 40 && r.height > 40 && getComputedStyle(el).visibility !== "hidden"; };
      const pics = main ? [...main.querySelectorAll("img, video")].filter(painted) : [];
      // Decorative photos (aria-hidden: the home page's event-type cards) are
      // pictures too, but they are not PRODUCT pictures; counted apart.
      const product = pics.filter(el => !el.closest('[aria-hidden="true"]'));
      return { words, pictures: pics.length, productPictures: product.length,
               h2: main ? main.querySelectorAll("h2").length : 0 };
    });

    // The three advantages, up front on the home page (174).
    if (route === "/home") {
      const adv = await page.evaluate(() => {
        const box = document.querySelector("#advantages");
        if (!box) return { found: false };
        const t = box.innerText;
        const heroBottom = document.querySelector("main section")?.getBoundingClientRect().bottom ?? 0;
        const top = box.getBoundingClientRect().top;
        return {
          found: true,
          seating: /הושבה אוטומטית/.test(t),
          contacts: /אנשי הקשר/.test(t),
          ai: /\bAI\b/.test(t),
          // Right after the hero: nothing else in between.
          next: top - heroBottom < 4,
        };
      });
      check("/home: advantages section exists (#advantages)", adv.found);
      if (adv.found) {
        check("/home: advantage 1 — automatic seating", adv.seating);
        check("/home: advantage 2 — guests from the phone's contacts", adv.contacts);
        check("/home: advantage 3 — AI, named", adv.ai);
        check("/home: advantages come right after the hero", adv.next);
      }
    } else if (BUDGET) {
      check(`${route}: ≤ ${WORD_BUDGET} words`, m.words <= WORD_BUDGET, m.words);
      check(`${route}: ≥ ${MIN_PICTURES} product pictures`, m.productPictures >= MIN_PICTURES, m.productPictures);
    }
    rows.push({ route, ...m });

    if (SHOTS_DIR) {
      mkdirSync(SHOTS_DIR, { recursive: true });
      for (const w of [390, 320, 1440]) {
        const ctx = await browser.newContext({
          viewport: { width: w, height: w < 600 ? 844 : 900 }, deviceScaleFactor: 1,
          isMobile: w < 600, hasTouch: w < 600,
        });
        const p = await ctx.newPage();
        await p.goto(base + route, { waitUntil: "networkidle" });
        await p.addStyleTag({ content: "html{scroll-behavior:auto !important}" });
        await p.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 50)); }
          window.scrollTo(0, 0);
        });
        await p.waitForTimeout(900);
        const x = await p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const v = window.scrollX; window.scrollTo(0, 0); return v; });
        check(`${route}: no h-scroll @${w}`, x === 0, `scrollX=${x}`);
        const slug = route.replace(/^\//, "").replace(/\//g, "-");
        await p.screenshot({ path: `${SHOTS_DIR}/${TAG}-${slug}-${w}.png`, fullPage: true });
        await ctx.close();
      }
    }
    await page.close();
  }
  await browser.close();
} catch (e) {
  check("harness ran", false, e.message);
} finally {
  server.stop();
}

console.log("route                    words  pictures(product)  h2");
for (const r of rows) {
  console.log(`${r.route.padEnd(24)} ${String(r.words).padStart(5)}  ${String(r.pictures).padStart(4)} (${r.productPictures})${" ".repeat(10)}${r.h2}`);
}
const failed = results.filter(r => !r.pass);
for (const r of failed) console.log(`FAIL  ${r.name}   [${r.detail}]`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
