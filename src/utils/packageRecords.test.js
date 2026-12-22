// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  NOTICE_LEVELS, FREE_RECORDS, UPGRADE_CHECKOUT_LIVE,
  recordAllowance, recordsLevel, recordsPercent, upgradeQuote,
  readClosedNotice, closeNotice, noticeToShow,
} from "./packageRecords.js";
import { priceFor, recordsIn, GUESTS_MIN } from "../data/pricingCurve.js";

/* WORKPLAN 195.8 — the records a package holds and the owner's two notices,
 * "ב-90% וב-95%". Exact at the edges: 270 of 300 is the 90% notice, 269 is
 * not; the arithmetic is integer, so no float decides a threshold. */

describe("recordAllowance — the package's records", () => {
  it("an event with no purchase row is free → the free package's number", () => {
    expect(recordAllowance({ plan: "free", purchased: null, override: null })).toBe(FREE_RECORDS);
    expect(recordAllowance({})).toBe(FREE_RECORDS);
    expect(FREE_RECORDS).toBe(GUESTS_MIN);   // the smallest package on the stepper
  });
  it("what was bought", () => {
    expect(recordAllowance({ plan: "pro", purchased: 300, override: null })).toBe(300);
  });
  it("the admin's number wins over what was bought — and over free", () => {
    expect(recordAllowance({ plan: "pro", purchased: 300, override: 400 })).toBe(400);
    expect(recordAllowance({ plan: "free", purchased: null, override: 250 })).toBe(250);
  });
  it("a paid package with no number recorded → null (no notice, never a guess)", () => {
    expect(recordAllowance({ plan: "pro", purchased: null, override: null })).toBeNull();
    expect(recordAllowance({ plan: "enterprise" })).toBeNull();
  });
  it("junk numbers are ignored, not trusted", () => {
    expect(recordAllowance({ plan: "pro", purchased: 0, override: -5 })).toBeNull();
    expect(recordAllowance({ plan: "pro", purchased: 300, override: "400" })).toBe(300);
    expect(recordAllowance({ plan: "pro", purchased: 2.5 })).toBeNull();
  });
});

describe("recordsLevel — 89 / 90 / 94 / 95 / 100%", () => {
  const cases = [
    // [used, allowance, level]
    [89, 100, 0], [90, 100, 90], [94, 100, 90], [95, 100, 95], [100, 100, 95], [130, 100, 95],
    [269, 300, 0], [270, 300, 90], [284, 300, 90], [285, 300, 95], [300, 300, 95],
    [0, 300, 0],
  ];
  for (const [used, a, level] of cases) {
    it(`${used} of ${a} → ${level || "none"}`, () => expect(recordsLevel(used, a)).toBe(level));
  }
  it("rounding never pulls a list over a threshold: 6 of 7 is 85.7%, 7 of 7 is 100%", () => {
    expect(recordsLevel(6, 7)).toBe(0);
    expect(recordsLevel(7, 7)).toBe(95);
    // 89.97% — a rounded percent would say 90
    expect(recordsLevel(2699, 3000)).toBe(0);
    expect(recordsPercent(2699, 3000)).toBe(89);
    expect(recordsLevel(2700, 3000)).toBe(90);
    // 94.99%
    expect(recordsLevel(1899, 2000)).toBe(90);
    expect(recordsLevel(1900, 2000)).toBe(95);
  });
  it("no allowance → no level", () => {
    expect(recordsLevel(500, null)).toBe(0);
    expect(recordsLevel(500, 0)).toBe(0);
  });
  it("the thresholds are the owner's two", () => expect(NOTICE_LEVELS).toEqual([90, 95]));
  it("records are rows, not people, and the declined are out (recordsIn)", () => {
    const guests = [
      ...Array.from({ length: 88 }, (_, i) => ({ id: `g${i}`, count: 4 })),
      { id: "d1", rsvp: "declined" }, { id: "d2", rsvp: "declined" }, null,
    ];
    expect(recordsIn(guests)).toBe(88);
    expect(recordsLevel(recordsIn(guests), FREE_RECORDS)).toBe(0);   // 352 people, 88 records
    guests.push({ id: "x1" }, { id: "x2" });
    expect(recordsLevel(recordsIn(guests), FREE_RECORDS)).toBe(90);
  });
});

describe("upgradeQuote — משלמים רק את ההפרש, from the one price table", () => {
  it("free at 90 of 100 → the 150 step of 'auto', the whole price (nothing paid yet)", () => {
    const q = upgradeQuote({ plan: "free", allowance: 100, used: 90 });
    expect(q).toMatchObject({ key: "auto", from: 100, to: 150, paid: 0 });
    expect(q.price).toBe(priceFor("auto", 150));
  });
  it("'רץ אוטומטי' bought for 300, at 285 → 350, the difference only", () => {
    const q = upgradeQuote({ plan: "pro", allowance: 300, used: 285 });
    expect(q.to).toBe(350);
    expect(q.price).toBe(priceFor("auto", 350) - priceFor("auto", 300));
    expect(q.price).toBeGreaterThan(0);
  });
  it("'הכל עלינו' stays on its own curve", () => {
    const q = upgradeQuote({ plan: "enterprise", allowance: 500, used: 480 });
    expect(q.key).toBe("calls");
    expect(q.price).toBe(priceFor("calls", 550) - priceFor("calls", 500));
  });
  it("a list already past the package → the step that covers the list", () => {
    expect(upgradeQuote({ plan: "pro", allowance: 300, used: 333 }).to).toBe(350);
    expect(upgradeQuote({ plan: "free", allowance: 100, used: 180 }).to).toBe(200);
  });
  it("an admin number off the grid (330) is priced as the 300 step it sits on", () => {
    const q = upgradeQuote({ plan: "pro", allowance: 330, used: 320 });
    expect(q.to).toBe(350);
    expect(q.price).toBe(priceFor("auto", 350) - priceFor("auto", 300));
  });
  it("above the stepper's top → null (a quote)", () => {
    expect(upgradeQuote({ plan: "pro", allowance: 1000, used: 950 })).toBeNull();
    expect(upgradeQuote({ plan: "pro", allowance: 980, used: 1001 })).toBeNull();
  });
  it("no allowance → null", () => expect(upgradeQuote({ plan: "pro", allowance: null })).toBeNull());
  it("upgrade checkout is not live (payments, WORKPLAN 41)", () => expect(UPGRADE_CHECKOUT_LIVE).toBe(false));
});

describe("closing a notice — once per threshold, per package size, on this device", () => {
  beforeEach(() => localStorage.clear());
  it("90 closed → hidden at 90, shown again at 95", () => {
    closeNotice("ev1", 300, 90);
    const c = readClosedNotice("ev1");
    expect(c).toEqual({ allowance: 300, at: 90 });
    expect(noticeToShow(90, 300, c)).toBe(0);
    expect(noticeToShow(95, 300, c)).toBe(95);
  });
  it("95 closed → hidden for good at that size", () => {
    closeNotice("ev1", 300, 95);
    expect(noticeToShow(95, 300, readClosedNotice("ev1"))).toBe(0);
  });
  it("a bigger package starts its notices again", () => {
    closeNotice("ev1", 300, 95);
    expect(noticeToShow(90, 400, readClosedNotice("ev1"))).toBe(90);
  });
  it("one event's close does not touch another's", () => {
    closeNotice("ev1", 300, 90);
    expect(readClosedNotice("ev2")).toBeNull();
    expect(noticeToShow(90, 300, readClosedNotice("ev2"))).toBe(90);
  });
  it("garbage in storage reads as nothing closed", () => {
    localStorage.setItem("unica_records_notice_v1", "{not json");
    expect(readClosedNotice("ev1")).toBeNull();
    localStorage.setItem("unica_records_notice_v1", JSON.stringify({ ev1: { allowance: 300, at: 70 } }));
    expect(readClosedNotice("ev1")).toBeNull();
  });
  it("the map never grows past 200 events", () => {
    for (let i = 0; i < 230; i++) closeNotice(`e${i}`, 100, 90);
    const all = JSON.parse(localStorage.getItem("unica_records_notice_v1"));
    expect(Object.keys(all)).toHaveLength(200);
    expect(readClosedNotice("e229")).not.toBeNull();
    expect(readClosedNotice("e0")).toBeNull();
  });
  it("level 0 shows nothing", () => expect(noticeToShow(0, 300, null)).toBe(0));
});
