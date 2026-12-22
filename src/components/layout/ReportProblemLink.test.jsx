// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";

/* 195.7b — "דווחו על תקלה" on every app screen for a signed-in host; the
 * event travels in router STATE, never in the address. */
let auth = { user: { id: "u1", email: "dana@walla.co.il" }, loading: false, sessionLost: false, dismissSessionLost: vi.fn() };
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => auth, AuthProvider: ({ children }) => children }));
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("./Shell.jsx")).default;

function Landing() {
  const loc = useLocation();
  return <p data-testid="landed">{loc.pathname + loc.search}|{JSON.stringify(loc.state)}</p>;
}
const EVENT = { id: "loc-1", cloudId: "11111111-1111-4111-8111-111111111111", name: "החתונה של דנה", guests: [], tables: [], constraints: [], seating: {} };
const show = () => render(
  <MemoryRouter initialEntries={["/events/loc-1/seating"]}>
    <Routes>
      <Route path="/feedback" element={<Landing />} />
      <Route path="*" element={<Shell screen="seating" activeEvent={EVENT} go={vi.fn()}><p>תוכן</p></Shell>} />
    </Routes>
  </MemoryRouter>);

describe("the report link (195.7b)", () => {
  it("signed in: there, and it carries the event and the screen in state, not in the URL", () => {
    show();
    fireEvent.click(screen.getByRole("link", { name: /דווחו על תקלה/ }));
    const [url, state] = screen.getByTestId("landed").textContent.split("|");
    expect(url).toBe("/feedback?kind=bug");
    expect(JSON.parse(state)).toEqual({ eventId: EVENT.cloudId, eventName: "החתונה של דנה", from: "/events/loc-1/seating" });
  });
  it("signed out: not there", () => {
    auth = { ...auth, user: null };
    show();
    expect(screen.queryByRole("link", { name: /דווחו על תקלה/ })).toBeNull();
  });
});
