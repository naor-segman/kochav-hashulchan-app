import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { JSDOM } from "jsdom";
import { CHUNK_SOURCES, ROUTE_TABLES, chunksFor, preloadScript } from "./routeChunks.js";
import { GUEST_ROUTE_PREFIXES, isGuestRoute } from "./utils/guestRoutes.js";

/* 192 r3 — the P-11 regression: the first screen's chunks are requested by
 * index.html, by address, beside the entry (vite.config.js routePreload). */

const lazySources = ["src/App.jsx", "src/GuestApp.jsx", "src/firstScreen.js"]
  .map((f) => readFileSync(f, "utf8")).join("\n");

describe("the table matches the router", () => {
  it("every chunk named is a module that exists and is loaded lazily, not statically", () => {
    for (const [name, src] of Object.entries(CHUNK_SOURCES)) {
      expect(existsSync(src), `${name}: ${src} does not exist`).toBe(true);
      const rel = src.replace(/^src\//, "");
      const leaf = rel.split("/").pop();
      expect(lazySources, `${name}: no import("…${leaf}") in App/GuestApp/firstScreen`)
        .toMatch(new RegExp(`import\\("\\./(screens/|components/layout/|screens/services/)?${leaf.replace(".", "\\.")}"\\)`));
    }
  });

  it("every name the route tables use is in CHUNK_SOURCES", () => {
    const names = [
      ...Object.values(ROUTE_TABLES.HOST).flat(), ...Object.values(ROUTE_TABLES.SERVICES),
      ...Object.values(ROUTE_TABLES.EVENT), ...Object.values(ROUTE_TABLES.GUEST),
    ];
    for (const n of names) expect(CHUNK_SOURCES, n).toHaveProperty(n);
  });

  it("the guest prefixes are utils/guestRoutes.js's, and the guest/host split agrees with isGuestRoute", () => {
    expect(Object.keys(ROUTE_TABLES.GUEST).sort()).toEqual([...GUEST_ROUTE_PREFIXES].sort());
    for (const p of ["/rsvp/abc", "/RSVP/abc", "/gift/t/wall", "/invitation/x", "/rsvp", "/rsvp/", "/services/rsvp",
      "/", "/login", "/events/e1", "/collab/t", "/entrance/t", "/events/e1/entrance"]) {
      expect(chunksFor(p)[0], p).toBe(isGuestRoute(p) ? "GuestApp" : "App");
    }
  });

  it("each address asks for its own screen", () => {
    expect(chunksFor("/rsvp/tok")).toEqual(["GuestApp", "RSVP"]);
    expect(chunksFor("/gift/tok/wall")).toEqual(["GuestApp", "GiftWall"]);
    expect(chunksFor("/save-the-date/tok")).toEqual(["GuestApp", "Announcement"]);
    expect(chunksFor("/")).toEqual(["App", "Landing"]);
    expect(chunksFor("/login")).toEqual(["App", "Login"]);
    expect(chunksFor("/app")).toEqual(["App", "Shell", "Dashboard"]);
    expect(chunksFor("/events/e1")).toEqual(["App", "Shell", "EventHub"]);
    expect(chunksFor("/events/e1/")).toEqual(["App", "Shell", "EventHub"]);
    expect(chunksFor("/events/e1/seating")).toEqual(["App", "Shell", "Seating"]);
    expect(chunksFor("/events/e1/entrance")).toEqual(["App", "Entrance"]);
    expect(chunksFor("/services/gifts")).toEqual(["App", "GiftsService"]);
    expect(chunksFor("/auth/callback")).toEqual(["App", "AuthCallback"]);
    // Unknown: the app alone — never a wrong screen.
    expect(chunksFor("/events/e1/no-such")).toEqual(["App"]);
    expect(chunksFor("/admin/users")).toEqual(["App"]);
    expect(chunksFor("/whatever")).toEqual(["App"]);
  });

  it("App.jsx and GuestApp.jsx can make every screen in the tables ready (screenReady)", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const block = app.slice(app.indexOf("const FIRST_SCREENS"));
    const hostNames = new Set([...Object.values(ROUTE_TABLES.HOST).flat(), ...Object.values(ROUTE_TABLES.SERVICES),
      ...Object.values(ROUTE_TABLES.EVENT), "AuthCallback"]);
    for (const n of hostNames) expect(block, `App.jsx FIRST_SCREENS lacks ${n}`).toMatch(new RegExp(`\\b${n}\\b`));
    const guest = readFileSync("src/GuestApp.jsx", "utf8");
    const gBlock = guest.slice(guest.indexOf("const SCREENS"));
    for (const n of new Set(Object.values(ROUTE_TABLES.GUEST))) expect(gBlock, `GuestApp.jsx SCREENS lacks ${n}`).toMatch(new RegExp(`\\b${n}\\b`));
  });
});

describe("the inline script index.html carries", () => {
  const files = {
    App: ["assets/App-1.js", "assets/shared-1.js", "assets/App-1.css"],
    GuestApp: ["assets/GuestApp-1.js", "assets/shared-1.js"],
    Shell: ["assets/Shell-1.js"],
    RSVP: ["assets/RSVPScreen-1.js", "assets/RSVPScreen-1.css", "assets/shared-1.js"],
    Login: ["assets/LoginScreen-1.js"],
  };
  const run = (path) => {
    const dom = new JSDOM("<!doctype html><head></head>", { url: "https://plan.example" + path, runScripts: "outside-only" });
    dom.window.eval(preloadScript(files));
    return [...dom.window.document.head.querySelectorAll("link")].map((l) => [l.rel, l.getAttribute("href"), l.getAttribute("as"), l.crossOrigin]);
  };

  it("on a guest page: the guest app and the screen, each file once, CSS as style preloads", () => {
    expect(run("/rsvp/abc")).toEqual([
      ["modulepreload", "/assets/GuestApp-1.js", null, ""],
      ["modulepreload", "/assets/shared-1.js", null, ""],
      ["modulepreload", "/assets/RSVPScreen-1.js", null, ""],
      ["preload", "/assets/RSVPScreen-1.css", "style", ""],
    ]);
  });
  it("on /login: the host app and the login screen, nothing of the guest pages", () => {
    const hrefs = run("/login").map((l) => l[1]);
    expect(hrefs).toEqual(["/assets/App-1.js", "/assets/shared-1.js", "/assets/App-1.css", "/assets/LoginScreen-1.js"]);
  });
  it("the entry's stylesheet is asked for first, on every address — the first paint waits on it alone", () => {
    for (const path of ["/rsvp/abc", "/login", "/", "/events/e1"]) {
      const dom = new JSDOM("<!doctype html><head></head>", { url: "https://plan.example" + path, runScripts: "outside-only" });
      dom.window.eval(preloadScript(files, ["assets/index-1.css"]));
      const links = [...dom.window.document.head.querySelectorAll("link")];
      expect(links[0].getAttribute("href"), path).toBe("/assets/index-1.css");
      expect([links[0].rel, links[0].getAttribute("as"), links[0].crossOrigin], path).toEqual(["preload", "style", ""]);
      expect(links.filter((l) => l.getAttribute("href") === "/assets/index-1.css"), path).toHaveLength(1);
    }
  });
  it("never throws into the page", () => {
    const dom = new JSDOM("<!doctype html><head></head>", { url: "https://plan.example/rsvp/x", runScripts: "outside-only" });
    dom.window.document.createElement = () => { throw new Error("no DOM"); };
    expect(() => dom.window.eval(preloadScript(files))).not.toThrow();
  });
});
