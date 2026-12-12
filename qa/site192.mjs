/* 192 — the host editors for the guest pages, on a phone and at 1440.
 *
 * The owner, on his own iPhone: "כל הממשק בטלפון לא כזה נוח". An audit found
 * the problems below and a verifier reproduced each one; this harness measures
 * the real thing in a real Chromium for every fix that is about layout, touch
 * or behaviour in the browser. Each check prints PASS/FAIL with its numbers.
 *
 *   node qa/site192.mjs <dist-dir> <stub-dist-dir> [port]
 *
 * <dist-dir>       a plain build (guest mode, no Supabase)
 * <stub-dist-dir>  a build with VITE_SUPABASE_URL=http://127.0.0.1:6399, so a
 *                  signed-in host can be driven against a stubbed server
 *
 * Run it against the build BEFORE a fix to see it fail; that is the point.
 *
 * Rules this follows (CLAUDE.md): Chromium from /opt/pw-browsers/chromium with
 * --no-proxy-server; sideways overflow via scrollTo({left:-1e5}) then scrollX;
 * tap targets via elementFromPoint; values read back from the DOM.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { startPreview } from "./lib/preview.mjs";

const req = createRequire(new URL("../", import.meta.url).pathname);
const { chromium, devices } = req("playwright");

const [DIST, STUB, PORT0 = "5360"] = process.argv.slice(2);
if (!DIST || !STUB) { console.error("usage: node qa/site192.mjs <dist-dir> <stub-dist-dir> [port]"); process.exit(2); }
const SEED = process.env.SITE192_SEED || "/tmp/claude-0/s/094327049041/scratchpad/audit/seed-rich.json";
const BIG = process.env.SITE192_BIG || "/tmp/claude-0/s/094327049041/scratchpad/audit/seed-big.json";
const RICH = JSON.parse(readFileSync(SEED, "utf8"));

const results = [];
const check = (id, ok, detail) => { results.push({ id, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${detail}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TOURS = ["site","announce","share","nametags","hub","setup","tables","guests","seating","constraints","rsvps","collab","costs","tasks","vendors","quotes","messages","album","entrance","dashboard","app"];
const VIEWS = {
  iphone: { ...devices["iPhone 13"] },
  s360: { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  desk: { viewport: { width: 1440, height: 900 } },
};

const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server"] });
const local = await startPreview(Number(PORT0), undefined, ["--outDir", DIST]);
const stub = await startPreview(Number(PORT0) + 1, undefined, ["--outDir", STUB]);

async function ctx(view, state = RICH) {
  const c = await b.newContext({ ...VIEWS[view], locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" });
  await c.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: "" }));
  await c.addInitScript(([s, keys]) => {
    if (sessionStorage.getItem("s192")) return;
    sessionStorage.setItem("s192", "1");
    localStorage.clear();
    localStorage.setItem("kochav_hashulchan_v1", s);
    localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem("kochav_tour_v1", JSON.stringify(Object.fromEntries(keys.map(k => [k, 1]))));
  }, [JSON.stringify(state), TOURS]);
  return c;
}

/* A signed-in host against the stub build: auth, the events row, PATCHes and
   storage uploads answered here. */
const SUPA = "http://127.0.0.1:6399";
const USER = { id: "u-192", aud: "authenticated", role: "authenticated", email: "h@example.com", app_metadata: {}, user_metadata: {} };
async function signed(view, ev) {
  const c = await b.newContext({ ...VIEWS[view], locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" });
  const patches = [], uploads = [];
  const J = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await c.route(u => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), r => r.fulfill({ status: 204, body: "" }));
  await c.route(SUPA + "/**", async route => {
    const r = route.request(); const path = new URL(r.url()).pathname;
    if (path.endsWith("/auth/v1/user")) return J(route, USER);
    if (path.includes("/auth/v1/token")) return J(route, { access_token: "a", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: USER });
    if (path.includes("/rest/v1/profiles")) { const p = { id: USER.id, email: USER.email, full_name: "מארח", role: "user" }; return J(route, (r.headers()["accept"] || "").includes("vnd.pgrst.object") ? p : [p]); }
    if (path.includes("/storage/v1/object/") && r.method() === "POST") { uploads.push(path); return J(route, { Key: path.split("/object/")[1] }); }
    if (path.includes("/rest/v1/rpc/")) return J(route, null);
    if (path.includes("/rest/v1/events") && r.method() === "GET") {
      return J(route, [{ id: ev.cloudId, user_id: USER.id, name: ev.name, type: ev.type, date: ev.date, venue: ev.venue, version: 1,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(), payload: { ...ev, localId: ev.id },
        rsvp_token: ev.tokens.rsvp, album_token: ev.tokens.album, invite_token: ev.tokens.invite, gift_token: ev.tokens.gift, hostess_token: ev.tokens.hostess, collab_token: ev.tokens.collab }]);
    }
    if (path.includes("/rest/v1/events") && r.method() === "PATCH") { patches.push(r.postData() || ""); return J(route, [{ version: 2 }]); }
    if (r.method() === "GET" && path.includes("/rest/v1/")) return J(route, []);
    return J(route, {});
  });
  await c.addInitScript(([user, ev, keys]) => {
    if (sessionStorage.getItem("s192")) return;
    sessionStorage.setItem("s192", "1");
    localStorage.clear();
    localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "a", refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: Math.floor(Date.now() / 1000) + 31536000, user }));
    localStorage.setItem("kochav_hashulchan_v1::u_" + user.id, JSON.stringify({ events: [ev], activeEventId: ev.id }));
    localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem("kochav_tour_v1", JSON.stringify(Object.fromEntries(keys.map(k => [k, 1]))));
  }, [USER, ev, TOURS]);
  return { c, patches, uploads };
}
const cloudE1 = () => {
  const e = structuredClone(RICH.events.find(x => x.id === "e1"));
  e.cloudId = "0b6f6c1e-1111-4222-8333-444455556666";
  e.tokens = { rsvp: "tok-rsvp-0001", invite: "tok-invite-0001", gift: "tok-gift-0001", hostess: "tok-host-0001", collab: "tok-collab-0001", album: "tok-album-0001" };
  return e;
};

const noSideways = async (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: "instant" }); return x; });
const rect = (loc) => loc.evaluate(el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; });
/** The hit area: how far from the centre a tap still lands on the element. */
const hitReach = (loc) => loc.evaluate(el => {
  const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const on = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
  let w = 0, h = 0;
  while (w < 40 && on(cx - w - 1, cy) && on(cx + w + 1, cy)) w++;
  while (h < 40 && on(cx, cy - h - 1) && on(cx, cy + h + 1)) h++;
  return { w: 2 * w + 1, h: 2 * h + 1 };
});

try {
  // ── A. Site editor on a phone, guest mode ─────────────────────────────────
  {
    const ev = structuredClone(RICH);
    const tiny = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const e1 = ev.events.find(e => e.id === "e1");
    e1.eventSite = { ...(e1.eventSite || {}), gallery: [tiny, tiny, tiny] };
    const c = await ctx("iphone", ev);
    const p = await c.newPage();
    await p.goto(local.base + "/events/e1/site"); await sleep(1800);

    // SI-08 + SI-18: the share gate over the preview button.
    await p.getByRole("button", { name: "העתיקו" }).first().click(); await sleep(400);
    const fabVisible = await p.locator("button[aria-haspopup='dialog']", { hasText: "תצוגה" }).isVisible();
    check("SI-08 the preview button is not over the share gate", !fabVisible, `fab visible under gate: ${fabVisible}`);
    const close = p.getByRole("alertdialog").getByRole("button", { name: "סגירה" });
    const cr = await rect(close), reach = await hitReach(close);
    const mark = await p.evaluate(() => { const d = document.querySelector("[role=alertdialog]"); const svg = [...d.querySelectorAll("div")].find(x => x.querySelector("svg") && !x.querySelector("button") && x.getBoundingClientRect().width <= 44); const r = svg.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; });
    const overlap = !(cr.r <= mark.l || cr.l >= mark.r || cr.b <= mark.t || cr.t >= mark.b);
    check("SI-18 the gate's close is a 44px target clear of the mark", reach.w >= 43 && reach.h >= 43 && !overlap,
      `hit ${reach.w}x${reach.h}, box ${Math.round(cr.w)}x${Math.round(cr.h)}, overlaps mark: ${overlap}`);
    await close.click(); await sleep(300);

    // SI-12: the gallery ✕.
    await p.getByText(/^התמונות \(/).click(); await sleep(300);
    // By its name where it has one (the fix), by its title where it did not.
    const galleryDel = p.locator("[aria-label='הסרת תמונה 1']");
    const gd = (await galleryDel.count()) ? galleryDel : p.locator("button[title='הסרה']").first();
    const gr = await hitReach(gd);
    check("SI-12 the gallery ✕ is a 44px target on touch", gr.w >= 43 && gr.h >= 43, `hit ${gr.w}x${gr.h}`);
    await gd.click(); await sleep(300);
    const undo = await p.getByRole("button", { name: "ביטול" }).count();
    check("SI-12 removing a photo offers an undo", undo === 1, `undo buttons: ${undo}`);

    // SI-05 + SI-11: shuttles.
    await p.getByText(/^ההסעות \(/).click(); await sleep(200);
    await p.getByRole("button", { name: "+ הוסיפו הסעה" }).click(); await sleep(200);
    await p.getByRole("button", { name: "+ הוסיפו הסעה" }).click(); await sleep(300);
    const on = await p.getByRole("button", { name: "הסעות", exact: true }).getAttribute("aria-pressed");
    check("SI-05 adding the first shuttle switches the section on", on === "true", `aria-pressed=${on}`);
    const sh = await p.evaluate(() => {
      const box = document.querySelector("[role=group][aria-label='הסעה 1']");
      if (!box) return null;
      const del = box.querySelector("button[aria-label^='מחקו']").getBoundingClientRect();
      const title = [...box.querySelectorAll("span")].find(s => s.textContent === "הסעה 1").getBoundingClientRect();
      const inputs = [...box.querySelectorAll("input")];
      const firstInput = inputs[0].getBoundingClientRect();
      const unlabeled = inputs.filter(i => !i.labels?.length && !i.getAttribute("aria-label")).length;
      const next = document.querySelector("[role=group][aria-label='הסעה 2']").getBoundingClientRect();
      return { delTop: del.top, titleTop: title.top, firstTop: firstInput.top, unlabeled, gap: next.top - box.getBoundingClientRect().bottom, border: getComputedStyle(box).borderTopWidth };
    });
    check("SI-11 a shuttle is its own block: ✕ in its head, every field labelled",
      !!sh && Math.abs(sh.delTop - sh.titleTop) < 24 && sh.delTop < sh.firstTop && sh.unlabeled === 0 && sh.border !== "0px",
      JSON.stringify(sh));

    // SI-27 + SI-26: publish, then read the messages and the link.
    await p.getByRole("button", { name: "פרסמו אתר ←" }).click(); await sleep(400);
    const msgs = await p.evaluate(() => [...document.querySelectorAll("span")].filter(s => /^(היי! אתם מוזמנים|רק תזכורת קטנה|תודה מכל הלב)/.test(s.textContent))
      .map(s => ({ w: Math.round(s.getBoundingClientRect().width), clipped: s.scrollWidth > s.clientWidth + 1 || s.scrollHeight > s.clientHeight + 1 })));
    check("SI-27 the share messages can be read on a phone", msgs.length === 3 && msgs.every(m => !m.clipped), JSON.stringify(msgs));
    const link = await p.evaluate(() => { const el = document.querySelector("[aria-label='קישור לאתר האירוע']"); return { tag: el.tagName, clipped: el.scrollWidth > el.clientWidth + 1, text: el.textContent.slice(-30) }; });
    check("SI-26 the site link is shown whole", link.tag !== "INPUT" && !link.clipped, JSON.stringify(link));
    check("SI-04 guest mode: the card does not say guests can see the site",
      !(await p.evaluate(() => document.body.innerText.includes("רואים את האתר המלא"))), "");

    const sx = await noSideways(p);
    check("A no sideways scroll on /site at 390", sx === 0, `scrollX ${sx}`);

    // SI-25 + SI-03 in the phone sheet.
    await p.locator("button[aria-haspopup='dialog']", { hasText: "תצוגה" }).click(); await sleep(2500);
    const geo = await p.evaluate(() => {
      const d = document.querySelector("dialog[open]");
      const island = d.querySelector("span[aria-hidden='true'][class*='island']").getBoundingClientRect();
      const frame = d.querySelector("iframe").getBoundingClientRect();
      return { islandBottom: island.bottom, frameTop: frame.top };
    });
    check("SI-25 the page in the preview starts below the island (phone sheet)", geo.frameTop >= geo.islandBottom - 0.5, JSON.stringify(geo));
    const frame = p.frameLocator("dialog[open] iframe");
    await frame.getByRole("link", { name: "אישור הגעה" }).first().click({ force: true }); await sleep(1200);
    const path = await p.evaluate(() => document.querySelector("dialog[open] iframe").contentWindow.location.pathname);
    check("SI-03 a link tapped in the preview does not navigate it (phone)", path === "/events/e1/preview-site", `frame at ${path}`);
    // The note has to be where the host is looking: the verifier found it at
    // y 788 in a 664px window, under the phone, so the tap seemed to do nothing.
    const said = await p.evaluate(() => {
      const n = document.querySelector("dialog[open] [role=status]");
      const r = n.getBoundingClientRect();
      return { text: n.textContent, top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight };
    });
    check("SI-03 the 'links don't open' note is on screen in the phone sheet", /תצוגה בלבד/.test(said.text) && said.top >= 0 && said.bottom <= said.vh, JSON.stringify(said));
    await c.close();
  }

  // ── B. Site editor at 1440 ────────────────────────────────────────────────
  {
    const c = await ctx("desk");
    const p = await c.newPage();
    await p.goto(local.base + "/events/e1/site"); await sleep(2500);
    const geo = await p.evaluate(() => {
      const aside = document.querySelector("aside");
      const island = aside.querySelector("span[aria-hidden='true'][class*='island']").getBoundingClientRect();
      const frame = aside.querySelector("iframe").getBoundingClientRect();
      return { islandBottom: island.bottom, frameTop: frame.top, tabindex: aside.querySelector("iframe").getAttribute("tabindex") };
    });
    check("AV-19 the page in the side preview starts below the island", geo.frameTop >= geo.islandBottom - 0.5, JSON.stringify(geo));
    // AV-20: Tab from the editor's last control does not walk into the frame.
    const walked = await p.evaluate(async () => {
      const main = document.querySelector("aside").previousElementSibling;
      main.querySelectorAll("details").forEach(d => { d.open = true; });
      await new Promise(r => requestAnimationFrame(r));
      const f = [...main.querySelectorAll("button, a[href], input, textarea, select, summary")].filter(e => e.getClientRects().length);
      f.at(-1).focus();
      return (document.activeElement === f.at(-1)) + " " + f.at(-1).outerHTML.slice(0, 60);
    });
    await p.keyboard.press("Tab");
    const where = await p.evaluate(() => {
      const a = document.activeElement;
      const fr = document.querySelector("aside iframe");
      return { active: a.tagName, inFrame: fr.contentDocument.activeElement && fr.contentDocument.activeElement !== fr.contentDocument.body ? fr.contentDocument.activeElement.tagName : null };
    });
    check("AV-20 Tab past the editor does not walk the guest page in the preview", where.active !== "IFRAME" && !where.inFrame, `from ${walked} → ${JSON.stringify(where)}`);
    await p.frameLocator("aside iframe").getByRole("link", { name: "אישור הגעה" }).first().click(); await sleep(1200);
    const path = await p.evaluate(() => document.querySelector("aside iframe").contentWindow.location.pathname);
    const note = await p.evaluate(() => document.querySelector("aside [role=status]")?.textContent || "");
    check("SI-03 a link clicked in the side preview does not navigate it", path === "/events/e1/preview-site" && /תצוגה בלבד/.test(note), `frame at ${path}, note "${note}"`);
    // SI-26 follow-up (verifier): the link shown whole is still a named,
    // read-only text box and a tab stop, and focusing it selects the address.
    const linkBox = await p.getByRole("textbox", { name: "קישור לאתר האירוע", exact: true }).count();
    await p.locator('[data-tour="site.link"] [data-link]').evaluate(el => {
      const all = [...document.querySelectorAll('button, a[href], input, textarea, select, [tabindex="0"]')];
      (all[all.indexOf(el) - 1] || document.body).focus();
    });
    await p.keyboard.press("Tab");
    const kb = await p.evaluate(() => ({ onLink: document.activeElement?.hasAttribute("data-link"), selected: String(getSelection()) }));
    check("SI-26 the site link is a named text box, reached by Tab, selected on focus", linkBox === 1 && kb.onLink && /\/invite\//.test(kb.selected), JSON.stringify({ linkBox, ...kb }));
    const sx = await noSideways(p);
    check("B no sideways scroll on /site at 1440", sx === 0, `scrollX ${sx}`);
    await c.close();
  }

  // ── C. The sample invitation on a phone ───────────────────────────────────
  {
    const c = await ctx("iphone");
    const p = await c.newPage();
    await p.goto(local.base + "/sample-invitation"); await sleep(4000);
    const cdp = await c.newCDPSession(p);
    const swipe = async (x, y0, y1) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
      for (let i = 1; i <= 12; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + (y1 - y0) * i / 12 }] }); await sleep(16); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const dev = await p.evaluate(() => { const r = document.querySelector("iframe").closest("[aria-label]").getBoundingClientRect(); return { top: Math.round(r.top + scrollY), h: Math.round(r.height), vh: innerHeight }; });
    // Swipe on the middle of the phone's screen, wherever it is on the page.
    await p.evaluate(top => window.scrollTo({ top: Math.max(0, top - 60), behavior: "instant" }), dev.top); await sleep(300);
    const y0 = await p.evaluate(() => window.scrollY);
    const mid = await p.evaluate(() => { const r = document.querySelector("iframe").parentElement.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await swipe(mid.x, Math.min(mid.y + 120, 600), Math.min(mid.y + 120, 600) - 220); await sleep(900);
    const y1 = await p.evaluate(() => window.scrollY);
    check("SI-06 a swipe on the sample phone scrolls the page", y1 - y0 > 80, `page scrollY ${y0} → ${y1}`);
    check("SI-06 the whole phone fits the screen's height", dev.h <= dev.vh, `device ${dev.h}px, viewport ${dev.vh}px`);
    const hintTag = await p.evaluate(() => [...document.querySelectorAll("button,p")].find(e => /לחצו על הסמארטפון/.test(e.textContent))?.tagName || null);
    check("SI-28 'לחצו על הסמארטפון' is a button", hintTag === "BUTTON", `tag ${hintTag}`);
    const sx = await noSideways(p);
    check("C no sideways scroll on /sample-invitation at 390", sx === 0, `scrollX ${sx}`);
    await c.close();
  }

  // ── D. Share + announce, signed in, phones ────────────────────────────────
  for (const view of ["iphone", "s360"]) {
    const ev = cloudE1();
    const { c } = await signed(view, ev);
    const p = await c.newPage();
    await p.goto(stub.base + "/events/e1/share"); await sleep(2500);
    const vw = await p.evaluate(() => innerWidth);
    await p.getByRole("button", { name: "קוד QR" }).first().click(); await sleep(800);
    const pop = await rect(p.locator("[role=dialog][aria-label^='קוד QR']"));
    check(`SI-02 the QR on the share screen is inside the screen (${view})`, pop.l >= 0 && pop.r <= vw, `pop ${Math.round(pop.l)}…${Math.round(pop.r)} of ${vw}`);
    await p.getByRole("button", { name: "סגירה" }).click(); await sleep(200);
    const links = await p.evaluate(() => [...document.querySelectorAll("[data-link]")].map(el => ({ clipped: el.scrollWidth > el.clientWidth + 1, path: new URL(el.textContent).pathname.split("/")[1] })));
    check(`SI-26 every share link is shown whole (${view})`, links.length >= 8 && links.every(l => !l.clipped), `${links.length} links, clipped ${links.filter(l => l.clipped).length}`);
    const sx = await noSideways(p);
    check(`D no sideways scroll on /share (${view})`, sx === 0, `scrollX ${sx}`);

    await p.goto(stub.base + "/events/e1/announce"); await sleep(2000);
    await p.getByRole("button", { name: "קוד QR" }).first().click(); await sleep(800);
    const pop2 = await rect(p.locator("[role=dialog][aria-label^='קוד QR']"));
    const dl = await p.locator("[role=dialog][aria-label^='קוד QR'] a[download]").getAttribute("download");
    check(`SI-02 the QR in the announce editor is inside the screen (${view})`, pop2.l >= 0 && pop2.r <= vw, `pop ${Math.round(pop2.l)}…${Math.round(pop2.r)} of ${vw}`);
    check(`SI-22 the QR downloads as one .png (${view})`, /^[^.]+\.png$/.test(dl), `download="${dl}"`);
    const sx2 = await noSideways(p);
    check(`D no sideways scroll on /announce (${view})`, sx2 === 0, `scrollX ${sx2}`);
    await c.close();
  }

  // ── E. Base64 photos leave the sync payload (SI-07) ───────────────────────
  {
    const ev = cloudE1();
    const fake = "data:image/jpeg;base64," + "A".repeat(60000);
    ev.eventSite = { enabled: true, coverPhoto: fake, gallery: Array.from({ length: 10 }, () => fake) };
    const { c, patches, uploads } = await signed("desk", ev);
    const p = await c.newPage();
    await p.goto(stub.base + "/events/e1/site"); await sleep(6000);
    const n0 = patches.length;
    const story = p.locator("textarea[placeholder^='ספרו לאורחים']");
    await story.fill("א"); await story.blur(); await sleep(4000);
    const after = patches.slice(n0);
    const last = after.at(-1) || "";
    check("SI-07 a one-character edit does not re-send embedded photos", after.length >= 1 && !last.includes("data:image") && last.length < 200000,
      `${after.length} PATCH, last ${last.length} bytes, data:image ×${last.split("data:image").length - 1}, uploads ${uploads.length}`);
    await c.close();
  }

  // ── F. Name tags: print after the design, in reach the whole way down ────
  // The verifier caught the first pass measuring the top of a phone only: on a
  // phone the bar scrolled off over the pages, and at 1440 it landed 10–20
  // screens down (y 11,164 / 20,024). So: both views, both modes, and the
  // button's rect at the top, the middle and the bottom of the page.
  for (const view of ["iphone", "desk"]) {
    const c = await ctx(view);
    const p = await c.newPage();
    await p.goto(local.base + "/events/e1/nametags"); await sleep(2000);
    for (const mode of ["table", "place"]) {
      if (mode === "place") { await p.getByRole("button", { name: "כרטיס מקום" }).first().click(); await sleep(1200); }
      const at = [];
      for (const f of [0, 0.5, 1]) {
        at.push(await p.evaluate((f) => {
          window.scrollTo({ top: f * (document.documentElement.scrollHeight - innerHeight), behavior: "instant" });
          const btn = [...document.querySelectorAll("button")].find(x => /הדפיסו/.test(x.textContent));
          const r = btn.getBoundingClientRect();
          return { y: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, in: r.top >= 0 && r.bottom <= innerHeight };
        }, f));
      }
      const after = await p.evaluate(() => {
        const btn = [...document.querySelectorAll("button")].find(x => /הדפיסו/.test(x.textContent));
        const design = [...document.querySelectorAll("*")].find(x => x.children.length === 0 && x.textContent.trim() === "עיצוב");
        return !!(design.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      check(`M-22 ${view} ${mode}: print after the design, on screen at the top, middle and bottom of the page`,
        after && at.every(a => a.in), JSON.stringify({ after, at }));
    }
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    if (view === "iphone") {
      const sx = await noSideways(p);
      check("F no sideways scroll on /nametags at 390", sx === 0, `scrollX ${sx}`);
    }
    await c.close();
  }
  {
    const c = await ctx("desk");
    const p = await c.newPage();
    await p.goto(local.base + "/events/e1/nametags"); await sleep(1500);
    const sw = p.getByRole("button", { name: "כחול" });
    const before = await sw.evaluate(el => getComputedStyle(el).outline);
    await sw.focus(); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Tab");
    const focused = await sw.evaluate(el => ({ fv: el.matches(":focus-visible"), outline: getComputedStyle(el).outline }));
    check("AV-08 a keyboard-focused swatch shows it", focused.fv && focused.outline !== before, `rest "${before}" → focused "${focused.outline}"`);
    await c.close();
  }

  // ── F2. Text typed just before a reload is kept (CD-06, verifier) ─────────
  // DraftText hands text over after a 400ms pause. The first pass committed on
  // pagehide with a plain setState, whose storage write never ran before the
  // page went: 'שלום רב' typed 50ms before a reload came back as "".
  for (const how of ["reload", "goto"]) {
    const c = await ctx("iphone");
    const p = await c.newPage();
    await p.goto(local.base + "/events/e1/site"); await sleep(1500);
    await p.locator("textarea[placeholder^='ספרו לאורחים']").click();
    await p.keyboard.type("שלום רב", { delay: 20 }); await sleep(50);
    if (how === "reload") await p.reload(); else await p.goto(local.base + "/app");
    await sleep(800);
    const story = await p.evaluate(() => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === "e1").eventSite.story);
    check(`CD-06 text typed 50ms before a ${how} is kept`, story === "שלום רב", `story ${JSON.stringify(story)}`);
    await c.close();
  }

  // ── G. Typing cost on a phone-class CPU (CD-06, SI-17/P-06) ───────────────
  {
    const big = readFileSync(BIG, "utf8");
    const bigId = JSON.parse(big).events[0].id;
    const run = async (url, sel, text) => {
      const c = await ctx("iphone", JSON.parse(big));
      const p = await c.newPage();
      await p.goto(local.base + url); await sleep(3000);
      const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      const el = p.locator(sel).first(); await el.scrollIntoViewIfNeeded(); await el.click(); await sleep(500);
      await p.evaluate(() => { window.__lt = []; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: "longtask" }); });
      const v0 = await p.evaluate(id => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === id).version, bigId);
      const t = Date.now();
      for (const ch of text) await p.keyboard.type(ch);
      const ms = (Date.now() - t) / text.length;
      await sleep(1500);
      const v1 = await p.evaluate(id => JSON.parse(localStorage.getItem("kochav_hashulchan_v1")).events.find(e => e.id === id).version, bigId);
      const lt = await p.evaluate(() => window.__lt);
      await c.close();
      return { ms: Math.round(ms), versions: v1 - v0, maxLT: Math.max(0, ...lt), lts: lt.length };
    };
    const site = await run(`/events/${bigId}/site`, "textarea", "אחרי שבע שנים ביחד וכלב");
    check("CD-06 typing 23 characters in the site editor writes the event once, not per key", site.versions <= 2,
      `${site.ms} ms/char, versions +${site.versions}, long tasks ${site.lts} (max ${site.maxLT}ms)`);
    const c0 = await ctx("iphone", JSON.parse(big));
    const p0 = await c0.newPage();
    await p0.goto(local.base + `/events/${bigId}/nametags`); await sleep(2500);
    await p0.getByText("כרטיס מקום").click(); await sleep(2500);
    await c0.close();
    const tags = await (async () => {
      const c = await ctx("iphone", JSON.parse(big));
      const p = await c.newPage();
      await p.goto(local.base + `/events/${bigId}/nametags`); await sleep(2500);
      await p.getByText("כרטיס מקום").click(); await sleep(3000);
      const cdp = await c.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      const el = p.getByPlaceholder(/^למשל:/).first(); await el.scrollIntoViewIfNeeded(); await el.click(); await sleep(500);
      await p.evaluate(() => { window.__lt = []; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: "longtask" }); });
      for (const ch of "החתונה") await p.keyboard.type(ch);
      await sleep(400);
      const typing = await p.evaluate(() => window.__lt.slice());
      await sleep(2500);
      const all = await p.evaluate(() => window.__lt.slice());
      await c.close();
      return { typing, all };
    })();
    const typingMax = Math.max(0, ...tags.typing);
    check("SI-17/P-06 typing in 'שורה משלכם' on 1,000 cards has no long task per key", tags.typing.length <= 1 && typingMax < 150,
      `long tasks while typing: [${tags.typing.join(", ")}], incl. the commit after: [${tags.all.join(", ")}]`);
  }
} finally {
  await b.close();
  await local.stop();
  await stub.stop();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} passed${failed.length ? " — FAILED: " + failed.map(f => f.id).join(" | ") : ""}`);
process.exit(failed.length ? 1 : 0);
