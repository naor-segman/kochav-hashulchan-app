/* 169 — a vendor's files, in a real Chromium on an iPhone 13 and at 1440.
 *
 *   node qa/vendorFiles169.mjs <stub-dist> [port]
 *
 * <stub-dist>  a build with VITE_SUPABASE_URL=http://127.0.0.1:6399, so a host
 *              can be driven signed in (and signed out) against a server
 *              answered here with page.route — auth, the events row, and the
 *              private bucket: upload, signed URL, the signed URL's PDF, delete.
 *
 * Signed in: attach a PDF and an image to a vendor, see both listed, open one
 * (a signed URL is requested and the new tab lands on it), delete one (after
 * the confirm, a DELETE for exactly that path), all read back out of the DOM,
 * the recorded requests and localStorage. Tap targets via elementFromPoint,
 * sideways scroll via scrollTo({left:-1e5}).
 * Signed out: the files panel says an account is needed and links to sign-up.
 *
 * Run it against a build from BEFORE 169 to see it fail; that is the point.
 */
import { createRequire } from "node:module";
import { startPreview } from "./lib/preview.mjs";

const req = createRequire(new URL("../", import.meta.url).pathname);
const { chromium, devices } = req("playwright");

const [STUB, PORT0 = "5750"] = process.argv.slice(2);
if (!STUB) { console.error("usage: node qa/vendorFiles169.mjs <stub-dist> [port]"); process.exit(2); }

let failures = 0;
const check = (id, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${id}${detail !== "" ? "  " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TOURS = ["start", "dashboard", "hub", "guests", "seating", "setup", "tables", "constraints", "rsvps", "collab",
  "tasks", "costs", "quotes", "vendors", "announce", "site", "share", "messages", "entrance", "nametags", "album", "floorplan", "account"];
const VIEWS = {
  iphone: { ...devices["iPhone 13"] },
  desk: { viewport: { width: 1440, height: 900 } },
};

const SUPA = "http://127.0.0.1:6399";
const USER = { id: "u-169", aud: "authenticated", role: "authenticated", email: "h@example.com", app_metadata: {}, user_metadata: {} };
const CLOUD = "0b6f6c1e-1111-4222-8333-444455556666";
const event = (cloudId) => ({
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01", venue: "אולמי הגן",
  cloudId, version: 1, syncedVersion: cloudId ? 1 : null, updatedAt: 1000,
  tokens: { rsvp: "tok-rsvp-0001", invite: "tok-invite-0001", gift: "tok-gift-0001", hostess: "tok-host-0001", collab: "tok-collab-0001", album: "tok-album-0001" },
  guests: [{ id: "g1", name: "טל כהן", count: 2, rsvp: "confirmed", side: "bride" }],
  tables: [{ id: "t1", name: "שולחן 1", capacity: 10, shape: "round" }], seating: {}, constraints: [],
  vendors: [
    { id: "v1", name: "צלם הכוכבים", category: "photographer", status: "booked", contact: "אבי", phone: "0501234567",
      price: "9000", paid: "3000", payment: "deposit", note: "כולל אלבום" },
    { id: "v2", name: "די-ג׳יי רון", category: "music", status: "quoted", contact: "", phone: "", price: "6000", paid: "", payment: "none", note: "" },
  ],
});
// A real, minimal PDF and a 1×1 PNG.
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-proxy-server", "--disable-blink-features=AutomationControlled"] });
const srv = await startPreview(Number(PORT0), undefined, ["--outDir", STUB]);

async function context(view, { signedIn }) {
  const c = await browser.newContext({ ...VIEWS[view], locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" });
  const log = { uploads: [], signs: [], deletes: [], pdfServed: 0 };
  const J = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await c.route(u => { const h = new URL(u).hostname; return h !== "127.0.0.1" && h !== "localhost"; }, r => r.fulfill({ status: 204, body: "" }));
  const ev = event(signedIn ? CLOUD : null);
  await c.route(SUPA + "/**", async route => {
    const r = route.request(); const url = new URL(r.url()); const path = url.pathname; const m = r.method();
    if (path.endsWith("/auth/v1/user")) return signedIn ? J(route, USER) : J(route, { msg: "no" }, 401);
    if (path.includes("/auth/v1/")) return J(route, {});
    if (path.includes("/rest/v1/profiles")) { const p = { id: USER.id, email: USER.email, full_name: "מארח", role: "user" }; return J(route, (r.headers()["accept"] || "").includes("vnd.pgrst.object") ? p : [p]); }
    // The private bucket.
    if (path.startsWith("/storage/v1/object/sign/vendor-files/") && m === "POST") {
      const p = decodeURIComponent(path.slice("/storage/v1/object/sign/vendor-files/".length));
      log.signs.push({ path: p, body: r.postData() });
      return J(route, { signedURL: `/object/sign/vendor-files/${p}?token=signed-token` });
    }
    if (path.startsWith("/storage/v1/object/sign/vendor-files/") && m === "GET") {
      log.pdfServed++;
      return route.fulfill({ status: 200, contentType: "application/pdf", body: PDF });
    }
    if (path.startsWith("/storage/v1/object/vendor-files/") && m === "POST") {
      const p = decodeURIComponent(path.slice("/storage/v1/object/vendor-files/".length));
      log.uploads.push({ path: p, type: r.headers()["content-type"] || "" });
      return J(route, { Key: `vendor-files/${p}`, Id: "x" });
    }
    if (path === "/storage/v1/object/vendor-files" && m === "DELETE") {
      log.deletes.push(JSON.parse(r.postData() || "{}").prefixes || []);
      return J(route, []);
    }
    if (path.includes("/rest/v1/rpc/")) return J(route, null);
    if (path.includes("/rest/v1/events") && m === "GET") {
      return J(route, signedIn ? [{ id: CLOUD, user_id: USER.id, name: ev.name, type: ev.type, date: ev.date, venue: ev.venue, version: 1,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(), payload: { ...ev, localId: ev.id },
        rsvp_token: ev.tokens.rsvp, album_token: ev.tokens.album, invite_token: ev.tokens.invite, gift_token: ev.tokens.gift,
        hostess_token: ev.tokens.hostess, collab_token: ev.tokens.collab }] : []);
    }
    if (path.includes("/rest/v1/events") && m === "PATCH") return J(route, [{ version: 2 }]);
    if (m === "GET" && path.includes("/rest/v1/")) return J(route, []);
    return J(route, {});
  });
  await c.addInitScript(([user, ev, keys, signedIn]) => {
    if (sessionStorage.getItem("vf169")) return;
    sessionStorage.setItem("vf169", "1");
    localStorage.clear();
    if (signedIn) {
      localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "a", refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: Math.floor(Date.now() / 1000) + 31536000, user }));
      localStorage.setItem("kochav_hashulchan_v1::u_" + user.id, JSON.stringify({ events: [ev], activeEventId: ev.id }));
    } else {
      localStorage.setItem("kochav_hashulchan_v1", JSON.stringify({ events: [ev], activeEventId: ev.id }));
    }
    localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    localStorage.setItem("kochav_tour_v1", JSON.stringify(Object.fromEntries(keys.map(k => [k, 1]))));
  }, [USER, ev, TOURS, signedIn]);
  return { c, log };
}

const storedFiles = (p) => p.evaluate((uid) => {
  for (const k of [`kochav_hashulchan_v1::u_${uid}`, "kochav_hashulchan_v1"]) {
    const raw = localStorage.getItem(k); if (!raw) continue;
    const ev = (JSON.parse(raw).events || []).find(e => e.id === "e1");
    if (ev) return (ev.vendors || []).find(v => v.id === "v1")?.files || [];
  }
  return null;
}, USER.id);

/** How far around the centre a tap still lands on the element. */
const hitReach = (loc) => loc.evaluate(el => {
  el.scrollIntoView({ block: "center", behavior: "instant" });
  const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const on = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
  if (!on(cx, cy)) return { w: 0, h: 0 };
  let a = 0, b = 0, u = 0, d = 0;
  while (a < 40 && on(cx - a - 1, cy)) a++;
  while (b < 40 && on(cx + b + 1, cy)) b++;
  while (u < 40 && on(cx, cy - u - 1)) u++;
  while (d < 40 && on(cx, cy + d + 1)) d++;
  return { w: a + b + 1, h: u + d + 1 };
});
const sideways = (p) => p.evaluate(() => { window.scrollTo({ left: -1e5, behavior: "instant" }); const x = window.scrollX; window.scrollTo({ left: 0, behavior: "instant" }); return x; });

async function gotoVendors(p, path = "/events/e1/vendors") {
  await p.goto(srv.base + path, { waitUntil: "load" });
  await p.waitForSelector("h1", { timeout: 30_000 });
  await sleep(1200);
}

try {
  for (const view of ["iphone", "desk"]) {
    console.log(`\n── ${view}: signed in`);
    const { c, log } = await context(view, { signedIn: true });
    const p = await c.newPage();
    await gotoVendors(p);
    const row = p.locator("div", { has: p.getByText("צלם הכוכבים", { exact: true }) }).filter({ has: p.getByRole("button", { name: "עריכת צלם הכוכבים" }) }).last();
    const toggle = row.getByRole("button", { name: /^קבצים/ });
    check(`${view} the vendor row has a files button`, await toggle.count() === 1);
    if (await toggle.count() !== 1) { await c.close(); continue; }
    if (view === "iphone") {
      const t = await hitReach(toggle);
      check(`${view} files button tap target ≥44×44`, t.w >= 43 && t.h >= 43, t);
    }
    await toggle.click(); await sleep(300);

    const input = p.getByLabel("צירוף קובץ לצלם הכוכבים");
    await input.setInputFiles([
      { name: "הצעת מחיר.pdf", mimeType: "application/pdf", buffer: PDF },
      { name: "תפריט.png", mimeType: "image/png", buffer: PNG },
    ]);
    await p.getByRole("list", { name: "הקבצים של צלם הכוכבים" }).getByRole("listitem").nth(1).waitFor({ timeout: 10_000 }).catch(() => {});
    const items = p.getByRole("list", { name: "הקבצים של צלם הכוכבים" }).getByRole("listitem");
    const texts = await items.allInnerTexts();
    check(`${view} both files listed with name, kind, size and date`, texts.length === 2
      && /הצעת מחיר\.pdf/.test(texts[0]) && /PDF · 1 KB · \d/.test(texts[0])
      && /תפריט\.png/.test(texts[1]) && /תמונה · 1 KB · \d/.test(texts[1]), texts.map(t => t.replace(/\s+/g, " ")));
    check(`${view} two uploads into vendor-files/<cloud id>/v1/`, log.uploads.length === 2 && log.uploads.every(u => u.path.startsWith(`${CLOUD}/v1/`)),
      log.uploads.map(u => u.path.replace(CLOUD, "<cloud>")));
    check(`${view} stored as PDF and PNG`, /\.pdf$/.test(log.uploads[0]?.path) && /\.png$/.test(log.uploads[1]?.path));
    const stored = await storedFiles(p);
    check(`${view} the references are in localStorage on the vendor`, stored?.length === 2
      && stored[0].name === "הצעת מחיר.pdf" && stored[0].type === "application/pdf" && stored[0].size === PDF.length
      && stored[1].type === "image/png" && stored.every(f => f.path.startsWith(`${CLOUD}/v1/`) && f.addedAt),
      stored?.map(f => ({ name: f.name, type: f.type, size: f.size })));
    check(`${view} the button counts them`, await row.getByRole("button", { name: "קבצים (2)" }).count() === 1);

    // The meta line in VISUAL order (bug class 7): kind rightmost, then size,
    // then the date — and the day sits beside its month.
    const order = await items.first().evaluate(li => [...li.querySelectorAll("bdi")].map(b => {
      const r = document.createRange(); r.selectNodeContents(b); const x = r.getBoundingClientRect(); return { t: b.textContent, l: x.left, r: x.right };
    }));
    const rtl = order.length === 3 && order[0].l > order[1].r - 1 && order[1].l > order[2].r - 1;
    // Distance between the day's number and its month, in the text node that
    // holds the month (works whether or not the parts are isolated).
    const dayNum = await items.first().evaluate(li => {
      const w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      for (let tn = w.nextNode(); tn; tn = w.nextNode()) {
        const t = tn.textContent; const j = t.search(/בדצמ|בינו|בפבר|במרץ|באפר|במאי|ביונ|ביול|באוג|בספט|באוק|בנוב/);
        if (j < 0) continue;
        let i = j - 1; while (i >= 0 && !/\d/.test(t[i])) i--;
        if (i < 0) return null;
        const r1 = document.createRange(); r1.setStart(tn, i); r1.setEnd(tn, i + 1);
        const r2 = document.createRange(); r2.setStart(tn, j); r2.setEnd(tn, j + 1);
        return Math.abs(r1.getBoundingClientRect().left - r2.getBoundingClientRect().right);
      }
      return null;
    });
    check(`${view} the file's kind, size and date read right to left, the day beside its month`, rtl && dayNum !== null && dayNum < 30,
      { order: order.map(o => o.t), dayToMonthPx: dayNum === null ? null : Math.round(dayNum) });
    if (view === "iphone") {
      const open = p.getByRole("button", { name: "פתחו את הצעת מחיר.pdf" });
      const del = p.getByRole("button", { name: "מחיקת הקובץ הצעת מחיר.pdf" });
      const add = p.getByRole("button", { name: "צרפו עוד קובץ" });
      const [o, d, a] = [await hitReach(open), await hitReach(del), await hitReach(add)];
      check(`${view} open / delete / attach tap targets ≥44×44`, [o, d, a].every(x => x.w >= 43 && x.h >= 43), { open: o, del: d, add: a });
      const fs = await p.getByRole("button", { name: "פתחו את הצעת מחיר.pdf" }).evaluate(el => parseFloat(getComputedStyle(el.querySelector("span span")).fontSize));
      check(`${view} file name is readable (≥13px)`, fs >= 13, `${fs}px`);
    }
    if (process.env.VF_SHOTS) await p.screenshot({ path: `${process.env.VF_SHOTS}/vendors-${view}.png`, fullPage: true });
    const sx = await sideways(p);
    check(`${view} no sideways scroll with the files open`, sx === 0, `scrollX ${sx}`);

    // Open: a signed URL is requested and the new tab lands on it.
    const [popup] = await Promise.all([
      c.waitForEvent("page", { timeout: 10_000 }).catch(() => null),
      p.getByRole("button", { name: "פתחו את הצעת מחיר.pdf" }).click(),
    ]);
    let landed = "";
    if (popup) { await popup.waitForURL(/\/object\/sign\/vendor-files\//, { timeout: 10_000 }).catch(() => {}); landed = popup.url(); }
    check(`${view} opening asks for a signed URL of that file`, log.signs.length === 1 && log.signs[0].path === stored?.[0]?.path,
      log.signs.map(s => s.path.replace(CLOUD, "<cloud>")));
    check(`${view} the new tab opens the signed URL (the PDF is served)`, /\/storage\/v1\/object\/sign\/vendor-files\/.+\?token=signed-token/.test(landed) && log.pdfServed >= 1,
      landed.replace(CLOUD, "<cloud>"));
    if (popup) await popup.close();

    // Delete: confirm, then exactly that path.
    await p.getByRole("button", { name: "מחיקת הקובץ הצעת מחיר.pdf" }).click();
    await sleep(300);
    check(`${view} nothing is deleted before the confirm`, log.deletes.length === 0);
    await p.getByRole("button", { name: "מחקו" }).click();
    await sleep(800);
    check(`${view} delete removes exactly that object`, log.deletes.length === 1 && log.deletes[0].length === 1 && log.deletes[0][0] === stored?.[0]?.path,
      log.deletes.map(d => d.map(x => x.replace(CLOUD, "<cloud>"))));
    const after = await storedFiles(p);
    const left = await p.getByRole("list", { name: "הקבצים של צלם הכוכבים" }).getByRole("listitem").allInnerTexts();
    check(`${view} one file left, on screen and in localStorage`, after?.length === 1 && after[0].name === "תפריט.png" && left.length === 1 && /תפריט\.png/.test(left[0]),
      { stored: after?.map(f => f.name), shown: left.length });

    // The quotes tab has the same button.
    await gotoVendors(p, "/events/e1/quotes");
    check(`${view} an open quote has a files button too`, await p.getByRole("button", { name: /^קבצים/ }).count() >= 1);
    const qx = await sideways(p);
    check(`${view} quotes tab: no sideways scroll with the extra button`, qx === 0, `scrollX ${qx}`);
    if (process.env.VF_SHOTS) {
      await p.getByRole("button", { name: /^קבצים/ }).first().click(); await sleep(300);
      await p.screenshot({ path: `${process.env.VF_SHOTS}/quotes-${view}.png`, fullPage: true });
    }
    await c.close();

    console.log(`── ${view}: signed out`);
    const g = await context(view, { signedIn: false });
    const gp = await g.c.newPage();
    await gotoVendors(gp);
    const gt = gp.getByRole("button", { name: /^קבצים/ }).first();
    check(`${view} signed out: the files button is there`, await gt.count() === 1);
    if (await gt.count() === 1) {
      await gt.click(); await sleep(300);
      const line = await gp.getByText("כדי לצרף קבצים צריך חשבון", { exact: false }).count();
      const href = await gp.getByRole("link", { name: "פתחו חשבון חינם" }).last().getAttribute("href").catch(() => null);
      const picker = await gp.getByLabel(/צירוף קובץ ל/).count();
      check(`${view} signed out: says an account is needed, links to sign-up, no picker`, line >= 1 && href === "/signup" && picker === 0, { line, href, picker });
      if (view === "iphone") {
        const r = await hitReach(gp.getByRole("link", { name: "פתחו חשבון חינם" }).last());
        check(`${view} signed out: the sign-up link is a 44px target`, r.w >= 43 && r.h >= 43, r);
      }
      const gx = await sideways(gp);
      check(`${view} signed out: no sideways scroll`, gx === 0, `scrollX ${gx}`);
    }
    await g.c.close();
  }
} finally {
  await browser.close();
  await srv.stop();
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
