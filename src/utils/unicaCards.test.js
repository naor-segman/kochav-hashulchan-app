// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { unicaMomentFor, hasUnicaVendor, hasBookedPhotography, dismissedFor, dismissMoment, UNICA_CARDS_KEY } from "./unicaCards.js";

/* 175 — which Unica card a host screen shows. The owner's rules: at most
   three moments, never two at once, never in the first-run flow, "לא עכשיו"
   remembered per event. */

// Every date bug here is invisible at offset zero (photoRetention.test.js).
process.env.TZ = "Asia/Jerusalem";

// A local noon, so no zone puts "today" on another calendar day (bug class 2).
const TODAY = new Date(2026, 11, 14, 12);
const inDays = (n) => {
  const d = new Date(2026, 11, 14 + n, 12);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const ev = (over = {}) => ({ id: "e1", date: inDays(60), vendors: [{ id: "v1", name: "אולמי הגן", status: "quoted" }], ...over });
const ctx = (over = {}) => ({ today: TODAY, seenTour: true, ...over });

describe("unicaMomentFor (175)", () => {
  it("hub, suppliers started, two months out → planning", () => {
    expect(unicaMomentFor("hub", ev(), ctx())).toBe("planning");
  });

  it("hub with no supplier yet → nothing (not 'starting to close suppliers')", () => {
    expect(unicaMomentFor("hub", ev({ vendors: [] }), ctx())).toBe(null);
  });

  it("the last week → weekBefore, from 7 days down to 1", () => {
    for (const n of [7, 4, 1]) expect(unicaMomentFor("hub", ev({ date: inDays(n), vendors: [] }), ctx())).toBe("weekBefore");
  });

  it("the last week with photography already booked → nothing (not 'haven't you closed one yet?')", () => {
    const booked = { id: "p", name: "סטודיו אור — עמדת צילום ומגנטים", category: "photographer", status: "booked", payment: "paid" };
    for (const n of [7, 3, 1]) expect(unicaMomentFor("hub", ev({ date: inDays(n), vendors: [booked] }), ctx())).toBe(null);
  });

  it("the last week, photography only quoted/declined or another category booked → weekBefore still", () => {
    for (const v of [
      { id: "p", name: "צלם", category: "photographer", status: "quoted" },
      { id: "p", name: "צלם", category: "photographer", status: "declined" },
      { id: "p", name: "אולם", category: "venue", status: "booked" },
    ]) expect(unicaMomentFor("hub", ev({ date: inDays(3), vendors: [v] }), ctx())).toBe("weekBefore");
  });

  it("hasBookedPhotography: only a photographer that is booked", () => {
    expect(hasBookedPhotography({ vendors: [{ category: "photographer", status: "booked" }] })).toBe(true);
    expect(hasBookedPhotography({ vendors: [{ category: "photographer", status: "quoted" }] })).toBe(false);
    expect(hasBookedPhotography({ vendors: [null, { category: "music", status: "booked" }] })).toBe(false);
    expect(hasBookedPhotography({})).toBe(false);
  });

  it("8 days → planning, not weekBefore (the boundary)", () => {
    expect(unicaMomentFor("hub", ev({ date: inDays(8) }), ctx())).toBe("planning");
  });

  it("the day itself, a past date, no date, more than a year out → nothing", () => {
    for (const date of [inDays(0), inDays(-3), "", null, inDays(400)]) {
      expect(unicaMomentFor("hub", ev({ date }), ctx())).toBe(null);
    }
  });

  it("the quotes tab → the suggested supplier, whatever the date", () => {
    expect(unicaMomentFor("quotes", ev({ date: "", vendors: [] }), ctx())).toBe("vendors");
  });

  it("any other screen → nothing", () => {
    for (const s of ["vendors", "guests", "rsvp", "site", undefined]) expect(unicaMomentFor(s, ev(), ctx())).toBe(null);
  });

  it("never in the first-run flow: the visit it was created, or before the screen's tour", () => {
    expect(unicaMomentFor("hub", ev(), ctx({ justCreated: true }))).toBe(null);
    expect(unicaMomentFor("hub", ev(), ctx({ seenTour: false }))).toBe(null);
    expect(unicaMomentFor("quotes", ev(), ctx({ seenTour: false }))).toBe(null);
  });

  it("a host who already works with Unica sees none — unless that offer was dropped", () => {
    for (const name of ["Unica", "unica events", "יוניקה צילום"]) {
      const e = ev({ vendors: [{ id: "u", name, status: "booked" }] });
      expect(hasUnicaVendor(e)).toBe(true);
      expect(unicaMomentFor("hub", e, ctx())).toBe(null);
      expect(unicaMomentFor("quotes", e, ctx())).toBe(null);
    }
    const dropped = ev({ vendors: [{ id: "u", name: "Unica", status: "declined" }] });
    expect(unicaMomentFor("quotes", dropped, ctx())).toBe("vendors");
  });

  it("a dismissed moment stays away; the other moment still comes", () => {
    expect(unicaMomentFor("hub", ev(), ctx({ dismissed: { planning: "2026-12-01" } }))).toBe(null);
    expect(unicaMomentFor("hub", ev({ date: inDays(5) }), ctx({ dismissed: { planning: "2026-12-01" } }))).toBe("weekBefore");
  });

  it("one key or null — never two moments at once, on any day", () => {
    for (let n = -2; n < 380; n++) {
      const m = unicaMomentFor("hub", ev({ date: inDays(n) }), ctx());
      expect(m === null || typeof m === "string").toBe(true);
    }
  });
});

describe("'לא עכשיו' memory (175)", () => {
  beforeEach(() => localStorage.clear());

  it("per event and per moment, with the local calendar day", () => {
    expect(new Date(2026, 11, 14, 0, 30).getTimezoneOffset()).toBe(-120);   // TZ took effect
    dismissMoment("e1", "planning", new Date(2026, 11, 14, 0, 30));
    expect(dismissedFor("e1")).toEqual({ planning: "2026-12-14" });
    expect(dismissedFor("e2")).toEqual({});
    dismissMoment("e1", "weekBefore", new Date(2026, 11, 20, 23, 50));
    expect(dismissedFor("e1")).toEqual({ planning: "2026-12-14", weekBefore: "2026-12-20" });
  });

  it("a broken store reads as nothing dismissed, and is overwritten cleanly", () => {
    localStorage.setItem(UNICA_CARDS_KEY, "{not json");
    expect(dismissedFor("e1")).toEqual({});
    dismissMoment("e1", "vendors");
    expect(Object.keys(dismissedFor("e1"))).toEqual(["vendors"]);
  });
});
