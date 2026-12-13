import { describe, it, expect } from "vitest";
import { findDuplicates, mergeGuests, dismissDuplicate, pairKey } from "./guestDuplicates.js";

/* Owner 11.12 — "הדודה רוחמה" by the mother in the shared table and again in
 * the couple's Excel: a list of possible duplicates, merge or keep both. */
const G = (id, name, extra = {}) => ({ id, name, phone: "", count: 1, side: "bride", group: "משפחה", rsvp: "pending", ...extra });

describe("findDuplicates", () => {
  it("same name, same phone, a full name listed as someone's companion — each pair once, strongest reason", () => {
    const guests = [
      G("a", "רוחמה לוי", { phone: "050-1111111" }),
      G("b", "  רוחמה לוי ", { phone: "0501111111" }),          // name (and phone)
      G("c", "דנה כהן", { phone: "052-2222222" }),
      G("d", "יוסי כהן", { phone: "052-2222222" }),             // phone only
      G("e", "משפחת אברהם", { count: 3, companions: ["מיכל ברק", "אורי"] }),
      G("f", "מיכל ברק"),                                         // companion of e
      G("g", "אורי"),                                             // first name alone — not raised
    ];
    expect(findDuplicates(guests).map(p => [p.a.id, p.b.id, p.reason]))
      .toEqual([["a", "b", "name"], ["c", "d", "phone"], ["e", "f", "companion"]]);
  });
  it("a pair the host called two different people is not raised again", () => {
    const guests = [G("c", "דנה כהן", { phone: "052-2222222" }), G("d", "יוסי כהן", { phone: "052-2222222" })];
    expect(findDuplicates(guests, [pairKey("d", "c")])).toEqual([]);
    expect(dismissDuplicate({ guests }, "c", "d").dismissedDuplicates).toEqual(["c|d"]);
  });
  it("1,600 guests with no duplicates is quick and finds nothing", () => {
    const guests = Array.from({ length: 1600 }, (_, i) => G("g" + i, `אורח ${i} משפחה${i}`, { phone: `05${String(10000000 + i).padStart(8, "0")}` }));
    const t = performance.now();
    expect(findDuplicates(guests)).toEqual([]);
    expect(performance.now() - t).toBeLessThan(200);
  });
});

describe("mergeGuests", () => {
  const ev = () => ({
    guests: [
      G("a", "רוחמה לוי", { count: 1, rsvp: "pending", notes: "צמחונית" }),
      G("x", "מישהו אחר"),
      G("b", "רוחמה לוי", { phone: "050-1111111", count: 2, companions: ["אבי לוי"], rsvp: "confirmed", arrived: true, arrivedSeats: 2, arrivedAt: "2027-06-01T19:00:00" }),
    ],
    seating: { b: "t1", x: "t2" },
    constraints: [
      { id: "c1", type: "together", guestA: "a", guestB: "b" },   // becomes a-with-a: dropped
      { id: "c2", type: "apart", guestA: "b", guestB: "x" },
      { id: "c3", type: "apart", guestA: "a", guestB: "x" },      // same as c2 after the move: one kept
    ],
    lockedGuests: ["a", "b"],
    messagesSent: { invite: { b: 111 } },
    dismissedDuplicates: ["b|x"],
  });
  it("one guest with everything both knew, every reference moved, nothing doubled", () => {
    const out = mergeGuests(ev(), "a", "b");
    expect(out.guests.map(g => g.id)).toEqual(["a", "x"]);
    expect(out.guests[0]).toMatchObject({
      name: "רוחמה לוי", phone: "050-1111111", count: 2, companions: ["אבי לוי"], rsvp: "confirmed",
      notes: "צמחונית", arrived: true, arrivedSeats: 2,
    });
    expect(out.seating).toEqual({ a: "t1", x: "t2" });            // the other's seat, since the kept had none
    expect(out.constraints.map(c => c.id)).toEqual(["c2"]);
    expect(out.constraints[0]).toMatchObject({ guestA: "a", guestB: "x" });
    expect(out.lockedGuests).toEqual(["a"]);
    expect(out.messagesSent.invite).toEqual({ a: 111 });
    expect(out.dismissedDuplicates).toEqual([]);
  });
  it("the kept guest's own seat wins", () => {
    const e = ev(); e.seating = { a: "t9", b: "t1" };
    expect(mergeGuests(e, "a", "b").seating).toEqual({ a: "t9" });
  });
  it("an unknown id changes nothing", () => {
    const e = ev();
    expect(mergeGuests(e, "a", "nope")).toBe(e);
  });
});

// Review 13.12: merging two rows that each had a personal link. The dropped
// row's token is already in a guest's WhatsApp; it must keep resolving (to the
// kept row), and what the dropped id collected — views, answers — must count
// for the kept row.
describe("mergeGuests — personal links (138)", () => {
  const TK = "pK1b2C3d4E5f6G7h8I9j0K", TD = "pD1b2C3d4E5f6G7h8I9j0K";
  const ev = (k, d) => ({ guests: [{ id: "k", name: "דנה כהן", count: 1, ...k }, { id: "d", name: "דנה כהן", count: 1, ...d }], seating: {} });
  const keptOf = (e) => e.guests.find(g => g.id === "k");

  it("both had a token: the kept one stays, the dropped one becomes an alias, and its id is remembered", () => {
    const m = keptOf(mergeGuests(ev({ linkToken: TK }, { linkToken: TD, linkSentAt: 5 }), "k", "d"));
    expect(m.linkToken).toBe(TK);
    expect(m.linkTokenAliases).toEqual([TD]);
    expect(m.formerIds).toEqual(["d"]);
    expect(m.linkSentAt).toBe(5);
  });
  it("only the dropped row had one: it carries over as the token, no alias", () => {
    const m = keptOf(mergeGuests(ev({}, { linkToken: TD }), "k", "d"));
    expect(m.linkToken).toBe(TD);
    expect(m.linkTokenAliases).toBeUndefined();
    expect(m.formerIds).toEqual(["d"]);
  });
  it("only the kept row had one: nothing to remember", () => {
    const m = keptOf(mergeGuests(ev({ linkToken: TK, linkSentAt: 3 }, {}), "k", "d"));
    expect(m.linkToken).toBe(TK);
    expect(m.linkTokenAliases).toBeUndefined();
    expect(m.formerIds).toBeUndefined();
    expect(m.linkSentAt).toBe(3);
  });
  it("merging again keeps the earlier aliases and ids", () => {
    const m = keptOf(mergeGuests(ev({ linkToken: TK, linkTokenAliases: ["pO1b2C3d4E5f6G7h8I9j0K"], formerIds: ["o"] },
      { linkToken: TD, formerIds: ["o2"] }), "k", "d"));
    expect(m.linkTokenAliases).toEqual(["pO1b2C3d4E5f6G7h8I9j0K", TD]);
    expect(m.formerIds).toEqual(["o", "d", "o2"]);
  });
});
