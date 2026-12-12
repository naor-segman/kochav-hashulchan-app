/**
 * The home page's moving pictures (review 5.10; updated 6.10):
 *   - the "לחיצה אחת" product video is gone — the owner found it unclear
 *     (6.10) and #how is three still steps now, so neither product webm
 *     (~2MB each) may be requested at any width;
 *   - every looping video has a pause control that pauses it (WCAG 2.2.2) —
 *     the hero's loop and the seating film in the laptop (12.10);
 *   - under prefers-reduced-motion nothing moves — no <video> at all;
 *   - on a phone (192 P-09, MP-13) neither loop is shown or fetched: the hero
 *     is the portrait still, and the laptop's desktop film is the phone
 *     capture of the same screen in a phone frame.
 * Run: npm run build && node qa/homeMedia.mjs
 */
import { createRequire } from "node:module";
import { startPreview } from "./lib/preview.mjs";
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const { chromium } = createRequire(ROOT + "/")("playwright");
// DIST=<dir> measures that build; QA_PORT picks the port.
const { base, stop } = await startPreview(Number(process.env.QA_PORT) || 4787, ROOT, process.env.DIST ? ['--outDir', process.env.DIST] : []);
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });
let fails = 0;
const ok = (c, what, d = "") => { if (!c) fails++; console.log(`  ${c ? "ok  " : "FAIL"} ${what}${d ? "  — " + d : ""}`); };
try {
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    const requested = [];
    p.on("request", r => { if (/\.webm|\.mp4/.test(r.url())) requested.push(r.url().split("/").pop()); });
    await p.goto(base + "/home"); await p.waitForTimeout(1500);
    await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } });
    await p.waitForTimeout(800);
    ok(requested.length === 0, "@390 phone: no video is fetched (hero still, phone capture)", requested.join(", ") || "none");
    ok(await p.evaluate(() => document.querySelectorAll("video").length) === 0, "@390 phone: no <video> on the page");
    ok(await p.evaluate(() => !!document.querySelector('main section:first-of-type img[src$="hero-portrait.jpg"]')), "@390 phone: the hero is the portrait still");
    ok(await p.evaluate(() => !!document.querySelector('img[src$="shots-phone/seating.jpg"]')), "@390 phone: the seating part shows the phone capture");
    await ctx.close();
  }
  for (const w of [1280]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
    const p = await ctx.newPage();
    const requested = [];
    p.on("request", r => { if (/\.webm|\.mp4/.test(r.url())) requested.push(r.url().split("/").pop()); });
    await p.goto(base + "/home", { waitUntil: "networkidle" });
    await p.locator("#how").scrollIntoViewIfNeeded(); await p.waitForTimeout(800);
    ok(await p.locator("#how ol li").count() === 3, `@${w} #how is three steps`);
    ok(await p.locator("#how video").count() === 0, `@${w} no video in #how`);
    ok(!requested.some(f => /^product/.test(f)), `@${w} no product video is requested`, requested.join(", "));
    /* Each looping video and its own pause button: the hero's background
       loop, and since 12.10 the seating film in the laptop (owner: "סרטון
       המחשה במקום תמונה"). Each button must pause ITS video. */
    ok(requested.filter(f => /^seating-film\.(webm|mp4)$/.test(f)).length <= 1, `@${w} the seating film is fetched once at most, in one format`, requested.join(", "));
    for (const [label, video, hasButton] of [
      ["עצירת סרטון הרקע", "main section:first-of-type video", "main section:first-of-type"],
      ["עצירת הסרטון", 'main [class*="laptop"] video', 'main [class*="laptop"]'],
    ]) {
      await p.locator(video).first().scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(300);
      const btn = p.locator(`${hasButton} button[aria-label="${label}"]`).first();
      const has = await btn.count();
      ok(has === 1, `@${w} pause control "${label}"`);
      if (!has) continue;
      await btn.click(); await p.waitForTimeout(150);
      const paused = await p.evaluate((sel) => {
        const v = document.querySelector(sel);
        return v ? v.paused : null;
      }, video);
      ok(paused === true, `@${w} "${label}" pauses it`, String(paused));
      ok(await p.locator(`${hasButton} button[aria-label^="הפעלת"]`).count() >= 1, `@${w} and offers to play it again`);
    }
    await ctx.close();
  }
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const p = await ctx.newPage();
  await p.goto(base + "/home", { waitUntil: "networkidle" }); await p.waitForTimeout(500);
  const n = await p.evaluate(() => document.querySelectorAll("video").length);
  ok(n === 0, "reduced motion: no video on the page", String(n));
  await ctx.close();
} finally { await b.close(); await stop(); }
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
