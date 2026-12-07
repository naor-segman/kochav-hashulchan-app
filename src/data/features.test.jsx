// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render } from "../test/dom.js";
import { ALBUM_ENABLED } from "./features.js";
import { AREAS } from "./eventAreas.js";
import { SHARE_LINKS } from "../components/share/shareLinks.js";
import { stageByKey, linkForStage } from "./messageSequence.js";
import { PLANS } from "./pricing.js";
import EventSiteServiceScreen from "../screens/services/EventSiteServiceScreen.jsx";

/* 172 (owner, 7.12): "תסתיר אתה צודק אל תמחק, אם בעתיד נרצה נחזיר". The
 * album is hidden by one switch; these pin that every door is shut while it is
 * off. The album's own tests run with it ON, so the code stays guarded too. */

describe("the shared album is hidden (172)", () => {
  it("the switch is off", () => {
    expect(ALBUM_ENABLED).toBe(false);
  });

  it("no nav item", () => {
    expect(AREAS.flatMap(a => a.items).some(i => i.id === "album")).toBe(false);
  });

  it("no link in the guest-links screen", () => {
    expect(SHARE_LINKS.some(l => l.key === "album")).toBe(false);
  });

  it("the thank-you message asks for no photos and carries no link", () => {
    const ev = { tokens: { album: "al1", rsvp: "r1", invite: "i1" } };
    expect(stageByKey("thanks").body).not.toMatch(/תמונות|{{קישור}}/);
    expect(linkForStage("thanks", ev, "https://x")).toBeNull();
  });

  it("the pricing page does not list it", () => {
    expect(JSON.stringify(PLANS)).not.toContain("אלבום");
  });

  it("the event-site service page neither shows nor counts it", () => {
    render(<MemoryRouter><EventSiteServiceScreen /></MemoryRouter>);
    expect(document.body.textContent).not.toMatch(/אלבום/);
    expect(document.body.textContent).toContain("שישה קישורים");
  });
});
