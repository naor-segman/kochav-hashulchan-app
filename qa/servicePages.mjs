/* Checklist 87 — the service pages, checked for the things a screenshot cannot
 * show and the other harnesses do not cover.
 *
 * contrastReal / focus / hitAreaFull already walk /services/*, so this does not
 * repeat them. What is left is specific to a marketing page built out of large
 * images and Hebrew sentences full of digits:
 *
 *   1. Every image actually LOADS. A 404 on a landing page is a grey box where
 *      the proof was, and nothing else in the gate opens an <img>.
 *   2. Its declared size matches the file, or the page jumps while it loads.
 *   3. Numbers read in the right order. Bug class 7: in an RTL line whose only
 *      characters between two numbers are neutrals, bidi rule N1 resolves them
 *      RTL and the pair SWAPS — "250 / 300" rendered as "300 / 250" once here.
 *      The DOM is no help; the VISUAL order has to be measured with Range rects.
 *   4. One h1, and headings that do not skip a level.
 *   5. No horizontal scroll at any width a phone actually is.
 *
 * Run: node qa/servicePages.mjs   (expects a build)
 */
import { createRequire } from "node:module";
import { startPreview } from "./lib/preview.mjs";

const require = createRequire("/home/user/kochav-hashulchan-app/");
const { chromium } = require("playwright");

/* APP_PORT / APP_DIST: a worktree has its own ports and may build to another
   directory; the defaults are what this harness always used. */
const PORT = Number(process.env.APP_PORT) || 4341;
const DIST = process.env.APP_DIST || "";
const BASE = `http://127.0.0.1:${PORT}`;
/* /home is in this list even though it is not a service page. The checks here
 * — images load, declared size matches the file, numbers not reversed by bidi,
 * one h1, no skipped level, no h-scroll at eight widths — are exactly what a
 * marketing page built out of screenshots needs, and the home page is built out
 * of the same three screenshots. It was the only marketing page nothing opened
 * an <img> on, which is how it carried a stale 117 and a 1200x720 declaration
 * on a 2400x1520 file. */
/* /pricing is here for the heading check above all: its plan names were plain
 * divs, so the page jumped h1 -> h3 and nothing noticed, because this harness
 * was the thing that checks for that and /pricing was not in its list. */
const ROUTES = ["/home", "/pricing", "/services/seating", "/services/event-site", "/services/planning", "/services/rsvp", "/services/event-day", "/services/gifts"];
const WIDTHS = [320, 360, 390, 414, 768, 1024, 1280, 1440];

const results = [];
const check = (name, pass, detail = "") =>
  results.push({ name, pass: !!pass, detail: String(detail) });

/* startPreview, not a hand-rolled spawn-and-poll. This harness once reported
   `FAIL /pricing: no skipped heading level` against a stale preview left running
   on this port by another checkout: --strictPort killed our own server, the poll
   was answered by the stranger, and 152 checks described a different commit.
   startPreview refuses to run when the port already answers. */
let server = { stop: () => {} };

try {
  const preview = await startPreview(PORT, undefined, DIST ? ["--outDir", DIST] : []);
  server = preview;

  const browser = await chromium.launch({
    executablePath: "/opt/pw-browsers/chromium",
    args: ["--no-proxy-server"],
  });

  for (const route of ROUTES) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(BASE + route, { waitUntil: "networkidle" });

    // Everything is loading="lazy" — walk the page so they all fetch.
    await page.addStyleTag({ content: "html{scroll-behavior:auto !important}" });
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 500) {
        window.scrollTo(0, y);
        await new Promise(r => setTimeout(r, 60));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(1500);

    // 1 + 2 — images load, and the declared box matches the file.
    const imgs = await page.$$eval("img", els => els.map(el => ({
      src: el.getAttribute("src"),
      alt: el.getAttribute("alt") || "",
      declaredW: Number(el.getAttribute("width")) || 0,
      declaredH: Number(el.getAttribute("height")) || 0,
      naturalW: el.naturalWidth,
      naturalH: el.naturalHeight,
      complete: el.complete,
      /* Inside a role="img" whose aria-label already says the whole picture
         (the home page's WhatsApp mock, 6.10), the children are presentational
         and alt="" is the correct value — a second description would be read
         twice. Likewise inside aria-hidden (the home page's event-type photos,
         whose card text already names them): no one is told about it at all. */
      described: (el.closest('[role="img"]')?.getAttribute("aria-label") || "").trim().length > 10
        || !!el.closest('[aria-hidden="true"]'),
      /* Mika's face beside her name (196, 30.12): a small icon built into the
         page, alt="" on purpose, drawn at a third of its size for sharp
         screens. It failed here on /home and /pricing from the day it landed. */
      icon: el.src.startsWith("data:") && el.getAttribute("alt") === "" && el.width <= 64,
    })));
    /* Only where a page is BUILT out of screenshots. The check exists because a
       404 on a landing page is a grey box where the proof was — but /pricing is
       a table and a word list, and demanding an image of it is the check being
       wrong rather than the page. Everything below still runs on whatever
       images a page does have. */
    if (route !== "/pricing") {
      check(`${route}: has images`, imgs.length > 0, `${imgs.length}`);
    }
    for (const im of imgs) {
      check(`${route}: loaded ${im.src}`,
        im.complete && im.naturalW > 0, `natural ${im.naturalW}x${im.naturalH}`);
      if (!im.described && !im.icon) check(`${route}: alt on ${im.src}`, im.alt.trim().length > 10, im.alt);
      if (im.declaredW && im.declaredH) {
        check(`${route}: declared size matches ${im.src}`,
          im.icon
            ? im.naturalW >= im.declaredW && im.naturalW * im.declaredH === im.naturalH * im.declaredW
            : im.declaredW === im.naturalW && im.declaredH === im.naturalH,
          `declared ${im.declaredW}x${im.declaredH}, file ${im.naturalW}x${im.naturalH}`);
      }
    }

    /* 3 — bidi. For every text line that holds two numbers, measure where each
     * one is actually PAINTED and require that the first in the source is the
     * first read in RTL, i.e. further to the RIGHT. Range rects, not the DOM. */
    const bidi = await page.evaluate(() => {
      const out = [];
      /* Per ELEMENT, not per text node.
       *
       * The first version walked text nodes and compared the numbers inside
       * each one — and it passed a deliberate mutation, which is how the hole
       * was found. In JSX `{a} / {b}` is THREE children, so React renders three
       * separate text nodes: "250", " / ", "300". A per-node check never
       * compares them to each other, and that is the EXACT shape that produced
       * the "300 / 250" bug this project already shipped once. The one shape
       * the check most needed to catch was the one it could not see.
       *
       * Collecting every number under one element, in source order, catches
       * both shapes. */
      for (const el of document.querySelectorAll("*")) {
        const kids = [...el.childNodes];
        if (!kids.some(n => n.nodeType === 3)) continue;
        if (getComputedStyle(el).direction !== "rtl") continue;

        const found = [];
        for (const n of kids) {
          if (n.nodeType !== 3 || !n.nodeValue) continue;
          /* One number is ONE match, thousands separator included.
           *
           * This was /\d+/g and it reported a failure on "₪1,000" — the comma
           * split it into "1" and "000", and inside a single number the digits
           * run LTR, so "1" is painted to the LEFT of "000" and the RTL rule
           * below fired on a line that was rendering perfectly. The check was
           * wrong, not the page. Requiring the match to END in a digit keeps a
           * trailing full stop out of it, and "/" is deliberately not in the
           * class, so "250/300" — the shape that actually reverses, measured
           * 10.9 — is still two separate numbers. ":" is in it for the same
           * reason as ",": bidi W2/W4 make EN-CS-EN one number run, so "19:00"
           * paints LTR as a unit and splitting it would fire on every time on
           * the site. "3: 12" is still two, because the class holds no space. */
          for (const m of n.nodeValue.matchAll(/\d[\d,.:]*\d|\d/g)) {
            const r = document.createRange();
            r.setStart(n, m.index);
            r.setEnd(n, m.index + m[0].length);
            const box = r.getBoundingClientRect();
            if (box.width > 0) found.push({ n: m[0], x: box.x, y: Math.round(box.y) });
          }
        }
        for (let i = 1; i < found.length; i++) {
          // Same visual line only — a wrap legitimately puts the next number
          // further right on the row below.
          if (found[i].y !== found[i - 1].y) continue;
          // RTL: what comes FIRST in the source is painted further RIGHT.
          if (found[i].x > found[i - 1].x) {
            out.push({
              text: el.textContent.trim().slice(0, 80),
              a: found[i - 1].n, b: found[i].n,
            });
          }
        }
      }
      return out;
    });
    check(`${route}: numbers not reversed by bidi`, bidi.length === 0,
      bidi.map(b => `"${b.text}" → ${b.a} before ${b.b}`).join(" | "));

    // 4 — heading structure.
    const heads = await page.$$eval("h1,h2,h3,h4", els =>
      els.map(el => ({ level: Number(el.tagName[1]), text: el.textContent.trim().slice(0, 40) })));
    check(`${route}: exactly one h1`,
      heads.filter(h => h.level === 1).length === 1,
      heads.filter(h => h.level === 1).map(h => h.text).join(" | "));
    let skipped = null;
    for (let i = 1; i < heads.length; i++) {
      if (heads[i].level > heads[i - 1].level + 1) skipped = `${heads[i - 1].level}→${heads[i].level} at "${heads[i].text}"`;
    }
    check(`${route}: no skipped heading level`, !skipped, skipped || "");

    // 5 — horizontal scroll. scrollWidth lies; scroll and read scrollX back.
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(250);
      const x = await page.evaluate(() => {
        window.scrollTo({ left: -1e5, behavior: "instant" });
        const v = window.scrollX;
        window.scrollTo(0, 0);
        return v;
      });
      check(`${route}: no h-scroll @${w}`, x === 0, `scrollX=${x}`);
    }

    await page.close();
  }

  await browser.close();
} catch (e) {
  check("harness ran", false, e.message);
} finally {
  server.stop();
}

const failed = results.filter(r => !r.pass);
for (const r of failed) console.log(`FAIL  ${r.name}   [${r.detail}]`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
