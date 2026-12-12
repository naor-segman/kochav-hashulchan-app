// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { leavesPreview } from "./leavesPreview.js";

/* 192 SI-03: a link tapped inside the live preview took the frame to
 * /rsvp/<token> ("הקישור אינו פעיל" for a guest-mode event) and it stayed
 * there. Which clicks are stopped. */
const here = new URL("http://localhost/events/e1/preview-site");
const a = (attrs) => {
  const el = document.createElement("a");
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

describe("leavesPreview", () => {
  it("stops a same-frame link to another page", () => {
    expect(leavesPreview(a({ href: "/rsvp/abc" }), here)).toBe(true);
    expect(leavesPreview(a({ href: "/signup" }), here)).toBe(true);
    expect(leavesPreview(a({ href: "/gift/x", target: "_self" }), here)).toBe(true);
    expect(leavesPreview(a({ href: "https://example.com/" }), here)).toBe(true);
  });
  it("lets the page's own anchors, and new-tab links, through", () => {
    expect(leavesPreview(a({ href: "#faq" }), here)).toBe(false);
    expect(leavesPreview(a({ href: "/events/e1/preview-site" }), here)).toBe(false);
    expect(leavesPreview(a({ href: "https://waze.com/ul?q=x", target: "_blank" }), here)).toBe(false);
    expect(leavesPreview(null, here)).toBe(false);
    expect(leavesPreview(a({}), here)).toBe(false);
  });
});
