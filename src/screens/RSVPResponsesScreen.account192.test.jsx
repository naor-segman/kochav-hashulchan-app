// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";

/* 192 DP-08: signed out, the screen was a warning about a "cloud sync" with
 * nothing to press. DP-21: the no-show % field snapped to 0 when cleared and
 * then read "025". */
const auth = { user: null };
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: auth.user, loading: false }), AuthProvider: ({ children }) => children }));
vi.mock("../lib/supabase.js", async (orig) => ({ ...(await orig()), isSupabaseConfigured: true }));
vi.mock("../utils/publicTokens.js", async (orig) => ({ ...(await orig()), fetchRSVPResponses: async () => [] }));
const { TOURS } = await import("../data/tours.js");
const { default: RSVPResponsesScreen } = await import("./RSVPResponsesScreen.jsx");

const EV = { id: "e1", cloudId: null, name: "x", type: "חתונה", tables: [], seating: {}, eventSite: {},
             tokens: { rsvp: "r1" }, guests: [{ id: "g1", name: "דנה", count: 4, rsvp: "confirmed" }] };

function Harness({ ev0 }) {
  const [ev, setEv] = useState(ev0);
  return <RSVPResponsesScreen activeEvent={ev} patchEvent={p => setEv(e => ({ ...e, ...p }))} go={vi.fn()} showToast={vi.fn()} />;
}
const mount = (ev = EV) => render(<MemoryRouter><Harness ev0={ev} /></MemoryRouter>);

describe("192 DP-08 — guest mode: the RSVP screen offers an account", () => {
  it("says an account is needed and links to sign-up, no 'סונכרן לענן'", () => {
    auth.user = null;
    mount();
    expect(screen.getByText("כדי לקבל אישורי הגעה צריך חשבון")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /פתחו חשבון חינם/ })).toHaveAttribute("href", "/signup");
    expect(screen.queryByText(/סונכרן לענן/)).toBeNull();
  });

  // 192 r3: below the help line and the meal-forecast button, the card's own
  // sign-up sat under the fold of an iPhone 13 (bottom 670 of 664).
  it("the account card comes first under the title, before the help line and the forecast", () => {
    auth.user = null;
    mount();
    const card = document.querySelector('[data-tour="rsvps.offline"]');
    const help = screen.getByText("איך תשובה נכנסת לרשימת האורחים?").closest("details");
    const forecast = screen.getByRole("button", { name: /הציגו תחזית מנות/ });
    const h1 = screen.getByRole("heading", { level: 1 });
    const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(h1, card)).toBe(true);
    expect(follows(card, help)).toBe(true);
    expect(follows(card, forecast)).toBe(true);
  });

  it("signed in, not saved to the account yet: a plain note, no sign-up", () => {
    auth.user = { id: "u1" };
    mount();
    expect(screen.getByText(/עוד לא נשמר בחשבון שלכם/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /פתחו חשבון חינם/ })).toBeNull();
  });
});

describe("192 DP-21 — the no-show % field", () => {
  it("can be cleared and retyped, and its label names it", () => {
    auth.user = { id: "u1" };
    mount();
    fireEvent.click(screen.getByRole("button", { name: /הציגו תחזית מנות/ }));
    const field = screen.getByLabelText("מקדם אי-הגעה");
    expect(field).toHaveValue(10);
    fireEvent.change(field, { target: { value: "" } });
    expect(field).toHaveDisplayValue("");
    fireEvent.change(field, { target: { value: "25" } });
    expect(field).toHaveDisplayValue("25");
    expect(screen.getByText("3")).toBeInTheDocument();          // round(4 × 0.75)
    fireEvent.change(field, { target: { value: "60" } });
    fireEvent.blur(field);
    expect(field).toHaveDisplayValue("40");                     // clamped when leaving the field
  });
});

/* The verifier, 192: the tour's step on the "not saved yet" note still said
 * "קודם חשבון … פותחים חשבון מכאן" to a host who is signed in. The tour shows
 * the steps whose part is on the page — measured the same way here. */
const liveSteps = () => TOURS.rsvps.filter(s => !s.target || document.querySelector(`[data-tour="${s.target}"]`));
describe("192 — the tour says what is true in each state", () => {
  it("signed out: the step offers an account", async () => {
    auth.user = null;
    mount();
    await screen.findAllByText(/פתחו חשבון חינם/);
    expect(liveSteps().some(s => /פותחים חשבון/.test(s.text))).toBe(true);
  });
  it("signed in, not saved yet: no step tells them to open an account", async () => {
    auth.user = { id: "u1" };
    mount();
    await screen.findAllByText(/עוד לא נשמר בחשבון שלכם/);
    const live = liveSteps();
    expect(live.some(s => /עוד לא נשמר בחשבון/.test(s.title))).toBe(true);
    expect(live.filter(s => /חשבון/.test(s.title + s.text)).every(s => !/פותחים חשבון|קודם חשבון/.test(s.title + s.text))).toBe(true);
  });
});
