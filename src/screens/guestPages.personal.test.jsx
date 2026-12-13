// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, waitFor, fireEvent } from "../test/dom.js";

/* 138 — the guest's side of the personal link. Opened with ?p=<guest token>:
 * the invitation, the site and the RSVP form greet the guest by name, the RSVP
 * form starts filled with what the host has for them, the answer carries the
 * token, the token rides on to the RSVP button, and the open is stamped. Opened
 * without it — or with a token the server does not know — every page is
 * exactly the general one. */

const T = "pA1b2C3d4E5f6G7h8I9j0K";
const submitRSVP = vi.fn(async () => {});
const markPersonalLinkViewed = vi.fn(async () => {});
let PERSONAL = null;
const fetchPersonalGuest = vi.fn(async () => PERSONAL);
const EVENT = {
  cloudId: "c1", name: "החתונה של דנה ויוסי", type: "חתונה", brideName: "דנה", groomName: "יוסי",
  date: "2099-06-01", venue: "אולמי הגן", rsvpToken: "rsvptok1", inviteToken: "invtok01",
  site: { enabled: true, sections: {} },
  announcements: { invitation: { enabled: true, showRsvp: true, showSite: true, headline: "מתחתנים!" } },
};
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  submitRSVP: (...a) => submitRSVP(...a),
  fetchEventByToken: async () => EVENT,
  fetchPersonalGuest: (...a) => fetchPersonalGuest(...a),
  markPersonalLinkViewed: (...a) => markPersonalLinkViewed(...a),
  fetchGiftWall: async () => [],
}));
// What the "הוסיפו ליומן" files carry (review 13.12): the page's address, but
// never the guest's own token — a calendar entry gets forwarded.
const ics = vi.hoisted(() => ({ args: [] }));
vi.mock("../utils/calendarFile.js", async (orig) => {
  const m = await orig();
  return { ...m, buildEventIcs: (a) => { ics.args.push(a); return m.buildEventIcs(a); }, downloadIcs: () => {} };
});
const { default: RSVPScreen } = await import("./RSVPScreen.jsx");
const { default: AnnouncementScreen } = await import("./AnnouncementScreen.jsx");
const { default: EventSiteScreen } = await import("./EventSiteScreen.jsx");

beforeEach(() => {
  PERSONAL = null; submitRSVP.mockClear(); markPersonalLinkViewed.mockClear(); fetchPersonalGuest.mockClear();
});

const at = (path, el, route) => render(<MemoryRouter initialEntries={[path]}><Routes>
  <Route path={route} element={el} />
</Routes></MemoryRouter>);
const rsvp = (q = "") => at(`/rsvp/rsvptok1${q}`, <RSVPScreen />, "/rsvp/:token");

describe("the RSVP form from a personal link", () => {
  beforeEach(() => { PERSONAL = { name: "משפחת לוי", count: 4, status: null, meal: "", companions: ["רותי", "נועם"] }; });

  it("greets the guest and asks the server with the page's own token", async () => {
    rsvp(`?p=${T}`);
    expect(await screen.findByText(/משפחת לוי/)).toBeInTheDocument();
    expect(fetchPersonalGuest).toHaveBeenCalledWith("rsvp", "rsvptok1", T);
    expect(markPersonalLinkViewed).toHaveBeenCalledWith("rsvp", "rsvptok1", T);
  });

  it("the form starts filled — name, party size, companions — and the answer carries the token", async () => {
    rsvp(`?p=${T}`);
    await screen.findByText(/משפחת לוי/);
    fireEvent.click(screen.getByRole("button", { name: /כן, אגיע בשמחה/ }));
    expect(screen.getByLabelText(/שם מלא/).value).toBe("משפחת לוי");
    expect(screen.getByLabelText("כמה מגיעים?").value).toBe("4");
    expect(screen.getByDisplayValue("רותי")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /שליחה|אישור|שלחו/ }));
    await waitFor(() => expect(submitRSVP).toHaveBeenCalled());
    const [tok, resp] = submitRSVP.mock.calls[0];
    expect(tok).toBe("rsvptok1");
    expect(resp).toMatchObject({ name: "משפחת לוי", guestsCount: 4, guestToken: T, companions: ["רותי", "נועם"] });
  });

  // Review 13.12: the form capped at 20 and the host's 25 came back as 20 —
  // applied by itself, since a personal answer lands without the host.
  it("a party the host invited for more than 20: the prefill is sent as it is", async () => {
    PERSONAL = { ...PERSONAL, count: 25, companions: [] };
    rsvp(`?p=${T}`);
    await screen.findByText(/משפחת לוי/);
    fireEvent.click(screen.getByRole("button", { name: /כן, אגיע בשמחה/ }));
    const field = screen.getByLabelText("כמה מגיעים?");
    expect(field.value).toBe("25");
    expect(field.max).toBe("25");
    expect(screen.queryByText(/עד 20/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /שליחה|אישור|שלחו/ }));
    await waitFor(() => expect(submitRSVP).toHaveBeenCalled());
    expect(submitRSVP.mock.calls[0][1].guestsCount).toBe(25);
  });

  it("…and the host's number is the ceiling, said out loud", async () => {
    PERSONAL = { ...PERSONAL, count: 25, companions: [] };
    rsvp(`?p=${T}`);
    await screen.findByText(/משפחת לוי/);
    fireEvent.click(screen.getByRole("button", { name: /כן, אגיע בשמחה/ }));
    fireEvent.change(screen.getByLabelText("כמה מגיעים?"), { target: { value: "40" } });
    expect(screen.getByText(/אפשר לאשר כאן עד 25/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /שליחה|אישור|שלחו/ }));
    await waitFor(() => expect(submitRSVP).toHaveBeenCalled());
    expect(submitRSVP.mock.calls[0][1].guestsCount).toBe(25);
  });

  it("the general link keeps its 20", async () => {
    rsvp();
    fireEvent.click(await screen.findByRole("button", { name: /כן, אגיע בשמחה/ }));
    fireEvent.change(screen.getByLabelText(/שם מלא/), { target: { value: "מישהו" } });
    fireEvent.change(screen.getByLabelText("כמה מגיעים?"), { target: { value: "25" } });
    expect(screen.getByText(/אפשר לאשר כאן עד 20/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /שליחה|אישור|שלחו/ }));
    await waitFor(() => expect(submitRSVP).toHaveBeenCalled());
    expect(submitRSVP.mock.calls[0][1].guestsCount).toBe(20);
  });

  it("what the guest types wins over the prefill", async () => {
    rsvp(`?p=${T}`);
    await screen.findByText(/משפחת לוי/);
    fireEvent.click(screen.getByRole("button", { name: /כן, אגיע בשמחה/ }));
    fireEvent.change(screen.getByLabelText(/שם מלא/), { target: { value: "יוסי לוי" } });
    fireEvent.change(screen.getByLabelText("כמה מגיעים?"), { target: { value: "2" } });
    expect(screen.getByLabelText(/שם מלא/).value).toBe("יוסי לוי");
    expect(screen.getByLabelText("כמה מגיעים?").value).toBe("2");
  });

  it("a guest who answered before is told this page updates it", async () => {
    PERSONAL = { ...PERSONAL, status: "yes" };
    rsvp(`?p=${T}`);
    expect(await screen.findByText("כבר אישרתם הגעה — אפשר לעדכן כאן.")).toBeInTheDocument();
  });
});

describe("the RSVP form without a personal link is the general one", () => {
  it("no p: nothing asked, nothing stamped, an empty form, no token in the answer", async () => {
    rsvp();
    await screen.findByText("החתונה של דנה ויוסי");
    expect(fetchPersonalGuest).not.toHaveBeenCalled();
    expect(markPersonalLinkViewed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /לא אוכל להגיע/ }));
    const nameField = screen.getByLabelText(/שם/);
    expect(nameField.value).toBe("");
    fireEvent.change(nameField, { target: { value: "אורח" } });
    fireEvent.submit(nameField.closest("form"));
    await waitFor(() => expect(submitRSVP).toHaveBeenCalled());
    expect(submitRSVP.mock.calls[0][1].guestToken).toBeNull();
  });
  it("an unknown token: the general page, no greeting", async () => {
    PERSONAL = null;
    rsvp(`?p=${T}`);
    await screen.findByText("החתונה של דנה ויוסי");
    await waitFor(() => expect(fetchPersonalGuest).toHaveBeenCalled());
    expect(screen.queryByText(/מחכים לכם/)).toBeNull();
  });
});

describe("the invitation and the site", () => {
  beforeEach(() => { PERSONAL = { name: "משפחת לוי", count: 4, status: null, meal: "", companions: [] }; });

  it("the invitation is addressed to the guest, and its buttons carry the token on", async () => {
    at(`/invitation/invtok01?p=${T}`, <AnnouncementScreen kind="invitation" />, "/invitation/:token");
    expect(await screen.findByText("משפחת לוי")).toBeInTheDocument();
    // Light, not the formal "לכבוד" (owner 13.12).
    expect(screen.getByText("משפחת לוי").closest("p").textContent).toBe("משפחת לוי, מחכים לכם! 🎉");
    expect(screen.queryByText(/לכבוד/)).toBeNull();
    expect(fetchPersonalGuest).toHaveBeenCalledWith("invite", "invtok01", T);
    expect(markPersonalLinkViewed).toHaveBeenCalledWith("invite", "invtok01", T);
    expect(screen.getByRole("link", { name: /אישור הגעה/ }).getAttribute("href")).toBe(`/rsvp/rsvptok1?p=${T}`);
    expect(screen.getByRole("link", { name: /לאתר האירוע/ }).getAttribute("href")).toBe(`/invite/invtok01?p=${T}`);
  });
  it("its calendar file links the invitation without the guest's token", async () => {
    window.history.replaceState({}, "", `/invitation/invtok01?p=${T}&utm=wa#top`);
    ics.args.length = 0;
    at(`/invitation/invtok01?p=${T}`, <AnnouncementScreen kind="invitation" />, "/invitation/:token");
    await screen.findByText("משפחת לוי");
    fireEvent.click(screen.getByRole("button", { name: /הוסיפו ליומן/ }));
    expect(ics.args).toHaveLength(1);
    expect(ics.args[0].url).toContain("/invitation/invtok01");
    expect(ics.args[0].url).toContain("utm=wa");
    expect(ics.args[0].url).not.toContain(T);
    window.history.replaceState({}, "", "/");
  });
  it("the general invitation: no addressee, plain buttons", async () => {
    at("/invitation/invtok01", <AnnouncementScreen kind="invitation" />, "/invitation/:token");
    await screen.findByText("מתחתנים!");
    expect(screen.queryByText(/מחכים לכם/)).toBeNull();
    expect(screen.getByRole("link", { name: /אישור הגעה/ }).getAttribute("href")).toBe("/rsvp/rsvptok1");
  });
  it("the host's in-app preview never stamps a view", async () => {
    render(<MemoryRouter initialEntries={[`/x?p=${T}`]}><AnnouncementScreen kind="invitation"
      localEvent={{ name: "א", date: "2099-06-01", tokens: { rsvp: "r", invite: "i" }, announcements: EVENT.announcements }} /></MemoryRouter>);
    await screen.findByText("מתחתנים!");
    expect(markPersonalLinkViewed).not.toHaveBeenCalled();
  });
  it("the site greets the guest and its RSVP button carries the token", async () => {
    at(`/invite/invtok01?p=${T}`, <EventSiteScreen />, "/invite/:token");
    expect(await screen.findByText("משפחת לוי")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: /אישור הגעה/ });
    expect(links.every(a => a.getAttribute("href") === `/rsvp/rsvptok1?p=${T}`)).toBe(true);
  });
  it("the site's calendar file carries no guest token", async () => {
    window.history.replaceState({}, "", `/invite/invtok01?p=${T}`);
    ics.args.length = 0;
    const site = EVENT.site;
    EVENT.site = { ...site, sections: { location: true } };
    try {
      at(`/invite/invtok01?p=${T}`, <EventSiteScreen />, "/invite/:token");
      await screen.findByText("משפחת לוי");
      fireEvent.click(screen.getAllByRole("button", { name: /הוסיפו ליומן/ })[0]);
      expect(ics.args).toHaveLength(1);
      expect(ics.args[0].url).toMatch(/\/invite\/invtok01$/);
    } finally {
      EVENT.site = site;
      window.history.replaceState({}, "", "/");
    }
  });
});

describe("after answering from a personal link", () => {
  beforeEach(() => { PERSONAL = { name: "משפחת לוי", count: 2, status: null, meal: "", companions: [] }; });
  it("'לאתר האירוע' carries the token on (the site greets them); the calendar file does not", async () => {
    ics.args.length = 0;
    rsvp(`?p=${T}`);
    await screen.findByText(/משפחת לוי/);
    fireEvent.click(screen.getByRole("button", { name: /כן, אגיע בשמחה/ }));
    fireEvent.click(screen.getByRole("button", { name: /שליחה|אישור|שלחו/ }));
    const site = await screen.findByRole("link", { name: /לאתר האירוע/ });
    expect(site.getAttribute("href")).toBe(`/invite/invtok01?p=${T}`);
    fireEvent.click(screen.getByRole("button", { name: /הוסיפו את התאריך ליומן/ }));
    expect(ics.args.at(-1).url).toBe(`${window.location.origin}/invite/invtok01`);
  });
  it("the general link: the plain site address", async () => {
    rsvp();
    fireEvent.click(await screen.findByRole("button", { name: /כן, אגיע בשמחה/ }));
    fireEvent.change(screen.getByLabelText(/שם מלא/), { target: { value: "מישהו" } });
    fireEvent.click(screen.getByRole("button", { name: /שליחה|אישור|שלחו/ }));
    expect((await screen.findByRole("link", { name: /לאתר האירוע/ })).getAttribute("href")).toBe("/invite/invtok01");
  });
});

// Owner 13.12: "הנוסח צריך להיות קצת יותר קליל … גם ככה הם יכולים לשנות אותו".
describe("the greeting — light by default, the host's own when written", () => {
  const nameEl = () => screen.getByText("משפחת לוי", { selector: "bdi" });
  it("RSVP form: the default line, the name in <bdi>", async () => {
    PERSONAL = { name: "משפחת לוי", count: 2, status: null, meal: "", companions: [] };
    rsvp(`?p=${T}`);
    await screen.findByText("משפחת לוי", { selector: "bdi" });
    expect(nameEl().parentElement.textContent).toBe("משפחת לוי, מחכים לכם! 🎉");
  });
  for (const [page, open] of [
    ["RSVP form", () => rsvp(`?p=${T}`)],
    ["invitation", () => at(`/invitation/invtok01?p=${T}`, <AnnouncementScreen kind="invitation" />, "/invitation/:token")],
    ["site", () => at(`/invite/invtok01?p=${T}`, <EventSiteScreen />, "/invite/:token")],
  ]) {
    it(`${page}: the host's line, the name where {שם} is`, async () => {
      PERSONAL = { name: "משפחת לוי", count: 2, status: null, meal: "", companions: [], greeting: "היי {שם}, איזה כיף שאתם באים 💛" };
      open();
      await screen.findByText("משפחת לוי", { selector: "bdi" });
      expect(nameEl().parentElement.textContent.startsWith("היי משפחת לוי, איזה כיף שאתם באים 💛")).toBe(true);
      expect(screen.queryByText(/מחכים לכם/)).toBeNull();
    });
  }
});
