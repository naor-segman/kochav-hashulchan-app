/**
 * The purchase page (WORKPLAN 41), in a real browser: reached from /pricing
 * with no account, details and terms before the button, nothing typed leaves
 * the page while payment is closed, and it fits every width.
 *
 * Run: npm run build && node qa/checkoutUi.mjs [screenshots dir]
 */
import { createRequire } from "node:module";
import { startPreview } from "./lib/preview.mjs";
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const { chromium } = createRequire(ROOT + "/")("playwright");
const SHOTS = process.argv[2];
const { base, stop } = await startPreview(4793);
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });
let fails = 0;
const ok = (c, name, more = "") => { if (!c) fails++; console.log(`  ${c ? "ok  " : "FAIL"} ${name}${c ? "" : `  ${more}`}`); };

/* Text contrast against the nearest opaque background behind it. */
const contrast = () => {
  const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; })
    .reduce((t, v, i) => t + v * [.2126, .7152, .0722][i], 0);
  const bad = [];
  for (const e of document.querySelectorAll("main *")) {
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || !e.getClientRects().length) continue;
    let g = e, c;
    while (g && !(c = rgb(getComputedStyle(g).backgroundColor), c.length && (c[3] ?? 1) === 1)) g = g.parentElement;
    const [x, y] = [lum(rgb(getComputedStyle(e).color)), lum(c?.length ? c : [255, 255, 255])];
    const ratio = (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
    if (ratio < 4.5) bad.push(`${e.textContent.trim().slice(0, 30)} ${ratio.toFixed(2)}`);
  }
  return bad;
};

async function run(width, touch) {
  const ctx = await b.newContext({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch, deviceScaleFactor: SHOTS ? 2 : 1, locale: "he-IL" });
  const p = await ctx.newPage();
  const errs = [], sent = [];
  p.on("pageerror", e => errs.push(e.message));
  p.on("request", r => sent.push(r.url() + (r.postData() ?? "")));
  const t = (n) => `@${width} ${n}`;
  const shot = async (n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/checkout-${width}-${n}.png`, fullPage: true }); };

  await p.goto(base + "/pricing", { waitUntil: "domcontentloaded" });
  const essentials = p.getByRole("button", { name: /רק החיוניות|רק חיוניות|דחייה|לא תודה|סירוב/ });
  if (await essentials.count()) await essentials.first().click();
  const cta = p.getByRole("link", { name: /בחירת חבילה/ }).first();
  const price = (await cta.textContent()).split("·")[1].trim();
  await cta.click();
  await p.getByRole("heading", { name: "פרטי הרכישה" }).waitFor();
  ok(/\/checkout\?pkg=auto&count=300$/.test(p.url()), t("the card on /pricing opens the purchase page"), p.url());
  ok((await p.locator("dl").textContent()).includes(price), t("at the price the card showed"), price);
  ok((await p.title()).startsWith("פרטי הרכישה"), t("the tab names the page"), await p.title());
  ok(await p.evaluate(() => window.scrollY) === 0, t("it opens at the top"));
  // Before any screenshot: a full-page one turns (pointer: coarse) off.
  if (touch) {
    ok(await p.evaluate(() => matchMedia("(pointer: coarse)").matches), t("measured as a touch screen"));
    const small = await p.evaluate(() => [...document.querySelectorAll("main a, main button, main select, main input:not([type=radio]):not([type=checkbox]), main label:has(input)")].filter(e => {
      const r = e.getBoundingClientRect(), a = getComputedStyle(e, "::after");
      return Math.max(r.height, parseFloat(a.height) || 0) < 43.5;
    }).map(e => `${e.textContent.trim().slice(0, 25)} ${Math.round(e.getBoundingClientRect().height)}/${getComputedStyle(e, "::after").height}/${matchMedia("(pointer: coarse)").matches}`));
    ok(small.length === 0, t("everything tappable is 44px tall"), small.join(" | "));
  }
  await shot("open");

  const noSide = async (when) => {
    await p.evaluate(() => window.scrollTo({ left: -1e5, behavior: "instant" }));
    ok(await p.evaluate(() => window.scrollX) === 0, t(`no sideways scroll — ${when}`));
  };
  await noSide("open");

  await p.getByRole("button", { name: /המשך לתשלום/ }).click();
  ok(await p.evaluate(() => document.activeElement.autocomplete) === "name", t("empty: focus goes to the name"));
  ok(await p.locator("form p[id$=-err]").count() === 4, t("empty: four messages"), String(await p.locator("form p[id$=-err]").count()));
  await noSide("with the errors");
  const low = await p.evaluate(contrast);
  ok(low.length === 0, t("all text 4.5:1 or more, errors included"), low.join(" | "));
  await shot("errors");

  await p.getByLabel("שם מלא").fill("דנה לוי");
  await p.getByLabel("טלפון", { exact: true }).fill("050-7654321");
  await p.getByLabel("אימייל").fill("dana.check@example.com");
  await p.getByRole("checkbox").check();
  await p.getByRole("button", { name: /המשך לתשלום/ }).click();
  ok(/לא חויבתם, והפרטים לא נשמרו/.test(await p.locator("form [role=status]").textContent()), t("complete: says plainly nobody was charged"));
  const kept = await p.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href + JSON.stringify(history.state) + document.cookie);
  const leaks = ["7654321", "dana.check", "דנה לוי", encodeURIComponent("דנה לוי")].filter(v => kept.includes(v) || sent.some(s => s.includes(v)));
  ok(leaks.length === 0, t("nothing typed was stored, sent or put in the address"), leaks.join());
  await shot("ready");

  await p.getByRole("radio").nth(1).check();
  await p.getByLabel("כמה רשומות יש ברשימה?").selectOption("500");
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.getByRole("heading", { name: "פרטי הרכישה" }).waitFor();
  const sum = await p.locator("dl").textContent();
  ok(sum.includes("עד 500 רשומות") && sum.includes("₪1,009"), t("a refresh keeps the choice"), sum);

  for (const [name, path] of [["תקנון הרכישה", "/terms"], ["מדיניות הביטול", "/refunds"]]) {
    const [tab] = await Promise.all([ctx.waitForEvent("page"), p.locator("form").getByRole("link", { name }).click()]);
    await tab.locator("h1").waitFor();
    ok(new URL(tab.url()).pathname === path, t(`${name} opens in its own tab`), tab.url());
    await tab.close();
  }
  ok(!await p.getByRole("checkbox").isChecked(), t("reading the terms does not tick the box"));
  const foot = await p.locator("footer").textContent();
  ok(/רחובות/.test(foot) && /05\d-?\d{7}/.test(foot), t("the business address and phone are on the page"));
  await p.locator("main").getByRole("link", { name: "פתיחת חשבון חינם" }).click();
  await p.getByRole("heading", { name: "הרשמה" }).waitFor();
  ok(/עד 500 רשומות/.test(await p.getByRole("note").textContent()), t("the free-account link carries the choice on"));
  ok(errs.length === 0, t("no page errors"), errs.join(" | "));
  await ctx.close();
}
try {
  await Promise.all([run(360, true), run(390, true)]);
  await Promise.all([run(820, true), run(1280, false)]);
} catch (e) { fails++; console.log("  FAIL " + e.message); } finally { await b.close(); stop(); }
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
