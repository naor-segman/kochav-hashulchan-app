// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { defaultEventSite } from "../data/eventSiteTemplates.js";

/* 192 audit, the published event site (/invite/:token):
 *  G-06 "השאירו ברכה" opened the gift form, which refuses to send without ₪50+;
 *  G-08 the ☰ menu stayed open after a tap outside it (the heading landing
 *       under the sticky bar is measured in qa/guestPhone192.mjs site);
 *  G-09 after the event the site still said "אישור הגעה" twice;
 *  G-22 gallery photos were background-image divs that could not be opened. */
vi.mock("../utils/publicTokens.js", async (orig) => ({ ...(await orig()), fetchGiftWall: async () => [] }));
const { default: EventSiteScreen } = await import("./EventSiteScreen.jsx");

const open = (over = {}) => render(
  <MemoryRouter>
    <EventSiteScreen localEvent={{
      name: "החתונה", type: "חתונה", date: "2027-06-01", brideName: "דנה", groomName: "יוסי",
      eventSite: { ...defaultEventSite("חתונה"), enabled: true, gallery: ["https://img/1.png", "https://img/2.png"],
        schedule: [{ id: "s1", time: "19:00", title: "קבלת פנים" }],
        sections: { ...defaultEventSite("חתונה").sections, blessings: true, gallery: true, schedule: true } },
      tokens: { gift: "gifttok123", rsvp: "rsvptok123" }, ...over,
    }} />
  </MemoryRouter>
);

describe("the event site (192)", () => {
  it("G-06: the empty blessings wall says its link is the gift-and-blessing form", async () => {
    open();
    const link = await screen.findByRole("link", { name: "שלחו ברכה עם מתנה" });
    expect(link).toHaveAttribute("href", "/gift/gifttok123");
    expect(screen.queryByRole("link", { name: "השאירו ברכה" })).toBeNull();
  });

  it("G-09: before the event it invites to RSVP; after it, it does not", async () => {
    const { unmount } = open();
    expect(screen.getAllByRole("link", { name: /אישור הגעה/ }).length).toBeGreaterThan(0);
    unmount();
    open({ date: "2020-01-01" });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryAllByRole("link", { name: /אישור הגעה/ })).toHaveLength(0);
  });

  it("G-08: the menu closes on a tap outside it", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "תפריט" }));
    expect(document.getElementById("site-nav-menu")).toBeTruthy();
    fireEvent.pointerDown(document.querySelector("main"));
    expect(document.getElementById("site-nav-menu")).toBeNull();
    // A tap inside the bar is not "outside".
    fireEvent.click(screen.getByRole("button", { name: "תפריט" }));
    fireEvent.pointerDown(document.getElementById("site-nav-menu"));
    expect(document.getElementById("site-nav-menu")).toBeTruthy();
  });

  it("G-22: a gallery photo is a named button that opens it full size, and Escape closes it", async () => {
    open();
    const btn = screen.getByRole("button", { name: "הגדלת תמונה 2 מתוך 2" });
    btn.focus();
    fireEvent.click(btn);
    const dlg = screen.getByRole("dialog", { name: "תמונה מהאירוע" });
    expect(dlg.querySelector("img").getAttribute("src")).toBe("https://img/2.png");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(btn);
  });
});
