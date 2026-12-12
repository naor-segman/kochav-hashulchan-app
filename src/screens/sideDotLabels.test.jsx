// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

/* 192 AV-11 (verifier): the table chips said the side in words, but the
 * seating screen's WhatsApp list and the constraint rows still marked it with
 * a coloured dot only — and the two colours merge for a colour-blind host
 * (ΔE ~7). Each dot there now carries its side's name (sr-only + title). */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: SeatingScreen }     = await import("./SeatingScreen.jsx");
const { default: ConstraintsScreen } = await import("./ConstraintsScreen.jsx");

const EV = normalizeEvent({
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-01",
  brideName: "דנה", groomName: "יוסי", tokens: { invite: "inv12345" },
  guests: [
    { id: "g1", name: "רות לוי", phone: "0501234567", side: "bride", count: 1, rsvp: "confirmed" },
    { id: "g2", name: "אבי כהן", phone: "0507654321", side: "groom", count: 1, rsvp: "confirmed" },
  ],
  tables: [{ id: "t1", name: "1", capacity: 10, shape: "round" }],
  seating: { g1: "t1", g2: "t1" },
  constraints: [{ id: "c1", type: "together", guestA: "g1", guestB: "g2" }],
});
const props = { activeEvent: EV, patchEvent: vi.fn(), showToast: vi.fn(), go: vi.fn() };

describe("the side is named, not only coloured (AV-11)", () => {
  it("in the seating screen's WhatsApp list", () => {
    render(<MemoryRouter><SeatingScreen {...props} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /שלחו מספר שולחן בווטסאפ/ }));
    const row = (name) => screen.getByText(name, { selector: '[class*="waNotifyName"]' }).closest("a");
    expect(row("רות לוי").querySelector(".sr-only")?.textContent).toMatch(/דנה/);
    expect(row("אבי כהן").querySelector(".sr-only")?.textContent).toMatch(/יוסי/);
  });

  it("in a constraint row", () => {
    const { container } = render(<MemoryRouter><ConstraintsScreen {...props} /></MemoryRouter>);
    const names = [...container.querySelectorAll('[class*="cstWhoName"]')];
    expect(names.length).toBe(2);
    expect(names.map(n => n.querySelector(".sr-only")?.textContent)).toEqual([expect.stringMatching(/דנה/), expect.stringMatching(/יוסי/)]);
  });
});
