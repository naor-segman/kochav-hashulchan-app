/* 173 / 174 — three portrait phone pictures the service pages were missing.
 *
 *   contacts.jpg    the host choosing guests from the phone's contacts (152),
 *                   one contact at a time — advantage 2 of the three (174).
 *   invitation.jpg  the invitation a guest opens from WhatsApp.
 *   site-guest.jpg  the event site as a guest scrolls it: schedule, Waze,
 *                   shuttles.
 *
 * Nothing here is drawn or doctored. The guest pictures are the REAL guest
 * pages at their sample token (/invitation/sample, /invite/sample) — the same
 * pages /sample-invitation shows in its phone, answered from
 * data/sampleEvent.js by utils/publicTokens.js. The contacts picture is the
 * real picker reading a real .vcf export, built below from invented names,
 * through the same file input a host uses — the same kind of seed as the
 * seeded wedding every other frame shows.
 *
 * Portrait, 390×720 CSS px at 2x (780×1440), the size the page declares for
 * them. Each frame names words it must contain, so an empty or broken screen
 * fails the run instead of becoming a marketing image.
 *
 * What it does NOT capture, and why: the AI reading a venue map (158). That
 * needs a signed-in account and the live AI function; a local build has
 * neither, and a frame with a made-up AI answer would be a picture of a mock.
 *
 * Run: npx vite build && node qa/marketingShotsPortrait.mjs
 *   SHOTS_PORT (default 5843) · SHOTS_DIST (default dist)
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { startPreview } from "./lib/preview.mjs";
import { staleBrand } from "./lib/staleBrand.mjs";
import { COMPANY } from "../src/data/company.js";

import { waitForMount, assertSeedHeld } from './lib/seed.mjs';
const require = createRequire("/home/user/kochav-hashulchan-app/");
const { chromium } = require("playwright");

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const PORT = Number(process.env.SHOTS_PORT) || 5843;
const DIST = process.env.SHOTS_DIST || "dist";
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = `${ROOT}/public/shots`;
const ORIGIN = COMPANY.site;
const W = 390, H = 720;

function jpegSize(path) {
  const b = readFileSync(path);
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return { w: 0, h: 0 };
}

/* The contacts export. Invented people with patterned numbers (05X-…),
   in the shape an iPhone writes: vCard 3.0, N + FN, item1.TEL groups. */
const PEOPLE = ["מיכל אברהם", "אורי כהן", "דנה לוי", "יוסי מזרחי", "שירה פרץ", "עומר ביטון",
  "נועה גבאי", "איתי דהן", "תמר שפירא", "גיא הררי", "יעל סגל", "רון אזולאי",
  "הילה רוזן", "אסף נחמיאס", "רותם אוחיון", "ניר פרידמן", "מאיה אשכנזי", "טל ברקוביץ"];
const VCF = PEOPLE.map((name, i) => {
  const [first, last] = name.split(" ");
  return ["BEGIN:VCARD", "VERSION:3.0", `N:${last};${first};;;`, `FN:${name}`,
    `item1.TEL;type=CELL:05${i % 9}-${String(2345678 + i * 10101).slice(0, 7)}`,
    "END:VCARD"].join("\r\n");
}).join("\r\n") + "\r\n";

const EVENT = {
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01",
  brideName: "דנה", groomName: "יוסי", venue: "אולמי הגן", startTime: "19:00",
  guests: [{ id: "g1", name: "דנה לוי", side: "bride", group: "משפחה", count: 2, phone: "052-2365880", rsvp: "confirmed" }],
  tables: [], seating: {}, constraints: [],
};

const FRAMES = [
  { name: "invitation", path: "/invitation/sample", expect: ["אנחנו מתחתנים", "אישור הגעה"] },
  { name: "site-guest", path: "/invite/sample", anchor: "לוז האירוע", expect: ["לוז האירוע", "Waze"] },
  { name: "contacts", path: "/events/e1/guests", contacts: true, expect: ["אנשי קשר", "לבחור בהחלקה"] },
];

let server = { stop: () => {} };
try {
  server = await startPreview(PORT, ROOT, ["--outDir", DIST]);
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });
  const ctx = await browser.newContext({ viewport: { width: W, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  /* Served under the real origin, as in marketingShotsPhone.mjs, so any URL
     printed on screen is the production one. */
  await ctx.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === ORIGIN) {
      const res = await ctx.request.fetch(BASE + url.pathname + url.search, {
        method: route.request().method(), headers: route.request().headers(),
        data: route.request().postDataBuffer() ?? undefined,
      });
      return route.fulfill({ response: res });
    }
    return route.continue();
  });

  await page.goto(ORIGIN + "/app", { waitUntil: "domcontentloaded" });
  // Seeded after the app has mounted, and read back (qa/lib/seed.mjs, sweep 13.12).
  await waitForMount(page);
  await page.evaluate(e => localStorage.setItem("kochav_hashulchan_v1", JSON.stringify({ events: [e], activeEventId: "e1" })), EVENT);
  await assertSeedHeld(page);
  await page.evaluate(() => sessionStorage.setItem("save_nudge_dismissed", "1"));
  const vcfPath = `${tmpdir()}/shots-contacts-${process.pid}.vcf`;
  writeFileSync(vcfPath, VCF);
  mkdirSync(OUT, { recursive: true });

  for (const f of FRAMES) {
    await page.goto(ORIGIN + f.path, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1800);
    let anchorText = f.anchor;

    if (f.contacts) {
      await page.getByRole("button", { name: "לבחור מאנשי הקשר בטלפון" }).click();
      await page.waitForTimeout(500);
      await page.setInputFiles('input[aria-label="קובץ אנשי קשר (vcf)"]', vcfPath);
      await page.waitForTimeout(900);
      await page.getByRole("button", { name: "לבחור בהחלקה" }).click();
      await page.waitForTimeout(700);
      anchorText = `${PEOPLE.length} אנשי קשר`;
    }

    await page.addStyleTag({ content: 'a[aria-label*="וואטסאפ"],button[aria-label*="וואטסאפ"],a[href*="wa.me"][class*="float"],[class*="supportFab"],[class*="fab"]{display:none !important}' });
    let y = 0;
    if (anchorText) {
      y = await page.evaluate((text) => {
        const hits = [...document.querySelectorAll("*")]
          .filter(n => n.textContent.trim().startsWith(text)).filter(n => n.getClientRects().length);
        if (!hits.length) return -1;
        const depth = n => { let d = 0; while ((n = n.parentElement)) d++; return d; };
        const el = hits.reduce((a, b) => (depth(b) > depth(a) ? b : a));
        document.documentElement.style.scrollBehavior = "auto";
        window.scrollTo(0, 400);
        let stuck = 0;
        for (const n of document.querySelectorAll("body *")) {
          const cs = getComputedStyle(n);
          if (cs.position !== "sticky" && cs.position !== "fixed") continue;
          const r = n.getBoundingClientRect();
          if (r.top <= 1 && r.height > 0 && r.height < 200 && r.width > 300) stuck = Math.max(stuck, r.bottom);
        }
        window.scrollTo(0, 0);
        return Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY - stuck) - 16);
      }, anchorText);
      if (y < 0) { console.log(`ANCHOR-MISSING  ${f.name}: "${anchorText}"`); process.exitCode = 1; y = 0; }
    }
    const docH = await page.evaluate(() => document.documentElement.scrollHeight);
    y = Math.max(0, Math.min(y, docH - H));
    await page.evaluate(yy => { document.documentElement.style.scrollBehavior = "auto"; window.scrollTo(0, yy); }, y);
    await page.waitForTimeout(700);
    const file = `${OUT}/${f.name}.jpg`;
    await page.screenshot({ path: file, type: "jpeg", quality: 86, fullPage: true, clip: { x: 0, y, width: W, height: H } });

    const text = await page.evaluate(() => document.body.innerText);
    const stale = staleBrand(text);
    const missing = f.expect.filter(t => !text.includes(t));
    const size = jpegSize(file);
    const bad = size.w !== W * 2 || size.h !== H * 2;
    const flag = stale ? `STALE-BRAND (${stale})` : bad ? "WRONG-SIZE" : missing.length ? "EMPTY-FRAME" : "ok";
    console.log(`${flag}  ${f.name}.jpg  (y=${y}, ${size.w}x${size.h}${missing.length ? ` — missing ${JSON.stringify(missing)}` : ""})`);
    if (flag !== "ok") process.exitCode = 1;
  }
  await browser.close();
} finally {
  server.stop();
}
