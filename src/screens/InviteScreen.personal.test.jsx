// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* 192 G-05 / G-07 — a guest's personal entrance card (/card/:token?g=…):
 *  - "שתפו הזמנה" shared window.location.href, i.e. the guest's own card:
 *    name, table and the id their entry QR encodes. The friend's phone then
 *    showed the guest's code, and either one checked the guest in;
 *  - on a phone the name, table and code sat under the whole invitation and
 *    an "אשרו הגעה" button — the QR at 793px of a 664px screen. */
vi.mock("qrcode", () => ({ default: { toDataURL: async (payload) => "data:image/png;base64," + btoa(encodeURIComponent(payload)) } }));
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchEventByToken: async () => ({ cloudId: "c1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01", brideName: "דנה", groomName: "יוסי", rsvpToken: "rsvp1234" }),
}));
const { default: InviteScreen } = await import("./InviteScreen.jsx");

const shared = [];
beforeEach(() => {
  shared.length = 0;
  Object.defineProperty(navigator, "share", { configurable: true, value: async (d) => { shared.push(d); } });
});
const at = (path) => render(<MemoryRouter initialEntries={[path]}><Routes>
  <Route path="/card/:token" element={<InviteScreen />} />
</Routes></MemoryRouter>);
const PERSONAL = "/card/tok12345?g=g1&n=" + encodeURIComponent("יעל כהן") + "&t=" + encodeURIComponent("שולחן 4");

describe("the personal entrance card (192 G-05, G-07)", () => {
  it("shares the general invitation, never this guest's card", async () => {
    at(PERSONAL);
    await screen.findByAltText("קוד כניסה אישי");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /שתפו את ההזמנה הכללית/ })); });
    expect(shared).toHaveLength(1);
    expect(shared[0].url).toBe(window.location.origin + "/card/tok12345");
    expect(shared[0].url).not.toMatch(/[?&](g|n|t)=/);
  });

  it("the plain invitation still shares itself", async () => {
    at("/card/tok12345");
    await screen.findByText(/מתכבדים להזמינכם/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "שתפו הזמנה" })); });
    expect(shared[0].url).toBe(window.location.href);
  });

  it("puts the name, table and entry code before the invitation text and the RSVP button", async () => {
    at(PERSONAL);
    const qr = await screen.findByAltText("קוד כניסה אישי");
    const name = screen.getByText("יעל כהן");
    const text = screen.getByText(/מתכבדים להזמינכם/);
    const rsvp = screen.getByRole("link", { name: /אשרו הגעה/ });
    const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(name, text)).toBe(true);
    expect(before(qr, text)).toBe(true);
    expect(before(qr, rsvp)).toBe(true);
    expect(screen.getByText("שולחן 4")).toBeTruthy();
  });
});
