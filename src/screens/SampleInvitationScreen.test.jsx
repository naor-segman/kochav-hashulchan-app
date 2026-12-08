// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../test/dom.js";

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const { default: SampleInvitationScreen } = await import("./SampleInvitationScreen.jsx");

/* 146 (owner, 8.12, in the walkthrough): he built the page and still did not
 * see that the phone is live — "לחצו על הסמארטפון 👆" says so; and the button
 * that promised an invitation but opened the whole event now says what it does. */
describe("the sample invitation page (146)", () => {
  it("says the phone can be pressed", () => {
    render(<MemoryRouter><SampleInvitationScreen /></MemoryRouter>);
    expect(screen.getByRole("note").textContent).toContain("לחצו על הסמארטפון");
  });

  it("invites a try of the system, not an invitation it does not open", () => {
    render(<MemoryRouter><SampleInvitationScreen /></MemoryRouter>);
    const cta = screen.getByRole("link", { name: /מוזמנים להתנסות בעצמכם/ });
    expect(cta.getAttribute("href")).toBe("/app");
    expect(document.body.textContent).not.toContain("צרו הזמנה לאירוע שלכם");
  });
});
