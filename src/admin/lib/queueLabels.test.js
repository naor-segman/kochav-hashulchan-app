import { describe, it, expect } from "vitest";
import { COMPANY } from "../../data/company.js";
import { browserLabel, looksLikeEmail, replyHref, errorKindLabel, feedbackKindLabel } from "./queueLabels.js";

describe("queueLabels", () => {
  it("names the production Chrome 79 rows the way the spec does", () => {
    expect(browserLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.130 Safari/537.36")).toBe("Chrome 79 · Windows");
    expect(browserLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1")).toBe("Safari 17 · iPhone");
    expect(browserLabel("")).toBe("דפדפן לא מזוהה");
  });
  it("offers a reply only to something that is an address", () => {
    expect(looksLikeEmail("dana@example.com")).toBe(true);
    expect(looksLikeEmail("050-1234567")).toBe(false);
    expect(looksLikeEmail("dana@localhost")).toBe(false);
    expect(looksLikeEmail(null)).toBe(false);
    const href = replyHref(" dana@example.com ");
    expect(href.startsWith(["mailto", "dana@example.com?subject="].join(":"))).toBe(true);
    expect(decodeURIComponent(href.split("subject=")[1])).toBe(`${COMPANY.name} — תשובה לפנייה שלכם`);
  });
  it("a contact that would smuggle a recipient into the mailto: is no address (review 13.12)", () => {
    // Anyone can write feedback; the contact field is theirs.
    for (const evil of ["a@b.co?cc=x%40evil.com", "a@b.co&bcc=x@evil.com", "a@b.co#x", "a=b@c.co", "a@b.co,x@evil.com", "a@b.co; x@evil.com"]) {
      expect(looksLikeEmail(evil), evil).toBe(false);
    }
    expect(looksLikeEmail("first.last+tag@sub.example.co.il")).toBe(true);
    // And the builder itself never lets one through, whatever a caller checked.
    const href = replyHref("a@b.co?cc=x%40evil.com");
    const query = new URL(href).searchParams;
    expect(query.get("cc")).toBe(null);
    expect([...query.keys()]).toEqual(["subject"]);
    expect(href.split("?")[0]).toBe(["mailto", "a@b.co%3Fcc=x%2540evil.com"].join(":"));
  });
  it("an unknown kind is a neutral word, never the raw key", () => {
    expect(errorKindLabel("toString")).toBe("שגיאה");
    expect(feedbackKindLabel("x")).toBe("פנייה");
  });
});
