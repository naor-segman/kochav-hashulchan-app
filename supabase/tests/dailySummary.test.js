// 166 — the host's daily summary: Israel's calendar, the window, the counts.
// Run under TZ=UTC and TZ=America/New_York too: every rule here is about
// Israel's clock, not the machine's (bug class 2).
import { describe, it, expect } from "vitest";
import {
  jerusalemDay, jerusalemInstant, summaryWindow, daysBetween, computeDailySummary,
  summaryLines, pushMessage, shouldNotify, hasSomething, summaryFingerprint, vendorOwed,
} from "../functions/_shared/dailySummary.js";
import { amountDue, parseAmount } from "../../src/data/vendorConstants.js";

const at = (s) => new Date(s);

describe("Israel's calendar", () => {
  it("the date in Israel, not the machine's", () => {
    // 22:30 UTC on 14.12 is 00:30 on 15.12 in Israel (UTC+2 in winter).
    expect(jerusalemDay(at("2026-12-14T22:30:00Z"))).toBe("2026-12-15");
    expect(jerusalemDay(at("2026-12-14T21:59:59Z"))).toBe("2026-12-14");
    // Summer, UTC+3: 21:00 UTC is already midnight.
    expect(jerusalemDay(at("2027-07-01T21:00:00Z"))).toBe("2027-07-02");
    expect(jerusalemDay(at("2027-07-01T20:59:59Z"))).toBe("2027-07-01");
  });

  it("a wall-clock time in Israel to the instant, both seasons", () => {
    expect(jerusalemInstant(2026, 12, 14, 20).toISOString()).toBe("2026-12-14T18:00:00.000Z");
    expect(jerusalemInstant(2027, 7, 1, 20).toISOString()).toBe("2027-07-01T17:00:00.000Z");
  });

  it("calendar days, across the clock change and the year", () => {
    expect(daysBetween("2027-03-25", "2027-03-27")).toBe(2);   // DST starts Fri 26.3.2027
    expect(daysBetween("2027-10-30", "2027-11-01")).toBe(2);   // DST ends Sun 31.10.2027
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-12-14", "bad")).toBe(null);
    expect(daysBetween(null, "2026-12-14")).toBe(null);
  });
});

describe("the window: this time yesterday, in Israel", () => {
  it("24 hours on an ordinary day", () => {
    const w = summaryWindow(at("2026-12-14T18:00:00Z"));
    expect(w.day).toBe("2026-12-14");
    expect(w.since.toISOString()).toBe("2026-12-13T18:00:00.000Z");
  });

  it("23 hours on the evening the clocks go forward (Fri 26.3.2027)", () => {
    // 20:00 Friday (UTC+3 since 02:00) ← 20:00 Thursday (UTC+2).
    const w = summaryWindow(at("2027-03-26T17:00:00Z"));
    expect(w.day).toBe("2027-03-26");
    expect(w.since.toISOString()).toBe("2027-03-25T18:00:00.000Z");
    expect((w.until - w.since) / 3600000).toBe(23);
  });

  it("25 hours on the evening the clocks go back (Sun 31.10.2027)", () => {
    const w = summaryWindow(at("2027-10-31T18:00:00Z"));
    expect(w.day).toBe("2027-10-31");
    expect(w.since.toISOString()).toBe("2027-10-30T17:00:00.000Z");
    expect((w.until - w.since) / 3600000).toBe(25);
  });

  it("just after midnight in Israel, `day` is already the new date", () => {
    const w = summaryWindow(at("2026-12-14T22:10:00Z"));
    expect(w.day).toBe("2026-12-15");
    expect(w.since.toISOString()).toBe("2026-12-13T22:10:00.000Z");
  });

  it("the first of the month looks back to the last of the previous one", () => {
    const w = summaryWindow(at("2027-03-01T18:00:00Z"));
    expect(w.since.toISOString()).toBe("2027-02-28T18:00:00.000Z");
  });
});

const NOW = at("2026-12-14T18:00:00Z");             // 20:00 in Israel
const SINCE = at("2026-12-13T18:00:00Z");
const EV = {
  name: "החתונה של דנה ויוסי",
  date: "2026-12-24",
  guests: [
    { id: "g1", name: "א", count: 3, rsvp: "confirmed" },
    { id: "g2", name: "ב", count: 2, rsvp: "pending" },
    { id: "g3", name: "ג", count: 1 },
    { id: "g4", name: "ד", count: 4, rsvp: "declined" },
    { id: "g5", name: "ה", count: 2, rsvp: "pending" },
  ],
  seating: { g1: "t1", g4: "t1" },
  tasks: [
    { id: "t1", title: "לאשר תפריט", due: "2026-12-15", status: "todo" },
    { id: "t2", title: "לסגור צלם", due: "2026-12-14", status: "doing" },
    { id: "t3", title: "בוצע היום", status: "done", doneAt: Date.parse("2026-12-14T10:00:00Z") },
    { id: "t4", title: "בוצע שלשום", status: "done", doneAt: Date.parse("2026-12-12T10:00:00Z") },
    { id: "t5", title: "באיחור", due: "2026-12-10", status: "todo" },
    { id: "t6", title: "בעוד שבוע", due: "2026-12-21", status: "todo" },
    { id: "t7", title: "בעוד יומיים", due: "2026-12-16", status: "todo" },
  ],
  vendors: [
    { id: "v1", status: "booked", price: "10,000", paid: "4000", payment: "deposit" },
    { id: "v2", status: "booked", price: "5000", paid: "", payment: "paid" },
    { id: "v3", status: "quoted", price: "9000", paid: "" },
  ],
};
const R = (o) => ({ guests_count: 1, ...o });

describe("computeDailySummary", () => {
  const responses = [
    R({ guest_name: "דנה", phone: "052-1234567", status: "yes", guests_count: 3, created_at: "2026-12-14T08:00:00Z" }),
    // The same phone in another shape, later: one respondent, the later answer.
    R({ guest_name: "דנה", phone: "+972521234567", status: "no", created_at: "2026-12-14T09:00:00Z" }),
    R({ guest_name: "יוסי", phone: "0547654321", status: "yes", guests_count: 2, created_at: "2026-12-14T12:00:00Z" }),
    R({ guest_name: "רותי", status: "maybe", created_at: "2026-12-14T13:00:00Z" }),
    // Old boolean rows: attending true/false.
    R({ guest_name: "ישן", attending: true, created_at: "2026-12-14T14:00:00Z" }),
    // Before the window.
    R({ guest_name: "אתמול בבוקר", status: "yes", created_at: "2026-12-13T17:59:59Z" }),
    // A personal link answered for g2 two days ago: g2 is no longer "pending".
    R({ guest_id: "g2", guest_name: "ב", status: "yes", created_at: "2026-12-12T10:00:00Z" }),
  ];
  const views = new Map([
    ["g1", { firstViewedAt: "2026-12-14T07:00:00Z" }],
    ["g2", { firstViewedAt: "2026-12-01T07:00:00Z" }],
    ["g3", { firstViewedAt: "2026-12-13T18:00:00Z" }],   // exactly at the edge: in
  ]);
  const s = computeDailySummary({ event: EV, responses, views, now: NOW, since: SINCE });

  it("each respondent's latest answer in the window", () => {
    expect(s.rsvp).toEqual({ yes: 2, no: 1, maybe: 1, yesPeople: 3, total: 4 });
  });

  it("still to answer: rows with no answer, less the ones a personal link answered", () => {
    expect(s.pending).toEqual({ rows: 2, people: 3 });   // g3 (1) + g5 (2); g2 answered by link
  });

  it("personal links opened for the first time in the window", () => {
    expect(s.newViews).toBe(2);
    expect(computeDailySummary({ event: EV, views: null, now: NOW, since: SINCE }).newViews).toBe(null);
    expect(computeDailySummary({ event: EV, views: [{ guest_id: "g1", first_viewed_at: "2026-12-14T07:00:00Z" }], now: NOW, since: SINCE }).newViews).toBe(1);
  });

  it("tasks: done in the window, due in the next two days in order, overdue", () => {
    expect(s.tasksDone).toBe(1);
    expect(s.dueSoon.map((t) => [t.title, t.inDays])).toEqual([["לסגור צלם", 0], ["לאשר תפריט", 1], ["בעוד יומיים", 2]]);
    expect(s.overdue).toBe(1);
  });

  it("vendor balances only in the last two weeks", () => {
    expect(s.daysLeft).toBe(10);
    expect(s.vendorsOwed).toBe(1);
    expect(computeDailySummary({ event: { ...EV, date: "2027-02-01" }, now: NOW, since: SINCE }).vendorsOwed).toBe(0);
  });

  it("seating by the seating screen's rule: the declined need no chair", () => {
    expect(s.seating).toEqual({ seats: 8, seated: 3, pct: 38 });
  });

  it("tomorrow is Israel's tomorrow: at 23:30 in Israel a task due the next day is 'מחר'", () => {
    const late = at("2026-12-14T21:30:00Z");   // 23:30 Israel, still the 14th
    const x = computeDailySummary({ event: { tasks: [{ title: "x", due: "2026-12-15" }] }, now: late });
    expect(x.dueSoon[0].inDays).toBe(1);
    const after = at("2026-12-14T22:30:00Z");  // 00:30 Israel, the 15th
    expect(computeDailySummary({ event: { tasks: [{ title: "x", due: "2026-12-15" }] }, now: after }).dueSoon[0].inDays).toBe(0);
  });

  it("an empty or broken event is a quiet summary, not a crash", () => {
    const q = computeDailySummary({ event: null, responses: [null, {}, { created_at: "garbage" }], now: NOW });
    expect(q.hasNews).toBe(false);
    expect(hasSomething(q)).toBe(false);
    expect(shouldNotify(q)).toBe(false);
    expect(computeDailySummary({ event: { guests: "x", tasks: {}, vendors: 7 }, now: NOW }).pending.rows).toBe(0);
  });

  it("a task due in two days shows on the card but is not a notification alone", () => {
    const q = computeDailySummary({ event: { tasks: [{ title: "x", due: "2026-12-16" }] }, now: NOW });
    expect(hasSomething(q)).toBe(true);
    expect(shouldNotify(q)).toBe(false);
    const t = computeDailySummary({ event: { tasks: [{ title: "x", due: "2026-12-15" }] }, now: NOW });
    expect(shouldNotify(t)).toBe(true);
  });

  it("the default window is summaryWindow(now)", () => {
    const d = computeDailySummary({ event: EV, responses, now: NOW });
    expect(d.rsvp.total).toBe(4);
  });
});

describe("words", () => {
  const s = computeDailySummary({
    event: EV, now: NOW, since: SINCE,
    responses: [R({ guest_name: "a", phone: "0521111111", status: "yes", guests_count: 4, created_at: "2026-12-14T08:00:00Z" })],
  });

  it("the card's lines", () => {
    const { news, ahead } = summaryLines(s);
    expect(news.map((l) => [l.label, l.value, l.note ?? null])).toEqual([
      ["אישרו הגעה", 1, "4 אורחים"],
      ["משימות שסומנו כבוצעו", 1, null],
    ]);
    expect(ahead.map((l) => l.label)).toEqual([
      "היום: לסגור צלם", "מחר: לאשר תפריט", "בעוד יומיים: בעוד יומיים",
      "משימה אחת שעבר הזמן שלה", "עוד לא ענו", "ספק אחד עם יתרה לתשלום", "שובצו בהושבה",
    ]);
    expect(new Set([...news, ...ahead].map((l) => l.key)).size).toBe(news.length + ahead.length);
  });

  it("no unspaced number/number anywhere (bug class 7)", () => {
    const { news, ahead } = summaryLines(s);
    const text = [...news, ...ahead].map((l) => `${l.label} ${l.value ?? ""} ${l.note ?? ""}`).join(" ")
      + pushMessage([{ summary: s, url: "/events/x" }]).body;
    expect(text).not.toMatch(/\d\/\d/);
  });

  it("one event: its name in the title, the news and tomorrow in the body", () => {
    const m = pushMessage([{ summary: s, url: "/events/e1" }]);
    expect(m.title).toBe("החתונה של דנה ויוסי — סיכום היום");
    expect(m.body).toBe("1 אישרו · 1 משימות בוצעו · היום: לסגור צלם · 3 עוד לא ענו");
    expect(m.url).toBe("/events/e1");
    expect(m.tag).toBe("daily-summary");
  });

  it("several events: one notification, a line each, to the event list", () => {
    const m = pushMessage([{ summary: s, url: "/a" }, { summary: { ...s, eventName: "בר המצווה" }, url: "/b" }]);
    expect(m.title).toBe("סיכום היום");
    expect(m.body.split("\n")).toEqual(["החתונה של דנה ויוסי: 1 אישרו, 1 משימות בוצעו", "בר המצווה: 1 אישרו, 1 משימות בוצעו"]);
    expect(m.url).toBe("/app");
    expect(pushMessage([])).toBe(null);
  });

  it("the fingerprint is the words", () => {
    const m = pushMessage([{ summary: s, url: "/x" }]);
    expect(summaryFingerprint(m)).toBe(`${m.title}\n${m.body}`);
    expect(summaryFingerprint(null)).toBe("");
  });

  it("a long body is clipped", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ summary: { ...s, eventName: "א".repeat(80) + i }, url: "/" }));
    expect(pushMessage(many).body.length).toBeLessThanOrEqual(240);
  });
});

describe("vendorOwed matches vendorConstants.amountDue (no drift)", () => {
  const prices = ["", "0", "5000", "10,000", "₪12000", 7000, "abc"];
  const paids = ["", "0", "2000", "5000", "12,500", 3000];
  for (const payment of ["none", "deposit", "paid", undefined]) {
    it(`payment=${payment}`, () => {
      for (const price of prices) for (const paid of paids) {
        expect(vendorOwed({ price, paid, payment })).toBe(amountDue(payment, parseAmount(price), parseAmount(paid)));
      }
    });
  }
});
