import { describe, it, expect } from "vitest";
import { replaceGuestLinkToken, isLinkToken } from "./guestLink.js";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "./cloudSync.js";
import { normalizeEvent } from "./eventHelpers.js";
import { guestFingerprints, threeWayGuestRow } from "./syncBase.js";

// 138 (owner 13.12) — "החליפו קישור" on one guest: a new token, the old one
// gone for good. NOT kept as an alias: aliases are merged rows' tokens and the
// server keeps resolving them on purpose (qa/guestLinkSql.mjs §8 / §9).

const OLD = "pA1b2C3d4E5f6G7h8I9j0K";
const NEW = "pZ9y8X7w6V5u4T3s2R1q0P";
const ALIAS = "pO1b2C3d4E5f6G7h8I9j0K";
const guests = () => [
  { id: "g1", name: "דנה", count: 2, linkToken: OLD, linkSentAt: 1765000000000, linkTokenAliases: [ALIAS], formerIds: ["old-g"] },
  { id: "g2", name: "יוסי", linkToken: "pB1b2C3d4E5f6G7h8I9j0K", linkSentAt: 5 },
];

describe("replaceGuestLinkToken", () => {
  it("gives the guest the new token and drops the old one entirely", () => {
    const out = replaceGuestLinkToken(guests(), "g1", NEW);
    const g = out.find(x => x.id === "g1");
    expect(g.linkToken).toBe(NEW);
    expect(JSON.stringify(out)).not.toContain(OLD);
  });
  it("does not keep the old token as an alias — a replaced link must stop resolving", () => {
    const g = replaceGuestLinkToken(guests(), "g1", NEW).find(x => x.id === "g1");
    expect(g.linkTokenAliases).toEqual([ALIAS]);   // a merged row's link: untouched
    expect(g.formerIds).toEqual(["old-g"]);
  });
  it("forgets the send: the new link was not sent yet", () => {
    const out = replaceGuestLinkToken(guests(), "g1", NEW);
    expect("linkSentAt" in out.find(x => x.id === "g1")).toBe(false);
    expect(out.find(x => x.id === "g2").linkSentAt).toBe(5);   // nobody else's
  });
  it("leaves every other guest as it was, the same object", () => {
    const list = guests();
    const out = replaceGuestLinkToken(list, "g1", NEW);
    expect(out[1]).toBe(list[1]);
    expect(out[0].name).toBe("דנה");
    expect(out[0].count).toBe(2);
  });
  it("mints a fresh, well-formed token when none is passed", () => {
    const g = replaceGuestLinkToken(guests(), "g1").find(x => x.id === "g1");
    expect(isLinkToken(g.linkToken)).toBe(true);
    expect(g.linkToken).not.toBe(OLD);
  });
  it("an unknown id: the same array back", () => {
    const list = guests();
    expect(replaceGuestLinkToken(list, "nope", NEW)).toBe(list);
    expect(replaceGuestLinkToken(null, "g1", NEW)).toEqual([]);
  });
});

describe("the replaced token survives the round trip (bug class 3)", () => {
  const ev = normalizeEvent({ id: "e1", name: "החתונה", createdAt: 1700000000000, tables: [], seating: {},
    guests: replaceGuestLinkToken(guests(), "g1", NEW) });
  it("local → cloud → local", () => {
    const payload = mapLocalEventToCloudPayload(ev, "user-1");
    const back = mapCloudEventToLocalEvent({ ...payload, id: "cloud-uuid", created_at: new Date(0).toISOString() });
    const g = back.guests.find(x => x.id === "g1");
    expect(g.linkToken).toBe(NEW);
    expect(g.linkSentAt).toBeUndefined();
    expect(JSON.stringify(back.guests)).not.toContain(OLD);
  });
  it("normalizeEvent", () => {
    const g = normalizeEvent(JSON.parse(JSON.stringify(ev))).guests.find(x => x.id === "g1");
    expect(g.linkToken).toBe(NEW);
    expect(g.linkSentAt).toBeUndefined();
  });
  // The other device still holds the old token and edited something else on
  // the row. Per field against the base: the token and the dropped send are
  // this side's, the name is theirs — the old token does not come back.
  it("a sync with a stale copy elsewhere keeps the new token and the cleared send", () => {
    const before = guests();
    const base = guestFingerprints(before);
    const local = replaceGuestLinkToken(before, "g1", NEW)[0];
    const cloud = { ...before[0], name: "דנה כהן" };
    const { row } = threeWayGuestRow(local, cloud, base.g1, false);
    expect(row.linkToken).toBe(NEW);
    expect("linkSentAt" in row).toBe(false);
    expect(row.name).toBe("דנה כהן");
  });
});
