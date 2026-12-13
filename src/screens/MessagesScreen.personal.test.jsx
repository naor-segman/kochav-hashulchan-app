// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../test/dom.js";

// 138 — the messages a host sends one by one carry each guest's PERSONAL link
// where the page can take one (RSVP form, invitation, save-the-date, site).
// The token is minted at the send, not in the background; "sent" is still
// only written by "כן" (ת2).

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
let VIEWS = null;
vi.mock("../utils/publicTokens.js", async (orig) => ({ ...(await orig()), fetchGuestLinkViews: async () => VIEWS }));
const MessagesScreen = (await import("./MessagesScreen.jsx")).default;

const T = "pT1b2C3d4E5f6G7h8I9j0K";
const EV = {
  id: "e1", cloudId: "c1", name: "החתונה של דנה ויוסי", date: "2027-06-01", venue: "אולמי הגן",
  guests: [
    { id: "g1", name: "טל שוורץ", rsvp: "pending", phone: "0501234567" },
    { id: "g2", name: "נוי לוי", rsvp: "pending", phone: "0527654321", linkToken: T, linkSentAt: 1 },
  ],
  tables: [], seating: {}, tokens: { rsvp: "r1234567" },
};

let open;
beforeEach(() => { sessionStorage.clear(); VIEWS = null; open = vi.spyOn(window, "open").mockImplementation(() => null); });
afterEach(() => { open.mockRestore(); });

const mount = (ev = EV) => {
  const patchEvent = vi.fn();
  const r = render(<MemoryRouter><MessagesScreen activeEvent={ev} patchEvent={patchEvent} showToast={() => {}} /></MemoryRouter>);
  return { patchEvent, ...r };
};
const sentText = () => decodeURIComponent(new URL(open.mock.calls.at(-1)[0]).searchParams.get("text"));

describe("personal links in the messages", () => {
  it("a guest with a token: their own address, nothing written at the tap", async () => {
    const { patchEvent } = mount();
    fireEvent.click(screen.getByRole("button", { name: "שלחו בוואטסאפ לנוי לוי" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(sentText()).toContain(`/rsvp/r1234567?p=${T}`);
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("a guest without one: minted at the send, written to that guest, and the same token is in the message", async () => {
    const { patchEvent } = mount();
    fireEvent.click(screen.getByRole("button", { name: "שלחו בוואטסאפ לטל שוורץ" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(patchEvent).toHaveBeenCalledTimes(1);
    const out = patchEvent.mock.calls[0][0](EV);
    const token = out.guests.find(g => g.id === "g1").linkToken;
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(out.guests.find(g => g.id === "g2").linkToken).toBe(T);
    expect(out.messagesSent).toBeUndefined();                 // still not "sent" (ת2)
    expect(sentText()).toContain(`/rsvp/r1234567?p=${token}`);
  });

  it("the stage says the link is personal", () => {
    mount();
    expect(screen.getByText(/הקישור אישי לכל אורח/)).toBeInTheDocument();
  });

  it("who opened: צפה בהזמנה / לא פתח beside the name; nothing for a guest never sent", async () => {
    VIEWS = new Map([["g2", { lastViewedAt: "2027-05-01T10:00:00Z", views: 1 }]]);
    const { container } = mount({ ...EV, guests: [...EV.guests, { id: "g3", name: "רז", rsvp: "pending", phone: "0541112222", linkToken: "pZ1b2C3d4E5f6G7h8I9j0K", linkSentAt: 1 }] });
    await waitFor(() => expect(screen.getByText("צפה בהזמנה")).toBeInTheDocument());
    expect(screen.getByText("לא פתח")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-view]").length).toBe(2);   // g1 has no token
  });

  it("a guest who already answered shows no chip — an answer says more than a view (review 13.12)", async () => {
    VIEWS = new Map();
    const { container } = mount({ ...EV, guests: [
      ...EV.guests,
      { id: "g4", name: "אור", rsvp: "confirmed", phone: "0541113333", linkToken: "pY1b2C3d4E5f6G7h8I9j0K" },
      { id: "g5", name: "שי", rsvp: "declined", phone: "0541114444", linkToken: "pW1b2C3d4E5f6G7h8I9j0K" },
    ] });
    await waitFor(() => expect(container.querySelector('[data-view]')).not.toBeNull());
    // Only g2: pending with a link. g4 / g5 answered through theirs.
    expect([...container.querySelectorAll("[data-view]")].map(n => n.textContent)).toEqual(["לא פתח"]);
  });

  // Review 13.12: the send mints the token before WhatsApp opens. "לא פתח"
  // waits for the host's "כן"; a "לא" leaves the token and no claim.
  it("a token minted at a send the host then said 'לא' to: no 'לא פתח'", async () => {
    VIEWS = new Map();
    const { container } = mount({ ...EV, guests: [
      ...EV.guests,
      { id: "g6", name: "עדי", rsvp: "pending", phone: "0541115555", linkToken: "pV1b2C3d4E5f6G7h8I9j0K" },
    ] });
    await waitFor(() => expect(container.querySelector('[data-view]')).not.toBeNull());
    expect(container.querySelector('[data-view]').closest("div").textContent).toContain("נוי לוי");
    expect(container.querySelectorAll("[data-view]").length).toBe(1);
  });

  it("'כן' after a personal send records the link as sent; 'לא' does not", async () => {
    const { patchEvent } = mount();
    fireEvent.click(screen.getByRole("button", { name: "שלחו בוואטסאפ לטל שוורץ" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    // Apply every patch in order to an event, as useEvents would.
    const apply = () => patchEvent.mock.calls.reduce((e, [f]) => (typeof f === "function" ? f(e) : { ...e, ...f }), EV);
    fireEvent.click(screen.getByRole("button", { name: "לא נשלחה לטל שוורץ" }));
    expect(apply().guests.find(g => g.id === "g1").linkSentAt).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "שלחו בוואטסאפ לטל שוורץ" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "כן, נשלחה לטל שוורץ" }));
    const out = apply();
    expect(typeof out.guests.find(g => g.id === "g1").linkSentAt).toBe("number");
    expect(out.messagesSent.rsvp?.g1 ?? Object.values(out.messagesSent)[0].g1).toBeTruthy();
  });

  it("the save-the-date with no published page has no link to personalise", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /שמרו את התאריך/ }));
    expect(screen.queryByText(/הקישור אישי לכל אורח/)).toBeNull();
  });
});
