import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import handler from "../edge-functions/invite-og.js";

/* ⚠️ THIS FILE MUST NOT LIVE IN `netlify/edge-functions/`.
 *
 * Netlify deploys EVERY top-level file in that directory as an edge function
 * and bundles it for Deno. This file was written there, and `import ... from
 * "vitest"` is a bare specifier Deno cannot resolve — so the bundler failed and
 * **every Netlify build of the branch died at "building site", exit code 2**,
 * from the commit that added it until it was moved. `npm run build` passes on a
 * clean clone on Netlify's own Node 20: the edge bundler is the one part of the
 * deploy that never runs locally, which is exactly why it went unnoticed.
 *
 * `netlify/tests/edgeFunctionsDir.test.js` now fails if anything but a real
 * edge function is put back in there.
 *
 * ── THE BUG THIS FILE IS ABOUT ──────────────────────────────────────────────
 * The function has never worked. Not "worked and then regressed" —
 * never, on any /invite/ link ever shared.
 *
 * Line 70 read `const out = html…` and `html` was not defined anywhere in the
 * file: `context.next()` returns a Response and nobody ever called `.text()` on
 * it. So every request threw ReferenceError, the outer `catch { return res; }`
 * swallowed it, and the response went out untouched. Every WhatsApp preview of
 * an invitation showed the site's generic title instead of the couple's names,
 * which is the whole reason this file exists.
 *
 * It hid inside three eslint errors under netlify/ recorded as "pre-existing".
 * Two were genuinely false (`Netlify` is a real edge global). The third was
 * this.
 *
 * There is no test runner for edge functions in this repo, so the module is
 * imported directly and the two things it touches — `Netlify.env` and global
 * `fetch` — are stubbed. That is enough to answer the only question that
 * matters: does the returned HTML actually carry the event's name?
 */

const SHELL = `<!doctype html><html><head>
<title>Unica Plan — סידור הושבה, אישורי הגעה וניהול אירועים</title>
<meta property="og:title" content="Unica Plan" />
<meta property="og:description" content="סידור הושבה" />
<meta name="twitter:title" content="Unica Plan" />
<meta name="twitter:description" content="סידור הושבה" />
<link rel="canonical" href="https://plan.unica-events.co.il/" />
<meta property="og:url" content="https://plan.unica-events.co.il/" />
</head><body><div id="root"></div></body></html>`;

const htmlResponse = (body = SHELL) =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

const ctx = (res = htmlResponse()) => ({ next: async () => res });

const EVENT = {
  name: "החתונה של דנה ויוסי", type: "חתונה", venue: "אולמי הגן, רחובות",
  bride_name: "דנה", groom_name: "יוסי",
};

let fetchMock, envGet;
beforeEach(() => {
  envGet = vi.fn((k) => (k === "VITE_SUPABASE_URL" ? "https://x.supabase.co" : "anon-key"));
  globalThis.Netlify = { env: { get: envGet } };
  fetchMock = vi.fn(async () => new Response(JSON.stringify(EVENT), {
    status: 200, headers: { "content-type": "application/json" },
  }));
  globalThis.fetch = fetchMock;
});
afterEach(() => { delete globalThis.Netlify; });

const run = async (url = "https://kochav.co.il/invite/tok123", res) =>
  handler(new Request(url), ctx(res));

/** Run and hand back the ORIGINAL response too, so pass-through can be asserted
 *  by identity rather than by string equality — a rebuilt response with the same
 *  bytes is not the same thing as getting out of the way. */
const runWith = async (url, res = htmlResponse()) => ({ out: await handler(new Request(url), ctx(res)), res });

describe("the invitation's link preview", () => {
  it("puts the couple's names in the title — the thing that never happened", async () => {
    const out = await run();
    const body = await out.text();
    expect(body).toContain("<title>אתר החתונה של דנה &amp; יוסי</title>");
    expect(body).not.toContain("<title>Unica Plan – סידור");
  });

  it("rewrites all four social meta tags", async () => {
    const body = await (await run()).text();
    expect(body).toContain('<meta property="og:title" content="אתר החתונה של דנה &amp; יוסי"');
    expect(body).toContain('<meta name="twitter:title" content="אתר החתונה של דנה &amp; יוסי"');
    for (const tag of ["og:description", "twitter:description"]) {
      expect(body, tag).toContain("חתונה · אולמי הגן, רחובות");
    }
  });

  it("names the event type — a bar mitzvah is not a wedding", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      name: "בר המצווה של איתי", type: "בר מצווה", celebrant_name: "איתי", venue: "האחוזה",
    }), { status: 200 }));
    const body = await (await run()).text();
    expect(body).toContain("<title>אתר הבר מצווה של איתי</title>");
  });

  // Sixth review 30.9: a bar mitzvah first set up as a wedding keeps the names.
  it("a non-couple event never titles itself with bride and groom names", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      name: "בר המצווה של איתי", type: "בר מצווה", celebrant_name: "איתי",
      bride_name: "נועה", groom_name: "טל", venue: "האחוזה",
    }), { status: 200 }));
    const body = await (await run()).text();
    expect(body).toContain("<title>אתר הבר מצווה של איתי</title>");
    expect(body).not.toContain("נועה");
  });
});

describe("what the host can and cannot inject", () => {
  // The recorded bug this file already carried a fix for — a fix that, because
  // of the above, had never once executed. It is the live path now.

  it("does not let $-patterns in an event name eat the document", async () => {
    // String.prototype.replace expands `$&`, "$`", `$'` and `$1` in a STRING
    // replacement, AFTER escaping. `$'` swallowed the rest of the document into
    // <title>; `` $` `` injected raw page HTML, quotes included, into content=.
    // Replacement FUNCTIONS never expand anything.
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      name: "x", type: "חתונה", celebrant_name: "דנה $' $` $& $1", venue: "אולם",
    }), { status: 200 }));
    const body = await (await run()).text();
    expect(body).toContain("<title>אתר החתונה של דנה $' $` $&amp; $1</title>");
    // The shell is still a document, not a document nested inside its own title.
    expect(body.match(/<title>/g)).toHaveLength(1);
    expect(body).toContain('<div id="root"></div>');
  });

  it("escapes markup in an event name", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      name: "x", type: "חתונה", celebrant_name: '<script>alert(1)</script>"', venue: "אולם",
    }), { status: 200 }));
    const body = await (await run()).text();
    expect(body).not.toContain("<script>alert(1)</script>");
    expect(body).toContain("&lt;script&gt;");
  });
});

describe("and it gets out of the way when it cannot help", () => {
  it("passes a non-invite path straight through", async () => {
    // Identity, not bytes. Deleting the `if (!m) return res` guard survived the
    // string comparison: `m[1]` throws further down, the catch returns `res`,
    // and the body looks identical. Same output, completely different reason.
    const { out, res } = await runWith("https://kochav.co.il/app");
    expect(out).toBe(res);
    expect(res.bodyUsed, "it did not even read the page").toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    // The one thing that separates "returned early on purpose" from "threw on
    // `m[1]` and the catch tidied up": the mutant reaches the env lookup first,
    // and every other observable is identical.
    expect(envGet, "it should not have got as far as reading the env").not.toHaveBeenCalled();
  });

  it("leaves the original response unread on the happy path", async () => {
    // What `.clone()` buys, asserted directly. With a bare `res.text()` the
    // original is consumed, so ANY later throw hands Netlify a used Response
    // and the visitor gets a blank page. Nothing else in this file can observe
    // that, and a mutation dropping the clone survived until this existed.
    const { out, res } = await runWith("https://kochav.co.il/invite/tok123");
    expect(out).not.toBe(res);
    expect(res.bodyUsed).toBe(false);
    expect(await out.text()).toContain("דנה &amp; יוסי");
  });

  it("passes through when the token resolves to nothing", async () => {
    fetchMock.mockResolvedValue(new Response("null", { status: 200 }));
    const body = await (await run()).text();
    expect(body).toBe(SHELL);
  });

  it("passes through when the backend errors, without throwing", async () => {
    fetchMock.mockRejectedValue(new Error("boom"));
    const out = await run();
    expect(out.status).toBe(200);
    expect(await out.text()).toBe(SHELL);
  });

  it("passes a non-HTML response through untouched", async () => {
    const json = new Response('{"a":1}', { status: 200, headers: { "content-type": "application/json" } });
    const out = await run("https://kochav.co.il/invite/tok123", json);
    expect(await out.text()).toBe('{"a":1}');
  });

  it("drops content-length, which would now be wrong", async () => {
    const res = new Response(SHELL, {
      status: 200,
      headers: { "content-type": "text/html", "content-length": String(SHELL.length) },
    });
    const out = await run("https://kochav.co.il/invite/tok123", res);
    expect(out.headers.get("content-length")).toBeNull();
  });
});

describe("every guest link previews as the event, not the product (WORKPLAN ר)", () => {
  const DATED = { ...EVENT, date: "2026-10-01" };
  const cases = [
    ["/rsvp/tok123",          "rsvp",   "אישור הגעה · דנה &amp; יוסי"],
    ["/invitation/tok123",    "invite", "הזמנה · דנה &amp; יוסי"],
    ["/save-the-date/tok123", "invite", "שמרו את התאריך · דנה &amp; יוסי"],
    ["/card/tok123",          "invite", "הזמנה · דנה &amp; יוסי"],
    ["/album/tok123",         "album",  "אלבום התמונות · דנה &amp; יוסי"],
    ["/gift/tok123",          "gift",   "מתנה וברכה · דנה &amp; יוסי"],
  ];
  for (const [path, type, title] of cases) {
    it(`${path} → asks as "${type}", titles the event`, async () => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify(DATED), { status: 200 }));
      const body = await (await run("https://kochav.co.il" + path)).text();
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).token_type).toBe(type);
      expect(body).toContain(`<title>${title}</title>`);
      expect(body).toContain('<meta property="og:title" content="' + title + '"');
    });
  }

  it("prints the date from its own parts — no day lost to UTC", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(DATED), { status: 200 }));
    const body = await (await run("https://kochav.co.il/rsvp/tok123")).text();
    expect(body).toContain("1.10.2026");
    expect(body).not.toContain("30.9.2026");
  });

  it("leaves the projected gift wall alone", async () => {
    const { out, res } = await runWith("https://kochav.co.il/gift/tok123/wall");
    expect(out).toBe(res);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never shows the raw 'אחר' type in a preview (106)", async () => {
    for (const path of ["/invite/tok123", "/rsvp/tok123"]) {
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ ...DATED, type: "אחר" }), { status: 200 }));
      const body = await (await run("https://kochav.co.il" + path)).text();
      expect(body, path).not.toMatch(/content="[^"]*אחר/);
    }
  });

  it("the site keeps its original title", async () => {
    const body = await (await run()).text();
    expect(body).toContain("<title>אתר החתונה של דנה &amp; יוסי</title>");
  });
});

describe("the link names itself, not the homepage (106)", () => {
  // The shell comes out of the build as the "/" document, with og:url and
  // canonical pointing at the homepage — and a crawler that honours og:url
  // (Facebook's does) goes and previews the homepage instead.
  it("og:url and canonical are the link itself, without the query string", async () => {
    const body = await (await run("https://plan.unica-events.co.il/rsvp/tok123?utm_source=wa")).text();
    expect(body).toContain('<meta property="og:url" content="https://plan.unica-events.co.il/rsvp/tok123" />');
    expect(body).toContain('<link rel="canonical" href="https://plan.unica-events.co.il/rsvp/tok123" />');
    expect(body).not.toContain('content="https://plan.unica-events.co.il/"');
  });

  it("the fixture above carries the tags the real shell carries", async () => {
    // A fixture maintained by hand drifts (bug class 6): this one had no og:url
    // and no canonical, so nothing here could see the homepage in them. The
    // real index.html is the source; the build adds canonical + og:url.
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    for (const tag of ['<meta property="og:title" content="', '<meta property="og:description" content="',
                       '<meta name="twitter:title" content="', '<meta name="twitter:description" content="', "<title>"]) {
      expect(src, tag).toContain(tag);
      expect(SHELL, tag).toContain(tag);
    }
    const vite = readFileSync(new URL("../../vite.config.js", import.meta.url), "utf8");
    expect(vite).toContain('<link rel="canonical" href="${c}" />');
    expect(vite).toContain('<meta property="og:url" content="${c}" />');
  });
});

describe("netlify.toml routes every path in ROUTES to this function", () => {
  it("has an [[edge_functions]] entry for each", async () => {
    const { readFileSync } = await import("node:fs");
    const { ROUTES } = await import("../edge-functions/invite-og.js");
    const toml = readFileSync(new URL("../../netlify.toml", import.meta.url), "utf8")
      .split("\n").map(l => l.replace(/#.*$/, "")).join("\n");
    const paths = [...toml.matchAll(/\[\[edge_functions\]\]\s*path\s*=\s*"([^"]+)"\s*function\s*=\s*"invite-og"/g)].map(x => x[1]);
    for (const r of ROUTES) {
      const prefix = r.re.source.match(/^\^\\\/([a-z-]+)\\\//)[1];
      expect(paths, prefix).toContain(`/${prefix}/*`);
    }
  });
});

/* 151 — a ready-made invitation the host uploaded. The shell below carries the
 * image tags the real index.html carries (checked against it in the last test
 * of this block). */
describe("151 — the preview of a ready-made invitation", () => {
  const SHELL_IMG = SHELL.replace("</head>", `<meta property="og:image" content="/og-image.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:image" content="/og-image.png" />
</head>`);
  const BUCKET = "https://x.supabase.co/storage/v1/object/public/event-site/c1/";
  const withAnn = (announcements) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...EVENT, announcements }), { status: 200 }));
  };
  const og = (html, re) => (html.match(re) || [])[1];
  const OGI = /<meta property="og:image" content="([^"]*)"/;
  const TWI = /<meta name="twitter:image" content="([^"]*)"/;
  const OGW = /<meta property="og:image:width" content="([^"]*)"/;
  const OGH = /<meta property="og:image:height" content="([^"]*)"/;
  const go = async (path) => (await run(`https://plan.unica-events.co.il${path}`, htmlResponse(SHELL_IMG))).text();

  it("an uploaded image IS the invitation's picture, with its own size", async () => {
    withAnn({ invitation: { mode: "ready", ready: { kind: "image", src: BUCKET + "a.webp", width: 1080, height: 1920 } } });
    const html = await go("/invitation/tok12345");
    expect(og(html, OGI)).toBe(BUCKET + "a.webp");
    expect(og(html, TWI)).toBe(BUCKET + "a.webp");
    expect(og(html, OGW)).toBe("1080");
    expect(og(html, OGH)).toBe("1920");
    expect(html).toContain("<title>הזמנה · דנה &amp; יוסי</title>");
  });

  it("without a known size the product card's 1200x630 is dropped, not left lying", async () => {
    withAnn({ saveTheDate: { mode: "ready", ready: { kind: "image", src: BUCKET + "s.webp" } } });
    const html = await go("/save-the-date/tok12345");
    expect(og(html, OGI)).toBe(BUCKET + "s.webp");
    expect(html).not.toMatch(OGW);
    expect(html).not.toMatch(OGH);
  });

  it("each page takes its own kind's file — the save-the-date image is not the invitation's", async () => {
    withAnn({ saveTheDate: { mode: "ready", ready: { kind: "image", src: BUCKET + "s.webp" } } });
    expect(og(await go("/invitation/tok12345"), OGI)).toBe("/og-image.png");
  });

  it("a PDF keeps the site's own picture (a PDF cannot be an og:image), and the names still land", async () => {
    withAnn({ invitation: { mode: "ready", ready: { kind: "pdf", src: BUCKET + "a.pdf" } } });
    const html = await go("/invitation/tok12345");
    expect(og(html, OGI)).toBe("/og-image.png");
    expect(og(html, OGW)).toBe("1200");
    expect(html).toContain("<title>הזמנה · דנה &amp; יוסי</title>");
  });

  it("'design here' chosen: the file kept for later is not the preview", async () => {
    withAnn({ invitation: { mode: "design", ready: { kind: "image", src: BUCKET + "a.webp" } } });
    expect(og(await go("/invitation/tok12345"), OGI)).toBe("/og-image.png");
  });

  it("an address outside this project's bucket is never handed to a crawler", async () => {
    for (const src of ["https://evil.example/x.png", "https://x.supabase.co/storage/v1/object/public/event-album/c1/a.webp",
      `${BUCKET}a.webp" onload="x`, "javascript:alert(1)", "data:image/webp;base64,AA"]) {
      withAnn({ invitation: { mode: "ready", ready: { kind: "image", src } } });
      expect(og(await go("/invitation/tok12345"), OGI), src).toBe("/og-image.png");
    }
  });

  it("the site's own link (/invite) is untouched by an invitation upload", async () => {
    withAnn({ invitation: { mode: "ready", ready: { kind: "image", src: BUCKET + "a.webp" } } });
    expect(og(await go("/invite/tok12345"), OGI)).toBe("/og-image.png");
  });

  it("the image tags above are the real shell's", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    for (const tag of ['<meta property="og:image" content="', '<meta property="og:image:width" content="',
                       '<meta property="og:image:height" content="', '<meta name="twitter:image" content="']) {
      expect(src, tag).toContain(tag);
    }
  });
});
