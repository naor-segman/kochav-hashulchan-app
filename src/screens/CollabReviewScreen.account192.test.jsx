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
    expect(screen.queryByText("הקישור פעיל")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByDisplayValue(/collab12345/)).toBeNull();
  });

  it("signed in but not in the cloud yet: the link is not called live", () => {
    auth.user = { id: "u1" };
    mount();
    expect(screen.queryByText("הקישור פעיל")).toBeNull();
    expect(screen.getByText("הקישור יעבוד אחרי השמירה בחשבון")).toBeInTheDocument();
    expect(screen.getByText(/עוד לא נשמר בחשבון שלכם/)).toBeInTheDocument();
  });

  it("signed in and in the cloud: live, as before", async () => {
    auth.user = { id: "u1" };
    mount({ ...EV, cloudId: "c1" });
    expect(screen.getByText("הקישור פעיל")).toBeInTheDocument();
    expect(screen.queryByText(/פתחו חשבון חינם/)).toBeNull();
  });
});
