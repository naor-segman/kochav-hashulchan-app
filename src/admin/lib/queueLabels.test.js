import { describe, it, expect } from "vitest";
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
    expect(replyHref("dana@example.com")).toBe("mailto:dana%40example.com?subject=Unica%20Plan%20%E2%80%94%20%D7%AA%D7%A9%D7%95%D7%91%D7%94%20%D7%9C%D7%A4%D7%A0%D7%99%D7%99%D7%94%20%D7%A9%D7%9C%D7%9B%D7%9D");
  });
  it("an unknown kind is a neutral word, never the raw key", () => {
    expect(errorKindLabel("toString")).toBe("שגיאה");
    expect(feedbackKindLabel("x")).toBe("פנייה");
  });
});
