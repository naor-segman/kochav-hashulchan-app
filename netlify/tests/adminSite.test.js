import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";

/* The admin panel's own site (WORKPLAN 176, spec §7, §10.4).
 *
 * admin-site/netlify.toml is the second Netlify site's only config, and like
 * the customer site's it is read by a stage that never runs here. Every value
 * is pinned, so a "small tidy-up" that loosens the CSP, drops noindex, moves
 * the SPA fallback above the `/` redirect or points `publish` at the wrong
 * folder fails here instead of in production. */

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

/* Enough TOML for this file: [table], [[array-of-tables]], [sub.table] and
 * `key = "string"` / `key = number`. Comment lines are skipped. */
function parseToml(text) {
  const out = {};
  let cur = out;
  let lastArrayItem = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let m;
    if ((m = line.match(/^\[\[([\w.]+)\]\]$/))) {
      (out[m[1]] ||= []).push((lastArrayItem = {}));
      cur = lastArrayItem;
    } else if ((m = line.match(/^\[([\w.]+)\]$/))) {
      const [head, sub] = m[1].split(".");
      if (sub && lastArrayItem && Array.isArray(out[head])) cur = (lastArrayItem[sub] ||= {});
      else if (sub) cur = ((out[head] ||= {})[sub] ||= {});
      else { cur = (out[head] ||= {}); lastArrayItem = null; }
    } else if ((m = line.match(/^([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|(\d+)|(true|false))$/))) {
      cur[m[1]] = m[2] !== undefined ? m[2] : m[3] !== undefined ? Number(m[3]) : m[4] === "true";
    } else {
      throw new Error(`unparsed TOML line: ${line}`);
    }
  }
  return out;
}

const toml = parseToml(read("admin-site/netlify.toml"));
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://dtvumvfeeldhwrsnebsh.supabase.co; font-src 'self'; connect-src 'self' https://dtvumvfeeldhwrsnebsh.supabase.co wss://dtvumvfeeldhwrsnebsh.supabase.co; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'";

describe("admin-site/netlify.toml", () => {
  it("builds the admin site from the repo root and publishes dist", () => {
    expect(toml.build.command).toBe("cd .. && npm ci --no-audit --no-fund && npm run build:admin");
    expect(toml.build.publish).toBe("dist");
    expect(toml.build.environment.NODE_VERSION).toBe("20");
  });

  it("redirects / to the dashboard first, and the SPA fallback is the LAST rule", () => {
    const r = toml.redirects;
    // forced: Netlify skips a non-forced rule for a path a file answers, and
    // dist/index.html answers `/` (review 13.12).
    expect(r[0]).toEqual({ from: "/", to: "/admin/dashboard", status: 302, force: true });
    expect(r.at(-1)).toEqual({ from: "/*", to: "/index.html", status: 200 });
    expect(r).toHaveLength(2);
  });

  it("every response carries the strict headers, exactly", () => {
    const all = toml.headers.find(h => h.for === "/*").values;
    expect(all).toEqual({
      "Content-Security-Policy": CSP,
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
      "Strict-Transport-Security": "max-age=31536000",
    });
  });

  it("pages are no-store: the SPA's routes and index.html", () => {
    expect(toml.headers.find(h => h.for === "/admin/*").values).toEqual({ "Cache-Control": "no-store" });
    expect(toml.headers.find(h => h.for === "/index.html").values).toEqual({ "Cache-Control": "no-store" });
  });

  it("no path gets the same header from two blocks — Netlify may merge them (review 13.12)", () => {
    // "/*" and "/assets/*" both setting Cache-Control gave an asset
    // "no-store" AND "immutable"; which one wins on Netlify was never verified.
    const glob = (p) => new RegExp("^" + p.replace(/[.]/g, "\\.").replace(/\*/g, ".*") + "$");
    const paths = ["/", "/index.html", "/admin/dashboard", "/admin/events/x", "/assets/index-AbC123.js", "/assets/x.css", "/fonts/os-hebrew-400.woff2", "/robots.txt", "/favicon.svg"];
    const clashes = [];
    for (const path of paths) {
      const seen = {};
      for (const h of toml.headers.filter(b => glob(b.for).test(path))) {
        for (const k of Object.keys(h.values)) {
          if (seen[k]) clashes.push(`${path}: ${k} from ${seen[k]} and ${h.for}`);
          seen[k] = h.for;
        }
      }
    }
    expect(clashes).toEqual([]);
  });

  it("the CSP allows scripts from the site only — no inline, no eval, no third party", () => {
    const script = CSP.split("; ").find(d => d.startsWith("script-src"));
    expect(script).toBe("script-src 'self'");
  });

  it("hashed assets are cached for a year", () => {
    expect(toml.headers.find(h => h.for === "/assets/*").values["Cache-Control"]).toBe("public, max-age=31536000, immutable");
  });

  it("there is no edge-functions folder under the admin site (the Deno bundler never runs for it)", () => {
    expect(existsSync(new URL("../../admin-site/netlify/edge-functions", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../../admin-site/netlify", import.meta.url))).toBe(false);
  });
});

describe("admin-site/index.html and public/", () => {
  const html = read("admin-site/index.html");

  it("is Hebrew, right to left, and asks not to be indexed", () => {
    expect(html).toMatch(/<html lang="he" dir="rtl">/);
    expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);
  });

  it("has no inline script and no manifest (script-src 'self', no service worker)", () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0][1]).toMatch(/src="\/src\/admin\/main\.jsx"/);
    expect(scripts[0][2].trim()).toBe("");
    expect(html).not.toMatch(/manifest/);
  });

  it("robots.txt disallows everything", () => {
    expect(read("admin-site/public/robots.txt")).toMatch(/^User-agent: \*\nDisallow: \/$/m);
  });

  it("carries the product favicon", () => {
    expect(read("admin-site/public/favicon.svg")).toBe(read("public/favicon.svg"));
  });
});

describe("the admin build", () => {
  const pkg = JSON.parse(read("package.json"));
  const cfg = read("vite.admin.config.js");

  it("has build:admin and dev:admin scripts on vite.admin.config.js", () => {
    expect(pkg.scripts["build:admin"]).toBe("vite build --config vite.admin.config.js");
    expect(pkg.scripts["dev:admin"]).toBe("vite --config vite.admin.config.js");
  });

  it("swaps lib/supabase.js for the admin client, and registers no service worker", () => {
    expect(cfg).toMatch(/lib\\\/supabase\\\.js\$\/, replacement: resolve\(REPO, "src\/admin\/lib\/adminClient\.js"\)/);
    expect(cfg).not.toMatch(/from ["']vite-plugin-pwa["']/);
  });

  it("the alias regex catches every way the screens import the client, and nothing else", () => {
    const re = /^(.*\/)?lib\/supabase\.js$/;
    for (const s of ["../../lib/supabase.js", "../lib/supabase.js", "/src/lib/supabase.js"]) expect(re.test(s), s).toBe(true);
    for (const s of ["../lib/adminClient.js", "../../lib/supabaseHelpers.js", "@supabase/supabase-js"]) expect(re.test(s), s).toBe(false);
  });

  it("admin-site/dist is ignored by git and eslint", () => {
    expect(read(".gitignore")).toMatch(/^admin-site\/dist\/$/m);
    expect(read("eslint.config.js")).toMatch(/globalIgnores\(\[[^\]]*'admin-site\/dist'/);
  });
});
