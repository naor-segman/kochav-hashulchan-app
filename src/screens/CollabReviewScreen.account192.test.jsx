// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../test/dom.js";

/* 192 DP-07: signed out, the shared-table screen said "הקישור פעיל" with a
 * green switch for a link that opens nothing; the "not synced" note was at
 * the very bottom. */
const auth = { user: null };
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: auth.user, loading: false }), AuthProvider: ({ children }) => children }));
vi.mock("../lib/supabase.js", async (orig) => ({ ...(await orig()), isSupabaseConfigured: true }));
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchCollabGuestsOwner: async () => [],
  subscribeCollabGuests: () => () => {},
}));
const { TOURS } = await import("../data/tours.js");
const { default: CollabReviewScreen } = await import("./CollabReviewScreen.jsx");

const EV = { id: "e1", cloudId: null, name: "החתונה", type: "חתונה", guests: [], tables: [], seating: {}, constraints: [],
             tokens: { collab: "collab12345" }, collabActive: true };
const mount = (ev = EV) => render(<MemoryRouter><CollabReviewScreen showToast={() => {}} go={() => {}} patchEvent={() => {}} activeEvent={ev} /></MemoryRouter>);

describe("192 DP-07 — the shared table in guest mode", () => {
  it("says first that it needs an account, offers it, and shows no live link", () => {
    auth.user = null;
    mount();
    expect(screen.getByText("הטבלה השיתופית עובדת עם חשבון")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /פתחו חשבון חינם/ })).toBeInTheDocument();
    expect(screen.getByText("כל מה שבניתם עד עכשיו עובר איתכם לחשבון.")).toBeInTheDocument();
    expect(screen.queryByText("הקישור פעיל")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByDisplayValue(/collab12345/)).toBeNull();
  });

  it("signed in but not in the cloud yet: the link is not called live", () => {
    auth.user = { id: "u1" };
    mount();
    expect(screen.queryByText("הקישור פעיל")).toBeNull();
    expect(screen.getByText("הקישור יעבוד אחרי השמירה בחשבון")).toBeInTheDocument();
    // …and the line under it does not say it works now (192, verifier).
    expect(screen.queryByText("כל מי שיש לו את הקישור יכול למלא ולערוך את הטבלה")).toBeNull();
    expect(screen.getByText(/אחרי השמירה, כל מי שיש לו את הקישור יוכל/)).toBeInTheDocument();
    expect(screen.getByText(/עוד לא נשמר בחשבון שלכם/)).toBeInTheDocument();
  });

  it("signed in and in the cloud: live, as before", async () => {
    auth.user = { id: "u1" };
    mount({ ...EV, cloudId: "c1" });
    expect(screen.getByText("הקישור פעיל")).toBeInTheDocument();
    expect(screen.queryByText(/פתחו חשבון חינם/)).toBeNull();
    expect(screen.getByText("כל מי שיש לו את הקישור יכול למלא ולערוך את הטבלה")).toBeInTheDocument();
  });
});

/* The verifier, 192: the tour's step on the "not saved yet" note still said
 * "קודם חשבון … פותחים חשבון מכאן" to a host who is signed in. The tour shows
 * the steps whose part is on the page — measured the same way here. */
const liveSteps = () => TOURS.collab.filter(s => !s.target || document.querySelector(`[data-tour="${s.target}"]`));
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
