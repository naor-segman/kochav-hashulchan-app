// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: SampleInvitationScreen } = await import("./SampleInvitationScreen.jsx");

/* 146 (owner, 8.12, in the walkthrough): he built the page and still did not
 * see that the phone is live — "לחצו על הסמארטפון 👆" says so; and the button
 * that promised an invitation but opened the whole event now says what it does. */
describe("the sample invitation page (146)", () => {
  it("says the phone can be pressed — and the line is a button that does it (192 SI-28)", () => {
    render(<MemoryRouter><SampleInvitationScreen /></MemoryRouter>);
    const hint = screen.getByRole("button", { name: /לחצו על הסמארטפון/ });
    fireEvent.click(hint);
    // The visitor took over: the hint has done its job and goes.
    expect(screen.queryByRole("button", { name: /לחצו על הסמארטפון/ })).toBeNull();
  });

  it("invites a try of the system, not an invitation it does not open", () => {
    render(<MemoryRouter><SampleInvitationScreen /></MemoryRouter>);
    const cta = screen.getByRole("link", { name: /מוזמנים להתנסות בעצמכם/ });
    expect(cta.getAttribute("href")).toBe("/app");
    expect(document.body.textContent).not.toContain("צרו הזמנה לאירוע שלכם");
  });
});

/* 192 SI-06: on a touch screen the phone trapped every swipe — the page could
 * not be scrolled past it. There it starts locked under a clear cover; a tap
 * hands it over, and "חזרה לגלילת העמוד" gives the page back. */
describe("the sample phone on a touch screen (192 SI-06)", () => {
  const coarse = (on) => {
    window.matchMedia = (q) => ({ matches: on && q.includes("pointer: coarse"), addEventListener() {}, removeEventListener() {} });
  };
  it("starts locked; a tap unlocks; the page can take its scrolling back", () => {
    coarse(true);
    render(<MemoryRouter><SampleInvitationScreen /></MemoryRouter>);
    const cover = screen.getByRole("button", { name: "לדפדף בתוך ההזמנה לדוגמה" });
    fireEvent.click(cover);
    expect(screen.queryByRole("button", { name: "לדפדף בתוך ההזמנה לדוגמה" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "חזרה לגלילת העמוד" }));
    expect(screen.getByRole("button", { name: "לדפדף בתוך ההזמנה לדוגמה" })).toBeTruthy();
    delete window.matchMedia;
  });
  it("with a mouse there is nothing to unlock", () => {
    coarse(false);
    render(<MemoryRouter><SampleInvitationScreen /></MemoryRouter>);
    expect(screen.queryByRole("button", { name: "לדפדף בתוך ההזמנה לדוגמה" })).toBeNull();
    delete window.matchMedia;
  });
});
