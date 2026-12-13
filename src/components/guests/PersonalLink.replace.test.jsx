// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";
import { linkViewOf, linkViewStatus } from "../../utils/guestLink.js";
import { replacePersonalLink } from "../../utils/personalInvite.js";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "../../utils/cloudSync.js";
import { normalizeEvent, duplicateEvent } from "../../utils/eventHelpers.js";
import { mergeGuests } from "../../utils/guestDuplicates.js";

// 138 leftover (13.12): after "החליפו קישור" the guest list still said
// "צפה בהזמנה" — the view rows are keyed by guest id, so the OLD link's open
// was still there — and the messages screen still counted the invitation as
// sent, though what it sent is now a dead link. After a replace: views from
// before it do not count, and the invitation is offered again.

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
let VIEWS = null;
vi.mock("../../utils/publicTokens.js", async (orig) => ({ ...(await orig()), fetchGuestLinkViews: async () => VIEWS }));
const { ReplacePersonalLink } = await import("./PersonalLink.jsx");
const MessagesScreen = (await import("../../screens/MessagesScreen.jsx")).default;

const OLD = "pA1b2C3d4E5f6G7h8I9j0K";
const SENT = Date.parse("2027-05-01T08:00:00Z");
const EV = {
  id: "e1", cloudId: "c1", name: "החתונה", date: "2027-06-01", venue: "אולמי הגן",
  guests: [
    { id: "g1", name: "נוי לוי", rsvp: "pending", phone: "0527654321", linkToken: OLD, linkSentAt: SENT },
    { id: "g2", name: "טל שוורץ", rsvp: "pending", phone: "0501234567", linkToken: "pB1b2C3d4E5f6G7h8I9j0K", linkSentAt: SENT },
  ],
  tables: [], seating: {}, tokens: { rsvp: "r1234567" },
  messagesSent: { saveTheDate: { g1: 1, g2: 1 }, invitation: { g1: SENT, g2: SENT } },
};
// g1 opened the OLD link before the replace.
const OLD_VIEW = { lastViewedAt: "2027-05-02T10:00:00Z", views: 3 };

let open;
beforeEach(() => { sessionStorage.clear(); VIEWS = null; open = vi.spyOn(window, "open").mockImplementation(() => null); });
afterEach(() => { open.mockRestore(); vi.useRealTimers(); });

/** Press "החליפו קישור" for g1 at `now`, confirm, and return the event after the patch. */
async function replaceThroughButton(now) {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  const patchEvent = vi.fn();
  render(<ReplacePersonalLink guest={EV.guests[0]} patchEvent={patchEvent} confirm={async () => true} showToast={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "החליפו קישור אישי: נוי לוי" }));
  await waitFor(() => expect(patchEvent).toHaveBeenCalledTimes(1));
  vi.useRealTimers();
  return patchEvent.mock.calls[0][0](EV);
}

describe("after החליפו קישור", () => {
  it("the old link's opens no longer read צפה בהזמנה; an open after the replace does", async () => {
    const after = await replaceThroughButton(Date.parse("2027-05-03T09:00:00Z"));
    const g1 = after.guests.find(g => g.id === "g1");
    expect(g1.linkToken).not.toBe(OLD);
    expect(g1.linkReplacedAt).toBe(Date.parse("2027-05-03T09:00:00Z"));
    const views = new Map([["g1", OLD_VIEW]]);
    expect(linkViewOf(g1, views)).toBeUndefined();
    expect(linkViewStatus(g1, views)).toBe("");           // and not "לא פתח" either: the new link was not sent
    const fresh = new Map([["g1", { lastViewedAt: "2027-05-04T10:00:00Z", views: 4 }]]);
    expect(linkViewStatus(g1, fresh)).toBe("viewed");
    // A merged row's view (formerIds) is cut the same way.
    expect(linkViewOf({ ...g1, formerIds: ["x"] }, new Map([["x", OLD_VIEW]]))).toBeUndefined();
    // Nobody else's views change.
    expect(linkViewStatus(after.guests[1], new Map([["g2", OLD_VIEW]]))).toBe("viewed");
  });

  it("the invitation is offered again for that guest only; other stages keep their marks", async () => {
    const after = await replaceThroughButton(Date.parse("2027-05-03T09:00:00Z"));
    expect(after.messagesSent.invitation).toEqual({ g2: SENT });
    expect(after.messagesSent.saveTheDate).toEqual({ g1: 1, g2: 1 });
  });

  it("the messages screen: no צפה בהזמנה chip, and נוי is to send again, not נשלח", async () => {
    const after = await replaceThroughButton(Date.parse("2027-05-03T09:00:00Z"));
    VIEWS = new Map([["g1", OLD_VIEW], ["g2", OLD_VIEW]]);
    const { container } = render(<MemoryRouter><MessagesScreen activeEvent={after} patchEvent={vi.fn()} showToast={() => {}} /></MemoryRouter>);
    await waitFor(() => expect(container.querySelectorAll('[data-view="viewed"]').length).toBe(1));   // g2's only
    expect(screen.getByRole("button", { name: "שלחו בוואטסאפ לנוי לוי" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "שלחו שוב לטל שוורץ" })).toBeInTheDocument();
  });

  it("an unknown guest: the same event back", () => {
    expect(replacePersonalLink(EV, "nope", "pZ9y8X7w6V5u4T3s2R1q0P", 1)).toBe(EV);
  });
});

describe("linkReplacedAt survives, and does not travel (bug class 3)", () => {
  const ev = normalizeEvent(replacePersonalLink(EV, "g1", "pZ9y8X7w6V5u4T3s2R1q0P", 1765000000000));
  it("local → cloud → local, and normalizeEvent", () => {
    const payload = mapLocalEventToCloudPayload(ev, "user-1");
    const back = mapCloudEventToLocalEvent({ ...payload, id: "cloud-uuid", created_at: new Date(0).toISOString() });
    expect(back.guests.find(g => g.id === "g1").linkReplacedAt).toBe(1765000000000);
    expect(back.messagesSent.invitation).toEqual({ g2: SENT });
    expect(normalizeEvent(JSON.parse(JSON.stringify(ev))).guests[0].linkReplacedAt).toBe(1765000000000);
  });
  it("duplicateEvent drops it with the token", () => {
    expect(duplicateEvent(ev).guests.every(g => g.linkReplacedAt === undefined)).toBe(true);
  });
  it("a merge keeps the replace time of the token the row keeps", () => {
    const two = { ...ev, guests: [
      { id: "k", name: "דנה", linkToken: "pK1b2C3d4E5f6G7h8I9j0K" },
      { id: "d", name: "דנה", linkToken: "pD1b2C3d4E5f6G7h8I9j0K", linkReplacedAt: 99 },
    ] };
    expect(mergeGuests(two, "k", "d").guests.find(g => g.id === "k").linkReplacedAt).toBeUndefined();
    expect(mergeGuests(two, "d", "k").guests.find(g => g.id === "d").linkReplacedAt).toBe(99);
  });
});
