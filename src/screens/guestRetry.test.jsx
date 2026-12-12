// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, act, waitFor } from "../test/dom.js";
import { UNREACHABLE_TEXT } from "../data/guestCopy.js";

/* 192 G-12 / G-21 — every guest page that could not reach the server said
 * "…נסו לרענן את הדף" with no control at all (and in WhatsApp's in-app
 * browser a reload is not obvious), and four of them had their decorative ✦
 * read aloud before the heading. Each page now offers "נסו שוב", tries again
 * by itself when the browser comes back online, and hides the star. */
let down = true;
const EVENT = {
  cloudId: "c1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01", brideName: "דנה", groomName: "יוסי",
  rsvpToken: "tok12345", inviteToken: "tok12345", giftToken: "tok12345",
  site: { enabled: true, sections: {} },
  announcements: { invitation: { enabled: true }, saveTheDate: { enabled: true } },
};
const fail = () => { throw Object.assign(new Error("link unreachable"), { name: "LinkUnreachableError" }); };
vi.mock("../lib/supabase.js", async (orig) => ({ ...(await orig()), isSupabaseConfigured: true }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,AA==" } }));
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchEventByToken: async () => (down ? fail() : EVENT),
  fetchCollabEvent: async () => (down ? fail() : { cloudId: "c1", name: "החתונה של דנה ויוסי", type: "חתונה" }),
  fetchCollabGuests: async () => (down ? fail() : []),
  fetchGiftWall: async () => [],
  fetchAlbumPhotos: async () => [],
}));

const PAGES = {
  rsvp:       { route: "/rsvp/:token",       path: "/rsvp/tok12345",       load: () => import("./RSVPScreen.jsx"),        ready: /האם תגיע/ },
  card:       { route: "/card/:token",       path: "/card/tok12345",       load: () => import("./InviteScreen.jsx"),      ready: /מתכבדים להזמינכם/ },
  gift:       { route: "/gift/:token",       path: "/gift/tok12345",       load: () => import("./GiftScreen.jsx"),        ready: /סכום המתנה/ },
  album:      { route: "/album/:token",      path: "/album/tok12345",      load: () => import("./AlbumScreen.jsx"),       ready: /האלבום של דנה ויוסי/ },
  invite:     { route: "/invite/:token",     path: "/invite/tok12345",     load: () => import("./EventSiteScreen.jsx"),   ready: /אישור הגעה/ },
  invitation: { route: "/invitation/:token", path: "/invitation/tok12345", load: () => import("./AnnouncementScreen.jsx"), props: { kind: "invitation" }, ready: /דנה/ },
  collab:     { route: "/collab/:token",     path: "/collab/tok12345",     load: () => import("./CollabScreen.jsx"),      ready: /טבלת האורחים השיתופית/ },
};

// The pages are imported dynamically, and some load more of themselves once
// the event arrives; under a full parallel run that took over the 1000ms
// default of findBy*, and "invitation … online" failed 1 run in 3 (192 round
// 2). A generous wait costs nothing when the page is quick.
const WAIT = { timeout: 8000 };

async function openPage(key) {
  const { route, path, load, props = {} } = PAGES[key];
  const { default: Screen } = await load();
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={<Screen {...props} />} /></Routes></MemoryRouter>);
  await screen.findByText(UNREACHABLE_TEXT.title, {}, WAIT);
}

beforeEach(() => { down = true; });

describe.each(Object.keys(PAGES))("%s, with the server unreachable (192 G-12, G-21)", { timeout: 20000 }, (key) => {
  it("offers 'נסו שוב', and a press loads the page once the server answers", async () => {
    await openPage(key);
    expect(document.body.textContent).not.toMatch(/נסו לרענן את הדף/);
    const btn = screen.getByRole("button", { name: "נסו שוב עכשיו" });
    down = false;
    await act(async () => { fireEvent.click(btn); });
    expect((await screen.findAllByText(PAGES[key].ready, {}, WAIT)).length).toBeGreaterThan(0);
    expect(screen.queryByText(UNREACHABLE_TEXT.title)).toBeNull();
  });

  it("tries again by itself when the browser comes back online", async () => {
    await openPage(key);
    down = false;
    // The page starts listening for "online" in an effect; under a loaded CI
    // run the event could fire before that effect had run, and nothing loaded
    // (failed on main after #136). Fire it until the page answers — still
    // only "online" can reload it here: the 15s timer is longer than WAIT.
    await waitFor(async () => {
      await act(async () => { window.dispatchEvent(new Event("online")); });
      expect(screen.queryAllByText(PAGES[key].ready).length).toBeGreaterThan(0);
    }, { ...WAIT, interval: 250 });
  });

  it("the decorative star is not read aloud", async () => {
    await openPage(key);
    const main = document.querySelector("main");
    const exposed = [...main.querySelectorAll("*")].filter(el =>
      /✦/.test(el.textContent) && !el.closest('[aria-hidden="true"]') && el.children.length === 0);
    expect(exposed).toHaveLength(0);
  });
});
