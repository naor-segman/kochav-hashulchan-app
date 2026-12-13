import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/* The app shell (index.html) and the service-worker config in vite.config.js.
 * Neither is code a unit test can run, so these read the files — but they
 * assert the SHAPE that matters, not a string that happens to be there. */

const html = readFileSync("index.html", "utf8");
const vite = readFileSync("vite.config.js", "utf8");

describe("index.html: Google Fonts never block first render (סב58)", () => {
  const FONTS = /fonts\.googleapis\.com\/css2/;
  const outsideNoscript = html.replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");
  const links = (src) => [...src.matchAll(/<link\b[^>]*>/gi)].map(m => m[0]).filter(l => FONTS.test(l));

  it("has no render-blocking stylesheet link to fonts.googleapis.com", () => {
    // Measured 1.10: with the font CSS request stalled 8 s, first paint came at
    // 8.2 s. A rel="stylesheet" in <head> blocks rendering until it loads.
    for (const l of links(outsideNoscript)) expect(l).not.toMatch(/rel="stylesheet"/);
  });

  it("preloads the font CSS and turns it into a stylesheet on load", () => {
    const pre = links(outsideNoscript);
    expect(pre).toHaveLength(1);
    expect(pre[0]).toMatch(/rel="preload"/);
    expect(pre[0]).toMatch(/as="style"/);
    expect(pre[0]).toMatch(/onload="this\.onload=null;this\.rel='stylesheet'"/);
  });

  it("still loads the fonts without JavaScript, from the same URL", () => {
    const ns = html.match(/<noscript>([\s\S]*?)<\/noscript>/i)?.[1] ?? "";
    const fallback = links(ns);
    expect(fallback).toHaveLength(1);
    expect(fallback[0]).toMatch(/rel="stylesheet"/);
    const href = (l) => l.match(/href="([^"]+)"/)[1];
    expect(href(fallback[0])).toBe(href(links(outsideNoscript)[0]));
  });
});

describe("vite.config.js: the Supabase runtime cache holds data reads only (ב11)", () => {
  // The literal from the `supabase-api` runtimeCaching entry, evaluated as the
  // RegExp workbox will use — so this tests the pattern, not its spelling.
  const block = vite.match(/urlPattern:\s*(\/\^https[^\n]*?supabase[^\n]*?\/i),[\s\S]{0,200}?cacheName: 'supabase-api'/);
  const pattern = block && new Function(`return ${block[1]}`)();

  it("is found", () => {
    expect(pattern).toBeInstanceOf(RegExp);
  });

  it("caches PostgREST reads", () => {
    expect(pattern.test("https://abcd.supabase.co/rest/v1/events?select=*")).toBe(true);
    expect(pattern.test("https://abcd.supabase.co/rest/v1/rpc/get_event_by_token")).toBe(true);
  });

  it("never caches auth — GET /auth/v1/user is the signed-in identity", () => {
    expect(pattern.test("https://abcd.supabase.co/auth/v1/user")).toBe(false);
    expect(pattern.test("https://abcd.supabase.co/auth/v1/token?grant_type=refresh_token")).toBe(false);
  });

  it("leaves storage and edge functions to the network", () => {
    expect(pattern.test("https://abcd.supabase.co/storage/v1/object/public/site/a.jpg")).toBe(false);
    expect(pattern.test("https://abcd.supabase.co/functions/v1/create-checkout")).toBe(false);
  });

  it("cannot be fooled by /rest/v1/ in a query string or another host", () => {
    expect(pattern.test("https://abcd.supabase.co/auth/v1/user?x=/rest/v1/")).toBe(false);
    expect(pattern.test("https://evil.example/x.supabase.co/rest/v1/events")).toBe(false);
  });
});

describe("vite.config.js: the host's events are never served from the cache (audit SY-11)", () => {
  // The first runtime rule wins in workbox; the events read must hit it before
  // the 5-minute NetworkFirst cache can answer with the copy from before the
  // other device's edit.
  const rules = [...vite.matchAll(/urlPattern:\s*(\/\^https[^\n]*?supabase[^\n]*?\/i),\s*\n\s*handler:\s*'(\w+)'/g)]
    .map(m => ({ re: new Function(`return ${m[1]}`)(), handler: m[2] }));
  const first = (url) => rules.find(r => r.re.test(url))?.handler;

  it("events reads go to the network only", () => {
    expect(first("https://abcd.supabase.co/rest/v1/events?select=*&user_id=eq.u1")).toBe("NetworkOnly");
    expect(first("https://abcd.supabase.co/rest/v1/events")).toBe("NetworkOnly");
  });

  it("other data reads keep the short cache", () => {
    expect(first("https://abcd.supabase.co/rest/v1/rpc/get_event_by_token")).toBe("NetworkFirst");
    expect(first("https://abcd.supabase.co/rest/v1/events_archive")).toBe("NetworkFirst");
  });
});

describe("vite.config.js: the service worker leaves /admin to the network (176)", () => {
  // The panel moves to its own site; a worker that answers /admin/* from the
  // precached shell would hide the redirect from every installed app.
  const raw = vite.match(/navigateFallbackDenylist:\s*\[([^\]\n]*)\]/)?.[1];
  const list = raw ? new Function(`return [${raw}]`)() : [];

  it("declares a denylist", () => {
    expect(list.length).toBeGreaterThan(0);
  });

  it("matches /admin and everything under it", () => {
    const hit = (p) => list.some(re => re.test(p));
    for (const p of ["/admin", "/admin/", "/admin/dashboard", "/admin/events/1"]) expect(hit(p), p).toBe(true);
  });

  it("does not swallow customer routes that merely start with the letters", () => {
    const hit = (p) => list.some(re => re.test(p));
    for (const p of ["/app", "/administration", "/adminx", "/", "/rsvp/abc"]) expect(hit(p), p).toBe(false);
  });
});

describe("vite.config.js: precache (סב58)", () => {
  const ignores = vite.match(/globIgnores:\s*(\[[^\]]*\])/)?.[1] ?? "[]";

  it("does not precache og-image.png — it is for link-preview crawlers only", () => {
    expect(ignores).toContain("'**/og-image.png'");
  });

  it("still precaches jsQR — the door screen scans offline", () => {
    expect(ignores).not.toMatch(/jsQR|jsqr/i);
  });

  /* Audit 3.10, H7: the serif became WOFF2, which the precache glob matches.
     It was always runtime-cached (the `fonts` rule below); measured on a
     build, dropping this ignore puts all three files into sw.js. */
  it("the self-hosted serif stays out of the precache, and the runtime rule still serves it", () => {
    expect(ignores).toContain("'fonts/frl-*.woff2'");
    const media = vite.match(/urlPattern:\s*\/(\\\/\(fonts\|hero\)[^\n]*?)\/i,/)?.[1];
    expect(media, "the fonts|hero runtime rule").toBeTruthy();
    const pattern = new RegExp(media, "i");
    expect(pattern.test("https://plan.example/fonts/frl-700.woff2")).toBe(true);
  });

  /* 192 PWA-10: the UI face is preloaded by index.html — fetched before the
     worker controls the page — so the runtime rule never cached it, and the
     installed app lost its font offline. It is precached now. */
  it("the UI face (Open Sans, os-*) is not ignored — it is precached", () => {
    expect(ignores).not.toContain("'fonts/*.woff2'");
    expect(ignores).not.toMatch(/fonts\/(os|\*)/);
  });
});

describe("vite.config.js: the installed app opens on the events (192 PWA-04)", () => {
  it("start_url is /app, and the id keeps existing installs one app", () => {
    expect(vite).toMatch(/start_url:\s*'\/app'/);
    expect(vite).toMatch(/\bid:\s*'\/'/);
  });
});
