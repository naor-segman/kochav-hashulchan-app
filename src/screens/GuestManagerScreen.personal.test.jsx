// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor, within } from "../test/dom.js";

/* 138 — the guest list's per-guest WhatsApp button sends the guest's
 * PERSONAL link (minted at the send), each unanswered guest's row says whether
 * they opened it, and the guest's edit form holds "קישור אישי": copy / send. */

let user = { id: "u1" };
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user, loading: false }), AuthProvider: ({ children }) => children }));
let VIEWS = null;
vi.mock("../utils/publicTokens.js", async (orig) => ({ ...(await orig()), fetchGuestLinkViews: async () => VIEWS }));
const { default: GuestManagerScreen } = await import("./GuestManagerScreen.jsx");

const T = "pT1b2C3d4E5f6G7h8I9j0K";
const EV = {
  id: "e1", cloudId: "c1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01",
  tables: [], seating: {}, constraints: [],
  tokens: { rsvp: "rsvptok1", invite: "invtok1", gift: "g", album: "a", hostess: "h", collab: "c" },
  eventSite: { enabled: false },
  guests: [
    { id: "g1", name: "טל שוורץ", phone: "0501234567", side: "bride", group: "משפחה", count: 2, rsvp: "pending" },
    { id: "g2", name: "רון לוי", phone: "0521234567", side: "groom", group: "חברים", count: 1, rsvp: "pending", linkToken: T, linkSentAt: 1 },
    { id: "g3", name: "נועה גל", phone: "0531234567", side: "groom", group: "חברים", count: 1, rsvp: "confirmed", linkToken: "pN1b2C3d4E5f6G7h8I9j0K" },
  ],
};

let patched, opened;
beforeEach(() => { patched = []; opened = []; user = { id: "u1" }; VIEWS = null; window.open = (u) => { opened.push(u); }; });
const mount = (ev = EV) => {
  const patchEvent = vi.fn(fn => patched.push(fn(ev)));
  const r = render(<MemoryRouter><GuestManagerScreen activeEvent={ev} patchEvent={patchEvent} go={() => {}} showToast={() => {}} /></MemoryRouter>);
  return { patchEvent, ...r };
};

describe("the row's WhatsApp button sends the personal link", () => {
  it("a guest without a token gets one, and it is the one in the message", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "וואטסאפ: טל שוורץ" }));
    const token = patched.find(e => e.guests.find(g => g.id === "g1").linkToken)?.guests.find(g => g.id === "g1").linkToken;
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(decodeURIComponent(opened[0])).toContain(`/rsvp/rsvptok1?p=${token}`);
    expect(patched.at(-1).messagesSent.invitation.g1).toEqual(expect.any(Number));
    // …and the link counts as sent, so the row may now say "לא פתח" (review 13.12).
    expect(patched.at(-1).guests.find(g => g.id === "g1").linkSentAt).toEqual(expect.any(Number));
  });
  it("a guest with one keeps it", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "וואטסאפ: רון לוי" }));
    expect(decodeURIComponent(opened[0])).toContain(`/rsvp/rsvptok1?p=${T}`);
    expect(patched.every(e => e.guests.find(g => g.id === "g2").linkToken === T)).toBe(true);
  });
  it("with no account nothing is minted and nothing is sent", () => {
    user = null;
    mount();
    fireEvent.click(screen.getByRole("button", { name: "וואטסאפ: טל שוורץ" }));
    expect(opened).toEqual([]);
    expect(patched).toEqual([]);
  });
});

describe("who opened", () => {
  it("unanswered rows say צפה בהזמנה / לא פתח; an answered row and a never-sent row say nothing", async () => {
    VIEWS = new Map([["g9", { views: 1 }]]);
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[data-gid="g2"] [data-view]')).not.toBeNull());
    expect(container.querySelector('[data-gid="g2"] [data-view]').textContent).toBe("לא פתח");
    expect(container.querySelector('[data-gid="g1"] [data-view]')).toBeNull();   // never sent
    expect(container.querySelector('[data-gid="g3"] [data-view]')).toBeNull();   // answered
  });
  it("opened", async () => {
    VIEWS = new Map([["g2", { lastViewedAt: "2027-05-01T10:00:00Z", views: 2 }]]);
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[data-gid="g2"] [data-view]')?.textContent).toBe("צפה בהזמנה"));
  });
});

describe("the edit form's personal-link block", () => {
  it("copies the guest's personal address", async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { container } = mount();
    fireEvent.click(screen.getByRole("button", { name: "עריכה: רון לוי" }));
    const block = container.querySelector('[data-tour="guests.personal"]');
    expect(block.textContent).toContain("קישור אישי");
    fireEvent.click(within(block).getByRole("button", { name: "העתיקו קישור אישי: רון לוי" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/rsvp/rsvptok1?p=${T}`));
  });
  // Review 13.12: a copy may never be pasted anywhere, so it is not a send —
  // no "לא פתח" on its strength (an open still shows "צפה בהזמנה").
  it("copying is not recorded as a send", async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { container } = mount();
    fireEvent.click(screen.getByRole("button", { name: "עריכה: טל שוורץ" }));
    const block = container.querySelector('[data-tour="guests.personal"]');
    fireEvent.click(within(block).getByRole("button", { name: "העתיקו קישור אישי: טל שוורץ" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(patched.length).toBeGreaterThan(0);   // the token was minted…
    expect(patched.every(e => e.guests.find(g => g.id === "g1").linkSentAt === undefined)).toBe(true);   // …not sent
    expect(patched.every(e => !e.messagesSent)).toBe(true);
  });
});

// Owner 13.12: "כפתור החלפת קישור" — one guest's link replaced, the old one
// no longer greets (it is dropped, not aliased), and the send is forgotten.
describe("replacing one guest's personal link", () => {
  it("asks first, then gives the guest a new token and forgets the send", async () => {
    const ev = { ...EV, guests: EV.guests.map(g => (g.id === "g2" ? { ...g, linkTokenAliases: ["pO1b2C3d4E5f6G7h8I9j0K"] } : g)) };
    const { container } = mount(ev);
    fireEvent.click(screen.getByRole("button", { name: "עריכה: רון לוי" }));
    const block = container.querySelector('[data-tour="guests.personal"]');
    fireEvent.click(within(block).getByRole("button", { name: "החליפו קישור אישי: רון לוי" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("להחליף את הקישור האישי של \"רון לוי\"?");
    expect(dialog.textContent).toContain("ברגע שהשינוי יישמר");
    expect(patched).toEqual([]);   // nothing before the answer
    fireEvent.click(within(dialog).getByRole("button", { name: "החליפו את הקישור" }));
    await waitFor(() => expect(patched.length).toBe(1));
    const g = patched[0].guests.find(x => x.id === "g2");
    expect(g.linkToken).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(g.linkToken).not.toBe(T);
    expect(g.linkTokenAliases).toEqual(["pO1b2C3d4E5f6G7h8I9j0K"]);   // the old token NOT added
    expect("linkSentAt" in g).toBe(false);
    expect(patched[0].guests.find(x => x.id === "g3").linkToken).toBe("pN1b2C3d4E5f6G7h8I9j0K");
    expect(await within(block).findByRole("status")).toHaveTextContent("הקישור הקודם פותח עכשיו את ההזמנה הכללית, בלי השם.");
  });
  it("cancelled: nothing changes", async () => {
    const { container } = mount();
    fireEvent.click(screen.getByRole("button", { name: "עריכה: רון לוי" }));
    const block = container.querySelector('[data-tour="guests.personal"]');
    fireEvent.click(within(block).getByRole("button", { name: "החליפו קישור אישי: רון לוי" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "ביטול" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(patched).toEqual([]);
  });
  it("a guest with no link yet has nothing to replace", () => {
    const { container } = mount();
    fireEvent.click(screen.getByRole("button", { name: "עריכה: טל שוורץ" }));
    const block = container.querySelector('[data-tour="guests.personal"]');
    expect(within(block).queryByRole("button", { name: /החליפו קישור/ })).toBeNull();
  });
});
