/* 195.6 — the tasks board's own topics, in a real browser on a real build,
 * at iPhone 13 and 1440x900.
 *
 *   npm run build && node qa/taskTopics195.mjs [--outDir <dist>] [--port N]
 *
 * Adds a topic, renames a built-in, deletes a topic that has tasks (they must
 * land in "כללי"), reloads, and reads every result back out of localStorage.
 * "כללי" is locked (owner, 29.12, 195 q12): no pencil anywhere, and an event
 * saved while it could be renamed (seeded "שונות") shows — and stores — "כללי".
 * Measures that the pencil paints on the LEFT of its name (Range rects, RTL),
 * that each pencil and "+ נושא חדש" is a 44px target (elementFromPoint), the
 * contrast of the pencil and the names against their real background, no
 * sideways scroll, no class="undefined", no console errors. Exit 1 on failure.
 */
import { createRequire } from "node:module";
import { startPreview } from "./lib/preview.mjs";

const req = createRequire(new URL("../", import.meta.url).pathname);
const { chromium, devices } = req("playwright");

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg("--port", 5419));
const OUT_DIR = arg("--outDir", null);
const KEY = "kochav_hashulchan_v1";

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? "  " + JSON.stringify(detail) : ""}`);
};

const T = (id, o = {}) => ({ id, title: id, status: "todo", priority: "normal", due: "", note: "", owner: "", ...o });
const seed = () => JSON.stringify({ activeEventId: "e1", events: [{
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01",
  guests: [], tables: [], seating: {}, constraints: [],
  tasks: [
    T("לסגור צלם", { category: "vendors" }),
    T("לסגור DJ", { category: "vendors", status: "done" }),
    T("לשלוח הזמנות", { category: "guests" }),
    T("לסגור אולם ותאריך"),                       // no category: found by its title → venue
  ],
  // Renamed before the lock (195 q12) — must come back as "כללי".
  taskTopics: { labels: { general: "שונות" }, hidden: [], custom: [] },
}] });

const VIEWS = {
  phone: () => ({ ...devices["iPhone 13"] }),
  desktop: () => ({ viewport: { width: 1440, height: 900 } }),
};

async function ctxFor(browser, view) {
  const c = await browser.newContext({ ...VIEWS[view](), locale: "he-IL", serviceWorkers: "block", timezoneId: "Asia/Jerusalem" });
  await c.addInitScript(({ s, key }) => {
    if (sessionStorage.getItem("__seeded")) return;
    sessionStorage.setItem("__seeded", "1");
    localStorage.setItem(key, s);
    localStorage.setItem("kochav_consent_v1", JSON.stringify({ analytics: false, at: new Date().toISOString() }));
    // Every screen tour marked seen, so none covers the board.
    const o = {}; for (const k of ["start", "dashboard", "hub", "tasks", "guests", "seating"]) o[k] = 1;
    localStorage.setItem("kochav_tour_v1", JSON.stringify(o));
    localStorage.setItem("tasks_view", "category");
  }, { s: seed(), key: KEY });
  return c;
}

const stored = (p) => p.evaluate((key) => {
  const ev = JSON.parse(localStorage.getItem(key)).events.find(e => e.id === "e1");
  return { taskTopics: ev.taskTopics ?? null, tasks: ev.tasks.map(t => [t.title, t.category ?? null]) };
}, KEY);

const headings = (p) => p.$$eval("[data-tour='tasks.board'] h3", hs => hs.map(h => h.firstChild.textContent.trim()));

/** The pencil sits on the left of the name: its box ends where the name's glyphs begin. */
const penLeftOfName = (p, scopeSel) => p.evaluate((scopeSel) => {
  const scope = document.querySelector(scopeSel);
  if (!scope) return { n: 0, bad: ["no scope"] };
  const pens = [...scope.querySelectorAll("button[aria-label^='עריכת הנושא ']")];
  const bad = [];
  for (const pen of pens) {
    const name = pen.getAttribute("aria-label").replace("עריכת הנושא ", "");
    // The name is the text just before the pencil: a chip, a span, or the h3's text node.
    const prev = pen.previousSibling;
    const range = document.createRange();
    if (prev?.nodeType === 3) range.selectNodeContents(prev);
    else if (prev) range.selectNodeContents(prev);
    else { bad.push([name, "no name before"]); continue; }
    const text = range.toString().trim();
    const nr = range.getBoundingClientRect();
    const pr = pen.getBoundingClientRect();
    if (text !== name) bad.push([name, "text", text]);
    // RTL: the pencil is LEFT of the name, on the same line, and close to it.
    const sameLine = Math.abs((pr.top + pr.bottom) / 2 - (nr.top + nr.bottom) / 2) < 12;
    // "Close": measured to the name's own BOX when it has one — a chip's
    // glyphs sit inside 12px of padding, and that is not distance.
    const edge = prev.nodeType === 1 ? prev.getBoundingClientRect().left : nr.left;
    if (!(pr.right <= nr.left + 1) || !sameLine || edge - pr.right > 16) {
      bad.push([name, Math.round(pr.left), Math.round(pr.right), Math.round(nr.left), Math.round(nr.right), sameLine]);
    }
  }
  return { n: pens.length, bad };
}, scopeSel);

/** Every element's tappable area, measured with elementFromPoint from its centre outwards. */
const hitBoxes = (p, sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].map(el => {
  el.scrollIntoView({ block: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const owns = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)); };
  const reach = (dx, dy) => { let d = 0; while (d < 60 && owns(cx + dx * (d + 1), cy + dy * (d + 1))) d++; return d; };
  const label = el.getAttribute("aria-label") || el.textContent.trim();
  if (!owns(cx, cy)) return { label, w: 0, h: 0 };
  return { label, w: reach(-1, 0) + reach(1, 0) + 1, h: reach(0, -1) + reach(0, 1) + 1 };
}), sel);

/** Contrast of an element's colour against the first opaque background behind it. */
const contrastOf = (p, sel) => p.evaluate((sel) => {
  const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }; };
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  return [...document.querySelectorAll(sel)].map(el => {
    let bg = null;
    for (let n = el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c.a > 0.99) { bg = c; break; }
    }
    bg ||= { r: 255, g: 255, b: 255 };
    const fg = parse(getComputedStyle(el).color);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return { label: el.getAttribute("aria-label") || el.textContent.trim(), ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
  });
}, sel);

const sideways = (p) => p.evaluate(() => {
  window.scrollTo({ left: -1e5, behavior: "instant" });
  const x = window.scrollX;
  window.scrollTo({ left: 0, behavior: "instant" });
  return x;
});

const OPTS = OUT_DIR ? ["--outDir", OUT_DIR] : [];
const { base, stop } = await startPreview(PORT, process.cwd(), OPTS);
const browser = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium",
  args: ["--no-proxy-server", "--disable-blink-features=AutomationControlled"],
});

try {
  for (const view of ["phone", "desktop"]) {
    console.log(`\n── ${view} ──`);
    const ctx = await ctxFor(browser, view);
    const p = await ctx.newPage();
    const errors = [];
    p.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    p.on("pageerror", e => errors.push(String(e)));
    await p.goto(base + "/events/e1/tasks", { waitUntil: "load" });
    await p.waitForSelector("[data-tour='tasks.board']", { timeout: 30_000 });
    await sleep(400);

    check(`${view}: the topic view groups by topic`, JSON.stringify(await headings(p)) === JSON.stringify(["אולם ומקום", "ספקים", "אורחים ואישורים"]), await headings(p));

    // ── the pencil on the LEFT of every name, on the board ──
    const board = await penLeftOfName(p, "[data-tour='tasks.board']");
    check(`${view}: board — a pencil beside 6 topics (3 heads + 3 idle; כללי has none)`, board.n === 6, board.n);
    check(`${view}: board — כללי listed (not "שונות"), with no pencil`,
      (await p.$$eval("[role='group'][aria-label='נושאים'] [class*='topicName']", ns => ns.map(n => n.textContent))).includes("כללי")
      && (await p.locator("button[aria-label='עריכת הנושא כללי'], button[aria-label='עריכת הנושא שונות']").count()) === 0
      && !(await p.textContent("[data-tour='tasks.board']")).includes("שונות"));
    check(`${view}: board — every pencil paints on the LEFT of its name`, board.bad.length === 0, board.bad);

    // ── 44px targets and contrast on the board ──
    const boxes = await hitBoxes(p, "[data-tour='tasks.board'] button[aria-label^='עריכת הנושא '], [role='group'][aria-label='נושאים'] button");
    const small = boxes.filter(b => b.w < 44 || b.h < 44);
    if (view === "phone") check(`${view}: board — every pencil and "+ נושא חדש" is ≥44px`, boxes.length >= 7 && small.length === 0, small.length ? small : boxes.length);
    const pens = await contrastOf(p, "[data-tour='tasks.board'] button[aria-label^='עריכת הנושא ']");
    check(`${view}: pencil icon ≥3:1 against its real background`, pens.every(c => c.ratio >= 3), pens.map(c => c.ratio));
    const names = await contrastOf(p, "[role='group'][aria-label='נושאים'] span[class*='topicName'], [role='group'][aria-label='נושאים'] button");
    check(`${view}: idle names and "+ נושא חדש" ≥4.5:1`, names.length > 0 && names.every(c => c.ratio >= 4.5), names);

    // ── add a topic from the board ──
    const bar = p.locator("[role='group'][aria-label='נושאים']");
    await bar.getByRole("button", { name: /נושא חדש/ }).click();
    await bar.getByLabel("שם הנושא החדש").fill("  ירח דבש ");
    await bar.getByRole("button", { name: "הוספה" }).click();
    // a duplicate is refused
    await bar.getByRole("button", { name: /נושא חדש/ }).click();
    await bar.getByLabel("שם הנושא החדש").fill("ספקים");
    await bar.getByRole("button", { name: "הוספה" }).click();
    check(`${view}: a duplicate name is refused under the field`, (await bar.getByRole("alert").textContent()) === "כבר יש נושא בשם הזה");
    await bar.getByRole("button", { name: "ביטול" }).click();

    // ── rename a built-in from its head ──
    await p.getByRole("button", { name: "עריכת הנושא אולם ומקום" }).click();
    await p.getByLabel("שם הנושא", { exact: true }).fill("האולם שלנו");
    await p.getByRole("button", { name: "שמירה" }).click();

    // ── delete a topic that has tasks ──
    await p.getByRole("button", { name: "עריכת הנושא ספקים" }).click();
    const delBox = (await hitBoxes(p, "[role='group'][aria-label='עריכת הנושא ספקים'] button"));
    if (view === "phone") check(`${view}: the editor's buttons are ≥44px`, delBox.every(b => b.w >= 44 && b.h >= 44), delBox);
    await p.getByRole("group", { name: "עריכת הנושא ספקים" }).getByRole("button", { name: /מחיקה/ }).click();
    const dlg = p.getByRole("alertdialog");
    check(`${view}: the confirm says the tasks move to כללי`, /2 המשימות שלו יעברו ל"כללי"/.test(await dlg.textContent()), await dlg.textContent());
    await dlg.getByRole("button", { name: "מחקו" }).click();
    await sleep(2000);   // past the persist debounce

    // ── reload and read it back ──
    await p.reload({ waitUntil: "load" });
    await p.waitForSelector("[data-tour='tasks.board']", { timeout: 30_000 });
    await sleep(400);
    const s = await stored(p);
    const custom = s.taskTopics?.custom ?? [];
    check(`${view}: localStorage — the new topic, trimmed, with a stable id`, custom.length === 1 && custom[0].label === "ירח דבש" && /^t-/.test(custom[0].id), custom);
    check(`${view}: localStorage — the built-in's new name, and כללי's old rename gone`, JSON.stringify(s.taskTopics?.labels) === '{"venue":"האולם שלנו"}', s.taskTopics?.labels);
    check(`${view}: localStorage — ספקים deleted`, JSON.stringify(s.taskTopics?.hidden) === '["vendors"]', s.taskTopics?.hidden);
    const cat = Object.fromEntries(s.tasks);
    check(`${view}: localStorage — its tasks, open and done, are in כללי`, cat["לסגור צלם"] === "general" && cat["לסגור DJ"] === "general" && cat["לשלוח הזמנות"] === "guests", s.tasks);
    check(`${view}: after reload — the board shows it all`, JSON.stringify(await headings(p)) === JSON.stringify(["האולם שלנו", "אורחים ואישורים", "כללי"]), await headings(p));
    const idle = await p.$$eval("[role='group'][aria-label='נושאים'] [class*='topicName']", ns => ns.map(n => n.textContent));
    check(`${view}: after reload — ירח דבש among the idle topics, ספקים gone`, idle.includes("ירח דבש") && !idle.includes("ספקים"), idle);

    // ── כללי: locked — now a head with tasks, still no pencil ──
    check(`${view}: כללי has no pencil on the board`, (await p.locator("button[aria-label='עריכת הנושא כללי']").count()) === 0);

    // ── the picker in the form ──
    await p.getByRole("button", { name: /משימה חדשה/ }).click();
    await p.waitForSelector("[role='group'][aria-label='נושא']");
    const picker = await penLeftOfName(p, "[role='group'][aria-label='נושא']");
    check(`${view}: picker — a pencil beside each of the 6 topics other than כללי`, picker.n === 6, picker.n);
    check(`${view}: picker — כללי has no pencil`, (await p.locator("[role='group'][aria-label='נושא'] button[aria-label='עריכת הנושא כללי']").count()) === 0);
    check(`${view}: picker — every pencil paints on the LEFT of its name`, picker.bad.length === 0, picker.bad);
    const pickNames = await p.$$eval("[role='group'][aria-label='נושא'] button[aria-pressed]", bs => bs.map(b => b.textContent));
    check(`${view}: picker — the event's topics, כללי last`, JSON.stringify(pickNames) === JSON.stringify(["האולם שלנו", "אורחים ואישורים", "הזמנות", "אישי וטקס", "יום האירוע", "ירח דבש", "כללי"]), pickNames);
    const pickBoxes = await hitBoxes(p, "[role='group'][aria-label='נושא'] button");
    const pickSmall = pickBoxes.filter(b => b.w < 44 || b.h < 44);
    if (view === "phone") check(`${view}: picker — every chip, pencil and "+ נושא חדש" ≥44px`, pickSmall.length === 0, pickSmall);
    const pickC = await contrastOf(p, "[role='group'][aria-label='נושא'] button");
    check(`${view}: picker — chips ≥4.5:1, pencils ≥3:1`, pickC.every(c => c.ratio >= (c.label.startsWith("עריכת") ? 3 : 4.5)), pickC.filter(c => c.ratio < 4.5));

    // the new topic, picked, saves a task under it
    await p.getByLabel(/מה צריך לעשות/).fill("להזמין מלון");
    await p.getByRole("group", { name: "נושא" }).getByRole("button", { name: "ירח דבש", exact: true }).click();
    await p.getByRole("button", { name: "הוסיפו" }).click();
    await sleep(2000);
    const s2 = await stored(p);
    check(`${view}: a task saved under the new topic`, s2.tasks.some(([t, c]) => t === "להזמין מלון" && c === custom[0].id), s2.tasks);
    check(`${view}: … and the board has its group`, (await headings(p)).includes("ירח דבש"), await headings(p));

    check(`${view}: no sideways scroll`, (await sideways(p)) === 0);
    check(`${view}: no class="undefined"`, (await p.$$eval("[class*='undefined']", e => e.length)) === 0);
    check(`${view}: no console errors`, errors.length === 0, errors);
    if (view === "phone") await p.screenshot({ path: `${process.env.SHOT_DIR || "/tmp"}/taskTopics195-${view}.png`, fullPage: true });
    else await p.screenshot({ path: `${process.env.SHOT_DIR || "/tmp"}/taskTopics195-${view}.png` });
    await ctx.close();
  }
} finally {
  await browser.close();
  await stop();
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
