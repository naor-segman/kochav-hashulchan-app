/* The admin panel as its own site (WORKPLAN 176, spec §6.1 / §7).

     npm run build:admin   → admin-site/dist   (Netlify base dir: admin-site)
     npm run dev:admin     → the same, served by Vite

   Same React, same tokens, same AdminApp as the customer app's /admin — but a
   separate bundle: no customer screen, no analytics, no service worker (there
   is no VitePWA here, so nothing registers one), and its own Supabase client.

   The one swap: every import of `…/lib/supabase.js` resolves to
   src/admin/lib/adminClient.js (session key 'unica-admin-auth', a flat 15 s
   deadline). The screens are not edited for it; inside the customer app the
   alias is absent and they use the customer client, which is accepted for
   the transition only (spec §6.1).

   index.html asks for /src/admin/main.jsx — a path above this root. The
   `/src/` alias maps it to the repo's src/ for the build; in dev the same
   alias turns it into a file Vite may serve (server.fs.allow is the repo).

   Fonts: global.css asks for /fonts/os-*.woff2 (the UI face). They are not
   duplicated into admin-site/public; this plugin copies them into dist/fonts
   at build time and serves them from ../public/fonts in dev. The serif
   (frl-*) is the landing page's face and is not shipped. */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = dirname(fileURLToPath(import.meta.url));
const ROOT = join(REPO, "admin-site");
const FONTS = join(REPO, "public", "fonts");
const UI_FONT = /^os-[a-z]+-\d{3}\.woff2$/;

function adminFonts() {
  let outDir = join(ROOT, "dist");
  return {
    name: "admin-fonts",
    configResolved(config) { outDir = config.build.outDir; },
    configureServer(server) {
      server.middlewares.use("/fonts/", (req, res, next) => {
        const name = decodeURIComponent((req.url || "").replace(/^\//, "").split("?")[0]);
        const file = join(FONTS, name);
        if (!UI_FONT.test(name) || !existsSync(file)) return next();
        res.setHeader("Content-Type", "font/woff2");
        createReadStream(file).pipe(res);
      });
    },
    async closeBundle() {
      const names = (await readdir(FONTS)).filter((n) => UI_FONT.test(n));
      if (names.length === 0) throw new Error("admin-fonts: no os-*.woff2 in public/fonts");
      await mkdir(join(outDir, "fonts"), { recursive: true });
      await Promise.all(names.map((n) => copyFile(join(FONTS, n), join(outDir, "fonts", n))));
    },
  };
}

export default defineConfig({
  root: ROOT,
  envDir: REPO,
  publicDir: join(ROOT, "public"),
  plugins: [react(), adminFonts()],
  resolve: {
    alias: [
      { find: /^(.*\/)?lib\/supabase\.js$/, replacement: resolve(REPO, "src/admin/lib/adminClient.js") },
      { find: /^\/src\//, replacement: resolve(REPO, "src") + "/" },
    ],
  },
  server: { fs: { allow: [REPO] } },
  build: {
    outDir: join(ROOT, "dist"),
    emptyOutDir: true,
  },
});
