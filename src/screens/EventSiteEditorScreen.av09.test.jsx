// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";
import { SITE_THEME_LIST } from "../data/eventSiteTemplates.js";

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const EventSiteEditorScreen = (await import("./EventSiteEditorScreen.jsx")).default;

/* 192 AV-09: the chosen colour scheme was drawn only (a class), so a screen
 * reader could not tell which one is on. The font buttons beside it already
 * said so with aria-pressed. */
describe("site editor — the chosen theme is said, not only drawn", () => {
  it("exactly the chosen swatch is pressed, and a click moves it", () => {
    const [a, b] = SITE_THEME_LIST;
    const ev = normalizeEvent({ id: "e1", name: "x", type: "חתונה", date: "2026-12-01",
      tokens: { invite: "i" }, eventSite: { enabled: false, themeKey: a.key } });
    const patchEvent = vi.fn();
    render(<MemoryRouter><EventSiteEditorScreen activeEvent={ev} patchEvent={patchEvent} showToast={() => {}} /></MemoryRouter>);
    const swatch = (t) => screen.getByRole("button", { name: new RegExp(t.label) });
    expect(swatch(a)).toHaveAttribute("aria-pressed", "true");
    expect(swatch(b)).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(swatch(b));
    expect(patchEvent).toHaveBeenCalled();
  });
});
