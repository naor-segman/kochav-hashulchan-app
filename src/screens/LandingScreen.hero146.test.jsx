// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../test/dom.js";

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: LandingScreen } = await import("./LandingScreen.jsx");

/* Owner, 8.12 (146): the hero's second button was "צפו בהזמנה לדוגמה" — what
 * every competitor shows. It now opens how the whole system works; the sample
 * invitation keeps a door in the RSVP part. */
describe("the hero's second button (146)", () => {
  it("jumps to the 'how it works' section, which exists", () => {
    const { container } = render(<MemoryRouter><LandingScreen /></MemoryRouter>);
    const btn = screen.getByRole("link", { name: "ראו איך זה עובד" });
    expect(btn.getAttribute("href")).toBe("#how");
    expect(container.querySelector("section#how")).toBeTruthy();
  });

  it("the sample invitation is still reachable from the page", () => {
    render(<MemoryRouter><LandingScreen /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /צפו בהזמנה לדוגמה/ }).getAttribute("href")).toBe("/sample-invitation");
  });
});
