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
  it("an unknown kind is a neutral word, never the raw key", () => {
    expect(errorKindLabel("toString")).toBe("שגיאה");
    expect(feedbackKindLabel("x")).toBe("פנייה");
  });
});
