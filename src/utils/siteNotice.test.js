import { describe, it, expect, vi } from "vitest";
import {
  parseNotice, isAllowedNoticeLink, isDismissed, dismissNotice, isDismissible,
  readNoticeCache, writeNoticeCache, NOTICE_CACHE_KEY, NOTICE_DISMISS_KEY, NOTICE_CACHE_MS,
  NOTICE_SITE_PREFIX, NOTICE_SUPPORT_MAILTO,
} from "./siteNotice.js";

/* The customer-side half of the owner's notice (176, spec night2 §6.1). */

const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); } };
const N = (over = {}) => ({ version: 3, kind: "info", message: "שדרגנו את סידור ההושבה", link_url: null, link_label: null, ends_at: null, ...over });

describe("parseNotice", () => {
  it("accepts the server's public shape", () => {
    expect(parseNotice(N())).toEqual({ version: 3, kind: "info", message: "שדרגנו את סידור ההושבה", link_url: null, link_label: null, ends_at: null });
  });
  it("null, arrays, strings, unknown kinds, empty or missing messages are nothing", () => {
    for (const bad of [null, undefined, "x", 3, [], N({ kind: "danger" }), N({ kind: "INFO" }), N({ message: "   " }), N({ message: 7 }), N({ version: "x" })]) {
      expect(parseNotice(bad)).toBeNull();
    }
  });
  it("caps the text at 240 characters (counting characters, not UTF-16 units)", () => {
    const long = "א".repeat(300);
    expect([...parseNotice(N({ message: long })).message]).toHaveLength(240);
    const emoji = "🎉".repeat(250);
    expect([...parseNotice(N({ message: emoji })).message]).toHaveLength(240);
  });
  it("a notice whose window has closed is nothing — a cached one included", () => {
    const now = Date.parse("2026-12-14T10:00:00Z");
    expect(parseNotice(N({ ends_at: "2026-12-14T09:59:59Z" }), now)).toBeNull();
    expect(parseNotice(N({ ends_at: "2026-12-14T10:00:01Z" }), now)?.ends_at).toBe("2026-12-14T10:00:01Z");
    expect(parseNotice(N({ ends_at: "not a date" }), now)).toBeNull();
  });
  it("keeps only a link to the site or the support mailto; a bad one is dropped, the message stays", () => {
    const site = parseNotice(N({ link_url: NOTICE_SITE_PREFIX + "pricing", link_label: "למחירים" }));
    expect(site.link_url).toBe("https://plan.unica-events.co.il/pricing");
    expect(site.link_label).toBe("למחירים");
    expect(parseNotice(N({ link_url: NOTICE_SUPPORT_MAILTO })).link_label).toBe("כתבו לנו");
    for (const bad of ["https://evil.example/", "javascript:alert(1)", "http://plan.unica-events.co.il/x",
      "https://plan.unica-events.co.il.evil.example/", "https://plan.unica-events.co.il", NOTICE_SUPPORT_MAILTO.replace("plansupport@", "someone@"),
      "https://plan.unica-events.co.il/a b", "https://plan.unica-events.co.il/\"onmouseover=x"]) {
      const p = parseNotice(N({ link_url: bad, link_label: "x" }));
      expect(p.link_url, bad).toBeNull();
      expect(p.link_label).toBeNull();
      expect(p.message).toBe("שדרגנו את סידור ההושבה");
    }
  });
  it("the link label is capped at 40", () => {
    expect([...parseNotice(N({ link_url: NOTICE_SUPPORT_MAILTO, link_label: "ב".repeat(60) })).link_label]).toHaveLength(40);
  });
  it("matches the server's CHECK literally", () => {
    expect(NOTICE_SITE_PREFIX).toBe("https://plan.unica-events.co.il/");
    expect(NOTICE_SUPPORT_MAILTO.split(":")).toEqual(["mailto", "plansupport@unica-events.co.il"]);
    expect(isAllowedNoticeLink(null)).toBe(false);
  });
});

describe("dismissal is by version", () => {
  it("a closed notice stays closed; a new version shows again", () => {
    const st = memStore();
    expect(isDismissed(N(), st)).toBe(false);
    dismissNotice(N(), st);
    expect(st.m.get(NOTICE_DISMISS_KEY)).toBe("3");
    expect(isDismissed(N(), st)).toBe(true);
    expect(isDismissed(N({ version: 4 }), st)).toBe(false);
  });
  it("maintenance can never be closed", () => {
    const st = memStore();
    const m = parseNotice(N({ kind: "maintenance" }));
    expect(isDismissible(m)).toBe(false);
    dismissNotice(m, st);
    expect(st.m.size).toBe(0);
    st.setItem(NOTICE_DISMISS_KEY, "3");
    expect(isDismissed(m, st)).toBe(false);
  });
  it("storage that throws, or no storage, breaks nothing", () => {
    expect(() => dismissNotice(N(), throwing)).not.toThrow();
    expect(isDismissed(N(), throwing)).toBe(false);
    expect(isDismissed(N(), null)).toBe(false);
    expect(() => dismissNotice(N(), null)).not.toThrow();
  });
});

describe("the five-minute cache", () => {
  it("fresh within five minutes, stale after, and null is a cacheable answer", () => {
    const st = memStore();
    const t0 = 1_000_000;
    writeNoticeCache(N(), st, t0);
    expect(JSON.parse(st.m.get(NOTICE_CACHE_KEY)).at).toBe(t0);
    expect(readNoticeCache(st, t0 + NOTICE_CACHE_MS - 1)).toEqual({ fresh: true, data: N() });
    expect(readNoticeCache(st, t0 + NOTICE_CACHE_MS).fresh).toBe(false);
    writeNoticeCache(null, st, t0);
    expect(readNoticeCache(st, t0 + 1)).toEqual({ fresh: true, data: null });
  });
  it("a clock that went backwards is not fresh", () => {
    const st = memStore();
    writeNoticeCache(N(), st, 5000);
    expect(readNoticeCache(st, 4000).fresh).toBe(false);
  });
  it("garbage, throwing storage and no storage read as empty", () => {
    const st = memStore();
    st.setItem(NOTICE_CACHE_KEY, "{not json");
    expect(readNoticeCache(st)).toEqual({ fresh: false, data: null });
    st.setItem(NOTICE_CACHE_KEY, JSON.stringify({ data: N() }));
    expect(readNoticeCache(st).fresh).toBe(false);
    expect(readNoticeCache(throwing)).toEqual({ fresh: false, data: null });
    expect(readNoticeCache(null)).toEqual({ fresh: false, data: null });
    expect(() => writeNoticeCache(N(), throwing)).not.toThrow();
  });
});

describe("the support link is the one the server accepts (review 14.12)", () => {
  it("equals the literal in the migration's CHECK, and ignores VITE_SUPPORT_EMAIL", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(`${process.cwd()}/supabase/migrations/20261214200100_admin_ops_2.sql`, "utf8");
    const literals = [...sql.matchAll(/'(mailto:[^']+)'/g)].map((m) => m[1]);
    expect(literals.length).toBeGreaterThanOrEqual(2);
    vi.stubEnv("VITE_SUPPORT_EMAIL", "someone@example.com");
    vi.resetModules();
    const mod = await import("./siteNotice.js");
    vi.unstubAllEnvs();
    for (const l of literals) expect(mod.NOTICE_SUPPORT_MAILTO).toBe(l);
    expect(mod.isAllowedNoticeLink(literals[0])).toBe(true);
  });
});

describe("noticeShowsOn — the paths the bar stays off (review, 14.12)", async () => {
  const { noticeShowsOn } = await import("./siteNotice.js");
  it("off on /admin, the door, its alias and the guest previews", () => {
    for (const p of ["/admin", "/admin/notice", "/events/x/entrance", "/events/x/checkin/", "/events/x/preview-site", "/events/x/preview-announce/rsvp"]) {
      expect(noticeShowsOn(p), p).toBe(false);
    }
  });
  it("on everywhere else, including look-alike paths", () => {
    for (const p of ["/", "/app", "/administration-help", "/events/x", "/events/x/site", "/events/x/entrance-guide", "/events/x/announce"]) {
      expect(noticeShowsOn(p), p).toBe(true);
    }
    expect(noticeShowsOn(undefined)).toBe(false);
  });
});
