import { describe, it, expect } from "vitest";
import { purgeHealth, purgeNeedsLook, purgeHttpRows, bucketLabel, mb, PURGE_FRESH_MS } from "./health.js";

/* The nightly purge's verdict (176, spec night2 §2.3, D14): from the
   function's own heartbeat and pg_net's answers — never from cron alone, and
   "unknown" is never "ok". */
const NOW = Date.parse("2026-12-14T08:00:00Z");
const ago = (h) => new Date(NOW - h * 36e5).toISOString();
const H = (purge) => ({ purge: { heartbeat: null, cron_last: null, http: null, ...purge } });
const hb = (hoursAgo, ok = true, files = 12) => ({ ok, at: ago(hoursAgo), detail: { files_removed: files } });

describe("purgeHealth — the matrix", () => {
  it("ok: a fresh ok heartbeat, answers 2xx", () => {
    expect(purgeHealth(H({ heartbeat: hb(7), http: [{ at: ago(7), status_code: 200 }] }), NOW)).toEqual({ verdict: "ok", at: ago(7), files: 12, code: null });
  });
  it("ok without pg_net (it prunes after ~6 h)", () => {
    expect(purgeHealth(H({ heartbeat: hb(20), http: [] }), NOW).verdict).toBe("ok");
    expect(purgeHealth(H({ heartbeat: hb(20) }), NOW).verdict).toBe("ok");
  });
  it("failed by the heartbeat", () => {
    expect(purgeHealth(H({ heartbeat: hb(7, false) }), NOW)).toMatchObject({ verdict: "failed", at: ago(7) });
  });
  it("failed by a non-2xx answer newer than the last ok heartbeat", () => {
    const r = purgeHealth(H({ heartbeat: hb(31), http: [{ at: ago(7), status_code: 500 }, { at: ago(31), status_code: 200 }] }), NOW);
    expect(r).toMatchObject({ verdict: "failed", at: ago(7), code: 500 });
  });
  it("an OLD non-2xx (before the ok heartbeat) does not fail it", () => {
    expect(purgeHealth(H({ heartbeat: hb(7), http: [{ at: ago(8), status_code: 500 }] }), NOW).verdict).toBe("ok");
  });
  it("a non-2xx with no heartbeat at all is a failure", () => {
    expect(purgeHealth(H({ http: [{ at: ago(3), status_code: 401 }] }), NOW)).toMatchObject({ verdict: "failed", code: 401 });
  });
  it("stale: the heartbeat is older than 26 h", () => {
    expect(purgeHealth(H({ heartbeat: hb(26.1) }), NOW).verdict).toBe("stale");
    expect(purgeHealth(H({ heartbeat: hb(25.9) }), NOW).verdict).toBe("ok");
    expect(PURGE_FRESH_MS).toBe(26 * 36e5);
  });
  it("stale: no heartbeat while cron ran and no 2xx is on record", () => {
    expect(purgeHealth(H({ cron_last: { at: ago(7), status: "succeeded" }, http: [] }), NOW).verdict).toBe("stale");
  });
  it("cron 'succeeded' alone is NEVER ok", () => {
    for (const http of [null, []]) {
      const v = purgeHealth(H({ cron_last: { at: ago(7), status: "succeeded" }, http }), NOW).verdict;
      expect(v).not.toBe("ok");
    }
    // a 2xx with no heartbeat (the function not redeployed yet) — not ok either
    expect(purgeHealth(H({ cron_last: { at: ago(7), status: "succeeded" }, http: [{ at: ago(7), status_code: 200 }] }), NOW).verdict).toBe("unknown");
  });
  it("unknown: nothing at all, garbage, old cron", () => {
    expect(purgeHealth(H({}), NOW).verdict).toBe("unknown");
    expect(purgeHealth(null, NOW).verdict).toBe("unknown");
    expect(purgeHealth({ purge: { heartbeat: "x", http: "y" } }, NOW).verdict).toBe("unknown");
    expect(purgeHealth(H({ cron_last: { at: ago(50), status: "succeeded" } }), NOW).verdict).toBe("unknown");
  });
  it("accepts the purge part on its own", () => {
    expect(purgeHealth({ heartbeat: hb(1), http: null, cron_last: null }, NOW).verdict).toBe("ok");
  });
  it("needs a look: failed and stale only", () => {
    expect(["ok", "failed", "stale", "unknown"].map(purgeNeedsLook)).toEqual([false, true, true, false]);
  });
});

describe("the rest", () => {
  it("the last 7 answers, newest first", () => {
    const http = Array.from({ length: 9 }, (_, i) => ({ at: ago(i * 24 + 1), status_code: i === 2 ? 500 : 200 }));
    const rows = purgeHttpRows({ purge: { http: [...http].reverse() } });
    expect(rows).toHaveLength(7);
    expect(rows[0].at).toBe(ago(1));
    expect(rows[2]).toMatchObject({ ok: false, code: 500 });
    expect(purgeHttpRows({})).toEqual([]);
  });
  it("bucket names and MB", () => {
    expect(bucketLabel("event-site")).toBe("תמונות אתר האירוע");
    expect(bucketLabel("other")).toBe("other");
    expect(mb(0)).toBe("0");
    expect(mb(187654321)).toBe("179");
    expect(mb(912000)).toBe("0.9");
    expect(mb(10)).toBe("0.1");
  });
});
