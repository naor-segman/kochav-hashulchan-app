// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  NOTICE_LEVELS, FREE_RECORDS, UPGRADE_CHECKOUT_LIVE, eventDayOpen,
  recordAllowance, recordsLevel, recordsPercent, upgradeQuote,
  readClosedNotice, closeNotice, noticeToShow,
  recordsCount, recordsRoom, takeWithinRoom, upgradeOptions, FULL_LEVEL,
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
    // 30.12 (decision 27): 100% is its own level — the block.
    [89, 100, 0], [90, 100, 90], [94, 100, 90], [95, 100, 95], [99, 100, 95], [100, 100, 100], [130, 100, 100],
    [269, 300, 0], [270, 300, 90], [284, 300, 90], [285, 300, 95], [299, 300, 95], [300, 300, 100],
    [0, 300, 0],
  ];
  for (const [used, a, level] of cases) {
    it(`${used} of ${a} → ${level || "none"}`, () => expect(recordsLevel(used, a)).toBe(level));
  }
  it("rounding never pulls a list over a threshold: 6 of 7 is 85.7%, 7 of 7 is 100%", () => {
    expect(recordsLevel(6, 7)).toBe(0);
    expect(recordsLevel(7, 7)).toBe(FULL_LEVEL);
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
  it("records are rows, not people — and the declined count (27b, 30.12)", () => {
    const guests = [
      ...Array.from({ length: 87 }, (_, i) => ({ id: `g${i}`, count: 4 })),
      null,
    ];
    expect(recordsIn(guests)).toBe(87);
    expect(recordsLevel(recordsIn(guests), FREE_RECORDS)).toBe(0);   // 348 people, 87 records
    guests.push({ id: "d1", rsvp: "declined" }, { id: "d2", rsvp: "declined" }, { id: "d3", rsvp: "declined" });
    expect(recordsIn(guests)).toBe(90);
    expect(recordsLevel(recordsIn(guests), FREE_RECORDS)).toBe(90);  // three who said no, still three records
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
  it("fullPrice (round 3, 30.12): true from free — the price is the full price; false for a paid package's difference", () => {
    expect(upgradeQuote({ plan: "free", allowance: 100, used: 90 }).fullPrice).toBe(true);
    expect(upgradeOptions({ plan: "free", allowance: 100, used: 90 }).every((o) => o.fullPrice === true)).toBe(true);
    expect(upgradeQuote({ plan: "pro", allowance: 300, used: 285 }).fullPrice).toBe(false);
    expect(upgradeOptions({ plan: "pro", allowance: 300, used: 285 }).every((o) => o.fullPrice === false)).toBe(true);
  });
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

/* 30.12 — WORKPLAN 195 decisions 25 / 27 / 27b / 28. */
describe("recordsCount — every row, and the rows sent a message stay (27b)", () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: `א${i}` }));
  it("a declined row counts like any other", () => {
    expect(recordsCount([...rows(3), { id: "d", rsvp: "declined" }])).toBe(4);
  });
  it("a row sent a message and then deleted still counts", () => {
    const guests = rows(10).filter((g) => g.id !== "g3");    // g3 deleted
    expect(recordsCount(guests, ["g3"])).toBe(10);
  });
  it("a row deleted before any message does not count", () => {
    const guests = rows(10).filter((g) => g.id !== "g4");
    expect(recordsCount(guests, ["g3"])).toBe(9);            // g3 is live: counted once
  });
  it("a used row still on the list counts once, a repeated id once", () => {
    expect(recordsCount(rows(5), ["g1", "g1", "g2"])).toBe(5);
    expect(recordsCount(rows(5), ["x", "x"])).toBe(6);
  });
  it("no list → only the used-and-deleted", () => {
    expect(recordsCount(undefined, ["a"])).toBe(1);
    expect(recordsCount(null)).toBe(0);
  });
});

describe("recordsRoom / takeWithinRoom — 99 → 100 adds, 100 blocks (27)", () => {
  it("99 of 100 → room for one; 100 of 100 → none; over → none, never negative", () => {
    expect(recordsRoom(99, 100)).toBe(1);
    expect(recordsRoom(100, 100)).toBe(0);
    expect(recordsRoom(140, 120)).toBe(0);
  });
  it("no allowance → no limit (a paid package that names no number)", () => {
    expect(recordsRoom(5000, null)).toBe(Infinity);
  });
  it("a paste of 30 with room for 12 → the first 12, and 18 left out", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ name: `r${i}` }));
    const { take, left } = takeWithinRoom(rows, 12);
    expect(take.map((r) => r.name)).toEqual(rows.slice(0, 12).map((r) => r.name));
    expect(left).toBe(18);
  });
  it("room enough, or Infinity → everything; room 0 → nothing", () => {
    expect(takeWithinRoom([1, 2, 3], 3)).toEqual({ take: [1, 2, 3], left: 0 });
    expect(takeWithinRoom([1, 2, 3], Infinity)).toEqual({ take: [1, 2, 3], left: 0 });
    expect(takeWithinRoom([1, 2, 3], 0)).toEqual({ take: [], left: 3 });
  });
});

describe("upgradeOptions — the customer chooses the step (25), priced against what was paid (28)", () => {
  it("bought 300 → 350, 400, 500, 600, each the difference over today's 300 price", () => {
    const o = upgradeOptions({ plan: "pro", allowance: 300, used: 300 });
    expect(o.map((x) => x.to)).toEqual([350, 400, 500, 600]);
    for (const x of o) expect(x.price).toBe(priceFor("auto", x.to) - priceFor("auto", 300));
  });
  it("free 100 → 150, 200, 300, 400 at their whole price", () => {
    const o = upgradeOptions({ plan: "free", allowance: 100, used: 100 });
    expect(o.map((x) => x.to)).toEqual([150, 200, 300, 400]);
    expect(o[0].price).toBe(priceFor("auto", 150));
  });
  it("what was paid (agorot) wins over today's curve", () => {
    const o = upgradeOptions({ plan: "pro", allowance: 300, used: 300, paidAgorot: 25000 });   // ₪250 paid
    expect(o[0].paid).toBe(250);
    expect(o[0].price).toBe(priceFor("auto", 350) - 250);
  });
  it("never a negative difference", () => {
    const o = upgradeOptions({ plan: "pro", allowance: 300, used: 300, paidAgorot: 9_999_900 });
    expect(o.every((x) => x.price === 0)).toBe(true);
  });
  it("nothing above the stepper's top: 850 → 900, 950, 1000", () => {
    expect(upgradeOptions({ plan: "pro", allowance: 850, used: 850 }).map((x) => x.to)).toEqual([900, 950, 1000]);
    expect(upgradeOptions({ plan: "pro", allowance: 1000, used: 1000 })).toEqual([]);
  });
  it("'הכל עלינו' prices on its own curve", () => {
    const o = upgradeOptions({ plan: "enterprise", allowance: 500, used: 500 });
    expect(o[0].key).toBe("calls");
    expect(o[0].price).toBe(priceFor("calls", 550) - priceFor("calls", 500));
  });
});

describe("closing the 100% notice — on this device too (26)", () => {
  beforeEach(() => localStorage.clear());
  it("100 closes like 90 / 95", () => {
    closeNotice("ev1", 100, FULL_LEVEL);
    expect(readClosedNotice("ev1")).toEqual({ allowance: 100, at: 100 });
    expect(noticeToShow(FULL_LEVEL, 100, readClosedNotice("ev1"))).toBe(0);
    expect(noticeToShow(FULL_LEVEL, 150, readClosedNotice("ev1"))).toBe(FULL_LEVEL);
  });
});

/* Round 3 (owner 30.12) — the event day: 00:00 of the date in Israel until
 * 06:00 the next morning. Instants are UTC, so the device's zone plays no part;
 * the server's event_day_open() is measured on the same instants by
 * qa/round3Sql.mjs. */
describe("eventDayOpen — the event day, in Israel, until 06:00 (round 3)", () => {
  const open = (iso, at) => eventDayOpen(iso, new Date(at));
  it("summer (UTC+3): from 00:00 of the date to 05:59 the next morning", () => {
    expect(open("2026-06-10", "2026-06-09T20:59:59Z")).toBe(false);   // 23:59:59 on 9.6
    expect(open("2026-06-10", "2026-06-09T21:00:00Z")).toBe(true);    // 00:00 on 10.6
    expect(open("2026-06-10", "2026-06-10T15:00:00Z")).toBe(true);
    expect(open("2026-06-10", "2026-06-11T02:59:59Z")).toBe(true);    // 05:59:59 on 11.6
    expect(open("2026-06-10", "2026-06-11T03:00:00Z")).toBe(false);   // 06:00 on 11.6
  });
  it("winter (UTC+2), across the year's end", () => {
    expect(open("2026-12-31", "2026-12-30T21:59:59Z")).toBe(false);
    expect(open("2026-12-31", "2026-12-30T22:00:00Z")).toBe(true);
    expect(open("2026-12-31", "2027-01-01T03:59:59Z")).toBe(true);
    expect(open("2026-12-31", "2027-01-01T04:00:00Z")).toBe(false);
  });
  it("the nights the clocks move: still 06:00 on the wall clock", () => {
    // 26.3.2027 02:00 → 03:00 (UTC+2 → UTC+3): an event on 25.3.
    expect(open("2027-03-25", "2027-03-26T02:59:59Z")).toBe(true);    // 05:59:59 IDT
    expect(open("2027-03-25", "2027-03-26T03:00:00Z")).toBe(false);   // 06:00 IDT
    // 25.10.2026 02:00 → 01:00 (UTC+3 → UTC+2): an event on 24.10.
    expect(open("2026-10-24", "2026-10-25T03:59:59Z")).toBe(true);    // 05:59:59 IST
    expect(open("2026-10-24", "2026-10-25T04:00:00Z")).toBe(false);   // 06:00 IST
  });
  it("the day before and two days after are not the day", () => {
    expect(open("2026-06-10", "2026-06-09T12:00:00Z")).toBe(false);
    expect(open("2026-06-10", "2026-06-11T21:30:00Z")).toBe(false);   // 00:30 on 12.6
  });
  it("no date, a malformed one, or one that is not a day: never open", () => {
    for (const d of ["", null, undefined, "10/06/2026", "2026-6-10", "2026-02-30", "2026-06-10T00:00"]) {
      expect(open(d, "2026-06-10T09:00:00Z")).toBe(false);
    }
    expect(eventDayOpen("2026-06-10", new Date(NaN))).toBe(false);
  });
});
