// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../test/dom.js";
import { EVENT_TYPES } from "../data/constants.js";

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: LandingScreen } = await import("./LandingScreen.jsx");

/* 192 r3 (after MP-07) — "אז מה אתם חוגגים?". The card "בר ובת מצווה" opened
 * /start?type=בר מצווה and "ברית ובריתה" opened the brit: a bat-mitzvah or
 * britah host met "מי חוגג בר מצווה?" and had to change the select. A card
 * that names two celebrations now opens each with its own type. */
const typeOf = (a) => new URLSearchParams(a.getAttribute("href").split("?")[1]).get("type");

describe("the celebration cards open the type they name", () => {
  it("both halves of a two-name card have their own way in", () => {
    render(<MemoryRouter><LandingScreen /></MemoryRouter>);
    for (const t of ["בר מצווה", "בת מצווה", "ברית", "בריתה"]) {
      const a = screen.getByRole("link", { name: `${t} ←` });
      expect(typeOf(a), t).toBe(t);
    }
  });
  it("every card's link carries a stored Hebrew type (bug class 1), and every type a card names is reachable", () => {
    const { container } = render(<MemoryRouter><LandingScreen /></MemoryRouter>);
    const links = [...container.querySelectorAll('a[href^="/start?type="]')];
    const types = links.map(typeOf);
    for (const t of types) expect(EVENT_TYPES).toContain(t);
    expect(new Set(types)).toEqual(new Set(["חתונה", "בר מצווה", "בת מצווה", "ברית", "בריתה", "חינה", "אירוע עסקי"]));
  });
  it("no link sits inside another", () => {
    const { container } = render(<MemoryRouter><LandingScreen /></MemoryRouter>);
    expect(container.querySelectorAll("a a")).toHaveLength(0);
  });
});
