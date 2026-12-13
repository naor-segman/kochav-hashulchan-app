import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  newGuestLinkToken, isLinkToken, readPersonalToken, withPersonalToken,
  withLinkTokens, ensureGuestLinkToken, personalLinkUrl, linkViewStatus, linkViewOf, stampLinkSent,
} from "./guestLink.js";

// 138 — a personal link for every guest.

describe("guest tokens", () => {
  it("are 22 URL-safe characters and never repeat", () => {
    const seen = new Set();
    for (let i = 0; i < 500; i++) {
      const t = newGuestLinkToken();
      expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/);
      seen.add(t);
    }
    expect(seen.size).toBe(500);
  });
  it("shape check: what the server accepts (16–64 URL-safe characters)", () => {
    expect(isLinkToken("a".repeat(16))).toBe(true);
    expect(isLinkToken("a".repeat(15))).toBe(false);
    expect(isLinkToken("a".repeat(65))).toBe(false);
    expect(isLinkToken("abc def ghi jkl mno")).toBe(false);
    expect(isLinkToken(undefined)).toBe(false);
  });
});

describe("the address", () => {
  const T = "pA1b2C3d4E5f6G7h8I9j0K";
  it("reads p= off a guest page's address", () => {
    expect(readPersonalToken(`?p=${T}`)).toBe(T);
    expect(readPersonalToken(`?x=1&p=${T}`)).toBe(T);
  });
  it("no p, or a malformed one, is the generic page", () => {
    expect(readPersonalToken("")).toBeNull();
    expect(readPersonalToken("?g=guest-id")).toBeNull();
    expect(readPersonalToken("?p=short")).toBeNull();
    expect(readPersonalToken("?p=<script>alert(1)</script>")).toBeNull();
  });
  it("adds p= with ? or &, keeps a #fragment, and leaves the link alone without a token", () => {
    expect(withPersonalToken("https://x/rsvp/abc", T)).toBe(`https://x/rsvp/abc?p=${T}`);
    expect(withPersonalToken("https://x/rsvp/abc?a=1", T)).toBe(`https://x/rsvp/abc?a=1&p=${T}`);
    expect(withPersonalToken("https://x/rsvp/abc#top", T)).toBe(`https://x/rsvp/abc?p=${T}#top`);
    expect(withPersonalToken("https://x/rsvp/abc", undefined)).toBe("https://x/rsvp/abc");
    expect(withPersonalToken("https://x/rsvp/abc", "bad")).toBe("https://x/rsvp/abc");
  });
  it("personalLinkUrl: the event's own page plus the guest's token", () => {
    const ev = { tokens: { rsvp: "RSVPTOKEN", invite: "INVITETOKEN", gift: "G" } };
    const g = { id: "g1", linkToken: T };
    expect(personalLinkUrl(ev, g, "https://o")).toBe(`https://o/rsvp/RSVPTOKEN?p=${T}`);
    expect(personalLinkUrl(ev, g, "https://o", "invitation")).toBe(`https://o/invitation/INVITETOKEN?p=${T}`);
    expect(personalLinkUrl(ev, g, "https://o", "site")).toBe(`https://o/invite/INVITETOKEN?p=${T}`);
    // Pages with nothing personal to show never carry it.
    expect(personalLinkUrl(ev, g, "https://o", "gift")).toBeNull();
    expect(personalLinkUrl(ev, { id: "g2" }, "https://o")).toBeNull();
    expect(personalLinkUrl({ tokens: {} }, g, "https://o")).toBeNull();
  });
});

describe("minting tokens", () => {
  it("withLinkTokens gives a token only to who has none, and returns the same array when nothing changed", () => {
    const keep = { id: "a", linkToken: "pA1b2C3d4E5f6G7h8I9j0K" };
    const guests = [keep, { id: "b" }, { id: "c" }];
    const out = withLinkTokens(guests, ["b"]);
    expect(out[0]).toBe(keep);
    expect(isLinkToken(out[1].linkToken)).toBe(true);
    expect(out[2].linkToken).toBeUndefined();
    expect(withLinkTokens(out, ["a", "b"])).toBe(out);
  });

  describe("ensureGuestLinkToken", () => {
    let ev;
    const patch = vi.fn(fn => { ev = fn(ev); });
    beforeEach(() => { patch.mockClear(); ev = { guests: [{ id: "a", name: "א" }, { id: "b", name: "ב" }] }; });

    it("an existing token is returned and nothing is written", () => {
      expect(ensureGuestLinkToken({ id: "a", linkToken: "pA1b2C3d4E5f6G7h8I9j0K" }, patch)).toBe("pA1b2C3d4E5f6G7h8I9j0K");
      expect(patch).not.toHaveBeenCalled();
    });
    it("a new one is written onto that guest only", () => {
      const t = ensureGuestLinkToken(ev.guests[0], patch);
      expect(ev.guests[0].linkToken).toBe(t);
      expect(ev.guests[1].linkToken).toBeUndefined();
    });
    it("a token minted meanwhile (a second click on a stale row) is kept, not replaced", () => {
      const stale = ev.guests[0];
      const first = ensureGuestLinkToken(stale, patch);
      ensureGuestLinkToken(stale, patch);
      expect(ev.guests[0].linkToken).toBe(first);
    });
  });
});

describe("what the host sees", () => {
  const views = new Map([["a", { views: 1 }]]);
  it("opened → צפה בהזמנה; sent and not opened → לא פתח; never sent → nothing", () => {
    expect(linkViewStatus({ id: "a", linkToken: "pA1b2C3d4E5f6G7h8I9j0K" }, views)).toBe("viewed");
    expect(linkViewStatus({ id: "b", linkToken: "pB1b2C3d4E5f6G7h8I9j0K", linkSentAt: 1 }, views)).toBe("notOpened");
    expect(linkViewStatus({ id: "c" }, views)).toBe("");
  });
  // Review 13.12: the token is minted BEFORE WhatsApp opens, and by a copy
  // that may never be pasted. A token alone is not a send.
  it("a token that was minted but never recorded as sent → nothing, not לא פתח", () => {
    expect(linkViewStatus({ id: "b", linkToken: "pB1b2C3d4E5f6G7h8I9j0K" }, views)).toBe("");
  });
  it("a send recorded but no token (cannot happen, but) → nothing", () => {
    expect(linkViewStatus({ id: "b", linkSentAt: 1 }, views)).toBe("");
  });
  it("opened wins even without a recorded send (a copied link that was pasted)", () => {
    expect(linkViewStatus({ id: "a", linkToken: "pA1b2C3d4E5f6G7h8I9j0K" }, views)).toBe("viewed");
  });
  it("a merged row counts the views its former id collected (review 13.12)", () => {
    expect(linkViewStatus({ id: "k", formerIds: ["a"], linkToken: "pK1b2C3d4E5f6G7h8I9j0K", linkSentAt: 1 }, views)).toBe("viewed");
    expect(linkViewOf({ id: "k", formerIds: ["a"] }, views)).toEqual({ views: 1 });
    expect(linkViewOf({ id: "k" }, views)).toBeUndefined();
  });
  describe("stampLinkSent", () => {
    const guests = [{ id: "a", linkToken: "pA1b2C3d4E5f6G7h8I9j0K" }, { id: "b" }];
    it("stamps that guest only", () => {
      const out = stampLinkSent(guests, "a", 7);
      expect(out[0].linkSentAt).toBe(7);
      expect(out[1].linkSentAt).toBeUndefined();
    });
    it("an unknown guest: the same array back", () => {
      expect(stampLinkSent(guests, "zz", 7)).toBe(guests);
    });
  });
});

describe("the token never leaves in analytics or error reports", () => {
  it("scrubRoute replaces p= like every other query value", async () => {
    const { scrubRoute } = await import("./errorReport.js");
    const out = scrubRoute("/rsvp/8f3c0000-0000-0000-0000-000000000000?p=pA1b2C3d4E5f6G7h8I9j0K");
    expect(out).not.toContain("pA1b2C3d4E5f6G7h8I9j0K");
    expect(out).toContain("p=:v");
  });
});
