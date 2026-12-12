// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test/dom.js";

/* 192 ACC-04 — which account is this? The header showed the part before the
 * @ (dana@gmail.com and dana@walla.co.il looked the same), and on a phone an
 * icon whose email lived only in a `title`, which touch screens never show. */
let auth = { user: { id: "u1", email: "dana@walla.co.il" }, loading: false, sessionLost: false, dismissSessionLost: vi.fn() };
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => auth, AuthProvider: ({ children }) => children }));
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("./Shell.jsx")).default;
const show = (scr = "dashboard") => render(<MemoryRouter><Shell screen={scr} activeEvent={null} go={vi.fn()}><p>תוכן</p></Shell></MemoryRouter>);

describe("the header says which account (192 ACC-04)", () => {
  it("the domain is on screen, not only the name before the @", () => {
    show();
    const link = screen.getByRole("link", { name: /החשבון שלי/ });
    expect(link.textContent).toContain("dana@walla.co.il");
    expect(link.getAttribute("aria-label")).toBe("החשבון שלי — dana@walla.co.il");
  });

  it("a long address keeps its domain whole", () => {
    auth = { ...auth, user: { id: "u2", email: "dana.cohen.levi.family@walla.co.il" } };
    show();
    const label = screen.getByRole("link", { name: /החשבון שלי/ }).textContent;
    expect(label).toMatch(/…@walla\.co\.il$/);
  });

  it("the event list carries a line a phone shows: מחוברים כ־<address>", () => {
    auth = { ...auth, user: { id: "u1", email: "dana@walla.co.il" } };
    show("dashboard");
    expect(document.body.textContent).toMatch(/מחוברים כ־dana@walla\.co\.il/);
  });
});
