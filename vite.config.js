import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * Emit one real HTML document per indexable route, plus sitemap.xml.
 * Checklist 87 (the SEO gap) and 52.
 *
 * Measured in a browser on 10.9: /home, /pricing and all six /services/* served
 * the SAME <title>, the SAME description and no canonical — one index.html, as
 * every SPA does. Six landing pages built to be found on "סידורי הושבה" and
 * "אישורי הגעה" looked to Google like one page, and a WhatsApp preview of any of
 * them showed the generic site title.
 *
 * WHY STATIC FILES AND NOT AN EDGE FUNCTION. netlify/edge-functions/invite-og.js
 * does this at the edge, and it has to — the invite title depends on a token and
 * a database row. These eight routes are FIXED, so the correct document can be
 * written at build time, which costs nothing per request, needs no Supabase
 * round trip, cannot fail at runtime, and — the reason that decides it — never
 * touches the Deno bundler, the one stage of the deploy that does not run
 * locally and that killed every build of this branch for eleven days.
 *
 * Netlify's `/*` → `/index.html` rule has no `force`, so a real file at
 * dist/services/seating/index.html wins over the fallback and the crawler gets a
 * correct <head> without running any JavaScript.
 *
 * It is `enforce: 'post'`, which puts it after vite-plugin-pwa — deliberately.
 * Workbox's globPatterns match '**\/*.html', so running first would precache
 * eight near-identical copies of index.html into every installed app.
 */
function seoPages() {
  let outDir = 'dist'
  const esc = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

  return {
    name: 'seo-pages',
    apply: 'build',
    enforce: 'post',
    configResolved(config) { outDir = config.build.outDir },
    async closeBundle() {
      const { SEO_PAGES, pageTitle, pageCanonical } = await import('./src/data/seo.js')
      const { COMPANY } = await import('./src/data/company.js')
      const shell = await readFile(join(outDir, 'index.html'), 'utf8')

      for (const page of SEO_PAGES) {
        const t = esc(pageTitle(page))
        const d = esc(page.description)
        const c = esc(pageCanonical(page))

        /* Replacement FUNCTIONS, never strings. String.prototype.replace expands
           `$&`, "$`", `$'` and `$1` inside a string replacement AFTER escaping —
           that is bug class 8 in CLAUDE.md, and it is how invite-og.js let a
           host-controlled name pull raw page HTML into an attribute. Nothing
           here is host-controlled today, but the shape is the bug. */
        let html = shell
          .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${t}</title>`)
          .replace(/(<meta name="description" content=")[^"]*(")/i, (_m, a, b) => a + d + b)
          .replace(/(<meta property="og:title" content=")[^"]*(")/i, (_m, a, b) => a + t + b)
          .replace(/(<meta property="og:description" content=")[^"]*(")/i, (_m, a, b) => a + d + b)
          .replace(/(<meta name="twitter:title" content=")[^"]*(")/i, (_m, a, b) => a + t + b)
          .replace(/(<meta name="twitter:description" content=")[^"]*(")/i, (_m, a, b) => a + d + b)
          // The share image as an ABSOLUTE url. index.html says "/og-image.png";
          // Open Graph asks for a full url, and WhatsApp's crawler shows no
          // image for a relative one — on every link anyone shares, the
          // invitations included, since they are served this same shell.
          .replace(/(<meta (?:property="og:image"|name="twitter:image") content=")\/(?!\/)/gi,
                   (_m, a) => a + COMPANY.site + '/')

        // Canonical and og:url are ADDED — index.html carries neither, which is
        // half of what the measurement found.
        html = html.replace(/<\/head>/i, () =>
          `  <link rel="canonical" href="${c}" />\n` +
          `    <meta property="og:url" content="${c}" />\n` +
          `  </head>`)

        const file = page.path === '/'
          ? join(outDir, 'index.html')
          : join(outDir, page.path, 'index.html')
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, html)
      }

      const lastmod = new Date().toISOString().slice(0, 10)
      const urls = SEO_PAGES
        .filter(p => p.sitemap !== false)
        .map(p => `  <url>\n    <loc>${esc(pageCanonical(p))}</loc>\n` +
                  `    <lastmod>${lastmod}</lastmod>\n` +
                  `    <priority>${p.priority || '0.5'}</priority>\n  </url>`)
        .join('\n')
      await writeFile(join(outDir, 'sitemap.xml'),
        `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`)

      console.log(`\nseo-pages  ${SEO_PAGES.length} documents + sitemap.xml`)
    },
  }
}

/**
 * Ask for the first screen's chunks from the HTML, by address (192 r3, the
 * P-11 regression — the reasoning is in src/routeChunks.js).
 *
 * After the bundle is generated this resolves every name in CHUNK_SOURCES to
 * its emitted chunk, the chunks that chunk imports statically (transitively)
 * and their CSS, and writes one inline script into index.html that preloads
 * the set for `location.pathname`. Done in generateBundle, before the files
 * are written, so the service worker's precache revision of index.html and
 * the SEO copies seoPages() makes from it all carry the script.
 */
function routePreload() {
  let root = ''
  return {
    name: 'route-preload',
    apply: 'build',
    enforce: 'post',
    configResolved(config) { root = config.root.replace(/\\/g, '/').replace(/\/?$/, '/') },
    async generateBundle(_options, bundle) {
      const { CHUNK_SOURCES, preloadScript } = await import('./src/routeChunks.js')
      const html = bundle['index.html']
      if (!html) return
      const chunks = Object.values(bundle).filter(c => c.type === 'chunk')
      const byFile = new Map(chunks.map(c => [c.fileName, c]))
      const entry = chunks.filter(c => c.isEntry).map(c => c.fileName)
      const files = {}
      for (const [name, src] of Object.entries(CHUNK_SOURCES)) {
        const own = chunks.find(c => c.facadeModuleId && c.facadeModuleId.replace(/\\/g, '/') === root + src)
        if (!own) this.error(`routePreload: no chunk for ${name} (${src}) — is it still loaded lazily?`)
        const out = new Set()
        const walk = (c) => {
          if (!c || out.has(c.fileName) || entry.includes(c.fileName)) return
          out.add(c.fileName)
          for (const css of c.viteMetadata?.importedCss || []) out.add(css)
          for (const f of c.imports) walk(byFile.get(f))
        }
        walk(own)
        files[name] = [...out]
      }
      // The entry's stylesheet first, on every address: the first paint waits
      // on it alone (routeChunks.js preloadScript).
      const lead = chunks.filter(c => c.isEntry).flatMap(c => [...(c.viteMetadata?.importedCss || [])])
      const tag = `<script>${preloadScript(files, lead)}</script>`
      // Right AFTER the entry's <script>: the entry is the one request
      // everything waits on, and over HTTP/1.1 (six connections) the script
      // placed first queued it behind 17 preloads. And BEFORE the stylesheet:
      // an inline script after a stylesheet waits for it to load, which held
      // every preload back by a whole round trip.
      const entryTag = /<script type="module"[^>]*><\/script>/
      if (!entryTag.test(String(html.source))) this.error('routePreload: no entry <script> in index.html')
      html.source = String(html.source).replace(entryTag, (m) => `${m}\n    ${tag}`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  test: {
    // A background agent may hold a git worktree under .claude/, which is INSIDE
    // the repo — and Vitest's default exclude covers only node_modules and .git,
    // so it globbed a second copy of every test and reported 98 files / 1884
    // tests. A doubled count is not cosmetic: it hides the real one, and it made
    // two unrelated failures appear out of a tree that was green.
    exclude: ["**/node_modules/**", "**/.git/**", "**/.claude/**", "**/dist/**", "legacy/**"],
    // The gate must not depend on how busy the machine is. At the default 5s,
    // the same tree passed alone and failed 2–6 tests while review agents ran
    // beside it (29.9: the seating fuzz, workQueue, the entrance walk-in) —
    // each took ~5.2s under load and ~1s without. A real hang still fails.
    testTimeout: 20000,
    // The suite is 459 pure-function tests and they stay in the DEFAULT `node`
    // environment — booting jsdom for `parseGuestList` costs ~1s per file and
    // buys nothing. Component tests opt IN, one file at a time, with a
    // `// @vitest-environment jsdom` docblock on line 1.
    //
    // Why the docblock and not `environmentMatchGlobs`: that option was REMOVED
    // in Vitest 4 and this repo is on 4.1.10. Measured, not assumed — a config
    // carrying `environmentMatchGlobs: [['**/*.dom.test.jsx', 'jsdom']]` ran the
    // matching file with `typeof document === "undefined"`, with no warning and
    // no error. A config key that is silently ignored is worse than no config.
    //
    // There is deliberately no `setupFiles` either: setup files run for EVERY
    // test file, so a global jest-dom + cleanup setup would tax all 30 node
    // suites for the benefit of six. The component tests import
    // `src/test/dom.js`, which does the same work only where it is used.
    css: {
      // CSS Modules only mean anything in a test if they are actually compiled.
      // With CSS processing off (the default) Vitest returns a Proxy where
      // `styles.anythingAtAllEvenTypos` yields a string — so bug class 9, a
      // renamed class leaving `styles.foo === undefined` and the element
      // rendering `class="undefined"` with no error, is INVISIBLE to a test.
      // Measured both ways: proxy → `styles.nope === "_nope_d09720"`; compiled →
      // `styles.nope === undefined`. Compiled is the only setting under which
      // the class-name assertions below can fail, so it is the one we use.
      // Scoped to `.module.` so global stylesheets are still skipped.
      include: [/\.module\./],
      modules: { classNameStrategy: "non-scoped" },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: 'Unica Plan — סידור הושבה',
        short_name: 'Unica Plan',
        description: 'אפליקציית סידור הושבה חכמה לאירועים ישראליים',
        theme_color: '#14161A',
        background_color: '#FFFFFF',
        display: 'standalone',
        // The installed app opens on the host's events, not on the marketing
        // page (192 PWA-04): a host working without an account met "מתכננים
        // אירוע?" and "התחילו חינם" on every launch, with nothing saying
        // "האירועים שלי". /app is the event list, or the start form when there
        // are none. `id` keeps the identity existing installs were given by
        // the old start_url, so they update instead of becoming a second app.
        id: '/',
        start_url: '/app',
        lang: 'he',
        dir: 'rtl',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // The glob above matches EVERY emitted chunk, which quietly undid every
        // lazy import: the precache manifest carried AdminApp-*.js (69 kB),
        // AdminApp-*.css (68 kB) and xlsx-*.js (425 kB), so first visit
        // downloaded 1.79 MB including 137 kB of admin panel for every paying
        // customer. Code-splitting held in the JS graph and was defeated by the
        // service worker.
        //
        // og-image.png (1200×630) is for link-preview CRAWLERS — WhatsApp,
        // Facebook — and no page of the app ever displays it, yet the png glob
        // put it in every install. jsQR stays: the door screen scans offline.
        //
        // fonts/frl-*.woff2: the serif was TTF until audit 3.10 (H7) and so
        // never matched the woff2 glob; as WOFF2 it would have slipped into
        // the precache. It is the landing page's display face and stays
        // runtime-cached below, as it always was.
        //
        // The UI face (Open Sans, os-*.woff2, 8 files, ~105 KB) IS precached
        // (192 PWA-10). Runtime caching never caught it: four of the files are
        // preloaded by index.html, i.e. fetched before the service worker
        // controls the page, so after the first visit every one of them failed
        // offline and the installed app fell back to another font.
        globIgnores: ['**/AdminApp-*.{js,css}', '**/xlsx-*.js', '**/og-image.png', 'fonts/frl-*.woff2'],
        // The admin panel is moving to its own site (WORKPLAN 176, spec §7).
        // Without this the worker answers every navigation — /admin included —
        // with the precached index.html, so once /admin/* redirects to the new
        // domain an installed customer app would keep opening the OLD panel
        // from cache and never see the redirect. It must ship before any redirect.
        navigateFallbackDenylist: [/^\/admin(\/|$)/],
        // The host's evening summary (WORKPLAN 166): the `push` and
        // `notificationclick` handlers, pulled into this generated worker as
        // they are. Nothing about precaching or the update flow changes; a
        // change to the file is picked up by the browser's own byte check of
        // imported scripts on the next update check.
        importScripts: ['push-sw.js'],
        // The self-hosted serif and the hero are what the landing page IS. They
        // are not matched by the glob (ignored above, or mp4/jpg), so the
        // installed app fell back to a system font and a blank hero offline.
        runtimeCaching: [
          {
            // The host's own events are NEVER answered from the cache (audit
            // SY-11, 11.12). Hydration, the foreground re-read and conflict
            // recovery all read them; a 5-minute-old copy served after a 5 s
            // timeout made a slow phone show — and merge against — the event
            // as it was before the other device's edit. Offline, the app
            // already has everything in localStorage, so the cache adds nothing.
            urlPattern: /^https:\/\/[^/]+\.supabase\.co\/rest\/v1\/events(\?|$)/i,
            handler: 'NetworkOnly',
          },
          {
            // Supabase GETs were cached for 24 HOURS behind a 5-second network
            // timeout. On any connection slower than that — venue wifi, the
            // case this product keeps designing around — hydration was served a
            // copy up to a day old, and mergeCloudWithLocal then treated that
            // stale row as the authoritative cloud side of a last-write-wins
            // comparison. This is user data, not an asset: a few minutes is the
            // most that is defensible.
            //
            // And only the DATA API (ב11). The old pattern matched every
            // supabase.co URL, so GET /auth/v1/user — the signed-in account's
            // identity — was stored in Cache Storage too, and a NetworkFirst
            // timeout could answer it for the previous person on a shared
            // device. Auth, storage and edge functions now go to the network.
            urlPattern: /^https:\/\/[^/]+\.supabase\.co\/rest\/v1\//i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-api',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 5 },
              networkTimeoutSeconds: 5,
            },
          },
          {
            // The self-hosted fonts and the hero footage, cached at runtime
            // rather than precached, so a first visit is not made to wait for
            // 2 MB of video before the page is usable.
            urlPattern: /\/(fonts|hero)\/.*\.(ttf|woff2?|mp4|jpe?g|png|webp)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'kochav-media',
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // The product screenshots are RETAKEN under the same file names
            // whenever a screen changes (WORKPLAN 105). Cache-first kept the old
            // picture for up to 30 days for anyone who had visited — the owner
            // included, who would read it as a deploy that did not land. Show
            // the cached copy at once, fetch the new one behind it.
            urlPattern: /\/shots\/.*\.(jpe?g|png|webp)$/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'kochav-shots',
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
    routePreload(),
    seoPages(),
  ],
})
