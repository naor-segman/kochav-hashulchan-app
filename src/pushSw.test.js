// 166 — the service worker's push handlers (public/push-sw.js), run in a fake
// worker scope; and the Workbox config that pulls them into the real worker.
// The real worker with a synthetic PushEvent is qa/pushSw.mjs.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";

const SRC = readFileSync("public/push-sw.js", "utf8");
const vite = readFileSync("vite.config.js", "utf8");

function worker({ windows = [] } = {}) {
  const handlers = {};
  const shown = [];
  const opened = [];
  const self = {
    location: { origin: "https://plan.unica-events.co.il" },
    addEventListener: (t, f) => { handlers[t] = f; },
    registration: { showNotification: vi.fn(async (title, opts) => { shown.push({ title, opts }); }) },
    clients: {
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async (u) => { opened.push(u); return {}; }),
    },
  };
  new Function("self", SRC)(self);
  const fire = async (type, init) => {
    let wait;
    handlers[type]({ ...init, waitUntil: (p) => { wait = p; } });
    await wait;
  };
  const push = (data) => fire("push", { data: data === undefined ? null : {
    json: () => (typeof data === "string" ? JSON.parse(data) : data),
    text: () => (typeof data === "string" ? data : JSON.stringify(data)),
  } });
  const click = (url) => {
    const n = { data: { url }, close: vi.fn() };
    return fire("notificationclick", { notification: n }).then(() => n);
  };
  return { handlers, shown, opened, push, click, self };
}

describe("push-sw.js — push", () => {
  it("shows the summary: title, body, RTL Hebrew, one tag", async () => {
    const w = worker();
    await w.push({ title: "החתונה — סיכום היום", body: "3 אישרו · 1 לא מגיעים", url: "/events/e1", tag: "daily-summary" });
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0].title).toBe("החתונה — סיכום היום");
    expect(w.shown[0].opts).toMatchObject({ body: "3 אישרו · 1 לא מגיעים", lang: "he", dir: "rtl", tag: "daily-summary", data: { url: "/events/e1" } });
    expect(w.shown[0].opts.icon).toBe("/pwa-192x192.png");
  });

  it("an empty push, plain text, or junk still shows a calm notification", async () => {
    const w = worker();
    await w.push(undefined);
    expect(w.shown[0].title).toBe("סיכום היום");
    const t = worker();
    t.handlers.push({ data: { json: () => { throw new Error("not json"); }, text: () => "שלום" }, waitUntil: () => {} });
    expect(t.shown[0]).toMatchObject({ title: "סיכום היום", opts: { body: "שלום" } });
    const j = worker();
    await j.push({ title: 7, body: { x: 1 }, url: 9 });
    expect(j.shown[0]).toMatchObject({ title: "סיכום היום", opts: { body: "", data: { url: "/app" } } });
  });

  it("a foreign or scripted url never survives into the notification", async () => {
    for (const url of ["https://evil.example/x", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "events/e1"]) {
      const w = worker();
      await w.push({ title: "x", body: "y", url });
      expect(w.shown[0].opts.data.url, url).toBe("/app");
    }
  });

  it("long text is cut", async () => {
    const w = worker();
    await w.push({ title: "א".repeat(500), body: "ב".repeat(1000) });
    expect(w.shown[0].title.length).toBe(120);
    expect(w.shown[0].opts.body.length).toBe(400);
  });
});

describe("push-sw.js — notificationclick", () => {
  it("no window open: opens the event's page on this site", async () => {
    const w = worker();
    const n = await w.click("/events/e1");
    expect(n.close).toHaveBeenCalled();
    expect(w.opened).toEqual(["https://plan.unica-events.co.il/events/e1"]);
  });

  it("the app already open: navigates that window and focuses it, opens nothing new", async () => {
    const win = { url: "https://plan.unica-events.co.il/app", focus: vi.fn(async () => win), navigate: vi.fn(async () => win) };
    const w = worker({ windows: [win] });
    await w.click("/events/e1");
    expect(win.navigate).toHaveBeenCalledWith("https://plan.unica-events.co.il/events/e1");
    expect(win.focus).toHaveBeenCalled();
    expect(w.opened).toEqual([]);
  });

  it("a window that cannot be navigated (uncontrolled) is still focused", async () => {
    const win = { url: "https://plan.unica-events.co.il/app", focus: vi.fn(async () => win), navigate: vi.fn(async () => { throw new TypeError("not controlled"); }) };
    const w = worker({ windows: [win] });
    await w.click("/events/e1");
    expect(win.focus).toHaveBeenCalled();
  });

  it("a stored foreign url opens the app's own list", async () => {
    const w = worker();
    await w.click("https://evil.example/");
    expect(w.opened).toEqual(["https://plan.unica-events.co.il/app"]);
  });
});

describe("the worker config", () => {
  it("Workbox imports push-sw.js into the generated worker", () => {
    expect(vite).toMatch(/importScripts:\s*\['push-sw\.js'\]/);
  });
  it("the script never types the brand (COMPANY.name is the only source)", () => {
    expect(SRC).not.toMatch(/Unica|יוניקה/);
  });
});
