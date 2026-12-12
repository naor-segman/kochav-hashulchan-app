// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { MemoryRouter } from "react-router-dom";
import { render, act } from "./test/dom.js";
import { GUEST_ROUTE_PREFIXES } from "./utils/guestRoutes.js";

/* 192 P-11 / PWA-07 — what a guest's phone downloads and runs.
 *
 * P-11: App.jsx was in the entry chunk and mounted the host's event store and
 * cloud sync (useEvents) above every route, a guest's RSVP page included.
 * PWA-07: the service worker registered on the guest pages and pulled the
 * whole host app (2.1 MB, 187 requests) onto every guest's phone. */

// The static import closure of a module: `import … from "./x"` and
// `import "./x"`, never `import("./x")` (that is a chunk of its own).
function closure(entry) {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const m of src.matchAll(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?["'](\.{1,2}\/[^"']+)["']/gm)) {
      let f = normalize(join(dirname(file), m[1]));
      if (!existsSync(f) || !/\.(js|jsx)$/.test(f)) f = [".js", ".jsx"].map(x => f + x).find(existsSync);
      if (f && /\.(js|jsx)$/.test(f)) walk(f);
    }
  };
  walk(entry);
  return [...seen];
}

describe("the entry a guest downloads (192 P-11)", () => {
  const entry = closure("src/main.jsx");

  it("finds the entry's modules (the walk works)", () => {
    expect(entry).toContain("src/Root.jsx");
    expect(entry).toContain("src/components/consent/ConsentBanner.jsx");
  });

  it("does not hold the host app, its event store or its sync", () => {
    for (const f of ["src/App.jsx", "src/hooks/useEvents.js", "src/utils/cloudSync.js", "src/hooks/useAuth.js"]) {
      expect(entry, `${f} is in the entry chunk again`).not.toContain(f);
    }
  });

  it("nor does the guest pages' own chunk", () => {
    const guest = closure("src/GuestApp.jsx");
    for (const f of ["src/App.jsx", "src/hooks/useEvents.js", "src/utils/cloudSync.js", "src/hooks/useAuth.js"]) {
      expect(guest, f).not.toContain(f);
    }
  });
});

describe("a guest screen that reads the account has its provider (192 P-11)", () => {
  // EntranceScreen's share gate calls useAuth even in token mode; under the
  // guest table, with no provider above it, the greeter's page was the error
  // screen — found in the browser, not by the suite.
  it("every lazy screen in GuestApp that imports useAuth renders inside an AuthProvider", () => {
    const app = readFileSync("src/GuestApp.jsx", "utf8");
    const mods = [...app.matchAll(/lazy(?:Ready)?\(\(\) => import\("\.\/([^"]+)"\)\)/g)].map(m => `src/${m[1]}`);
    expect(mods.length).toBeGreaterThan(8);
    const bad = mods.filter(f => closure(f).includes("src/hooks/useAuth.js") && !/<AuthProvider>/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});

describe("the two route tables agree with the guest-route list", () => {
  const prefixes = (src) => new Set([...src.matchAll(/path="\/([a-z-]+)\/:token/g)].map(m => m[1]));
  it("GuestApp routes exactly the guest prefixes", () => {
    expect([...prefixes(readFileSync("src/GuestApp.jsx", "utf8"))].sort()).toEqual([...GUEST_ROUTE_PREFIXES].sort());
  });
  it("App.jsx routes none of them — Root never sends a guest address there", () => {
    expect([...prefixes(readFileSync("src/App.jsx", "utf8"))]).toEqual([]);
  });
});

/* PWA-07 — the guest pages register no service worker on a guest's phone. */
const registered = vi.fn();
vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: () => { registered(); return { needRefresh: [false, () => {}], updateServiceWorker: () => {} }; },
}));
vi.mock("./screens/RSVPScreen.jsx", () => ({ default: () => <main>rsvp page</main> }));
vi.mock("./lib/analytics.js", () => ({ trackPageview: () => {}, identifyUser: () => {} }));
const { default: GuestApp } = await import("./GuestApp.jsx");
const { SITE_WORKER_MARK, mayRemoveGuestWorker } = await import("./hooks/useAppUpdate.js");

const unregister = vi.fn(async () => true);
beforeEach(() => {
  registered.mockReset();
  unregister.mockReset();
  localStorage.clear();
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistrations: async () => [{ unregister }] },
  });
});
const open = async () => {
  render(<MemoryRouter initialEntries={["/rsvp/tok123"]}><GuestApp /></MemoryRouter>);
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
};

describe("a guest page installs nothing on a guest's phone (192 PWA-07)", () => {
  it("no service worker registration — and one an earlier visit left is removed", async () => {
    await open();
    expect(document.body.textContent).toContain("rsvp page");
    expect(registered).not.toHaveBeenCalled();
    expect(unregister).toHaveBeenCalled();
  });

  it("the host's own device keeps its worker and its update checks", async () => {
    localStorage.setItem("kochav_hashulchan_v1", JSON.stringify({ events: [{ id: "e1" }] }));
    await open();
    expect(registered).toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
  });

  it("leaves alone a worker the site's own pages registered (verifier, PWA-07 regression)", async () => {
    // A visitor on the landing page: no events, no session, but the site's
    // pages registered the worker. Opening a guest link must not remove it.
    localStorage.setItem(SITE_WORKER_MARK, "1");
    await open();
    expect(registered).not.toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
  });

  it("a guest page inside a frame never removes the worker of the page around it", () => {
    // /sample-invitation shows /invite/sample in an iframe.
    const framed = { self: {}, top: {} };
    expect(mayRemoveGuestWorker(framed, localStorage)).toBe(false);
    const top = {}; top.self = top; top.top = top;
    expect(mayRemoveGuestWorker(top, localStorage)).toBe(true);
  });

  it("a signed-in host with no events yet counts as the host's device too", async () => {
    localStorage.setItem("sb-abc-auth-token", "{}");
    await open();
    expect(registered).toHaveBeenCalled();
  });
});
