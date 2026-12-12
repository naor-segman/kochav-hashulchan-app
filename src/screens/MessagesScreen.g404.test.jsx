// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../test/dom.js";

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const MessagesScreen = (await import("./MessagesScreen.jsx")).default;

/* 192 G4-04: 126 buttons all named "שלחו בוואטסאפ" — a screen reader could
 * not tell whom each one sends to. The name now ends with the guest's. */
describe("messages — each send button names its guest", () => {
  it("two guests, two different names, visible words first", () => {
    const ev = { id: "e1", name: "החתונה", date: "2027-06-01", venue: "אולם",
      guests: [{ id: "g1", name: "טל שוורץ", rsvp: "pending", phone: "0501234567" },
               { id: "g2", name: "רון לוי", rsvp: "pending", phone: "0501234568" }],
      tables: [], seating: {}, tokens: { rsvp: "r1234567" } };
    render(<MemoryRouter><MessagesScreen activeEvent={ev} patchEvent={vi.fn()} showToast={() => {}} /></MemoryRouter>);
    expect(screen.getByRole("button", { name: "שלחו בוואטסאפ לטל שוורץ" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "שלחו בוואטסאפ לרון לוי" })).toBeInTheDocument();
  });
});
