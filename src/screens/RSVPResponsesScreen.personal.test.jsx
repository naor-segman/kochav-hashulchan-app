// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: { id: "u1" }, loading: false }), AuthProvider: ({ children }) => children }));
import { render, screen, waitFor, within } from "../test/dom.js";

/* 138 — an answer from a guest's personal link carries the guest's id (set by
 * the server from the link's token). It lands on THAT guest, without a phone,
 * and without a duplicate — unless it came back under a different name: the
 * link was forwarded, and the answer waits for the host. The screen also lists
 * who has not answered, with who opened their link. */

let ROWS = [];
let VIEWS = null;
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchRSVPResponses: async () => ROWS,
  fetchGuestLinkViews: async () => VIEWS,
}));
vi.mock("../lib/supabase.js", async (orig) => ({ ...(await orig()), isSupabaseConfigured: true }));
const { default: RSVPResponsesScreen } = await import("./RSVPResponsesScreen.jsx");

const T1 = "pA1b2C3d4E5f6G7h8I9j0K";
const ev = {
  id: "e1", cloudId: "c1", name: "החתונה", tables: [], seating: {}, eventSite: {}, rsvpApplied: [],
  tokens: { rsvp: "RSVPTOKEN", invite: "INVITETOKEN" },
  guests: [
    { id: "g1", name: "דנה כהן", phone: "0501234567", rsvp: "pending", count: 1, linkToken: T1, linkSentAt: 1 },
    { id: "g2", name: "יוסי לוי", phone: "0527654321", rsvp: "pending", count: 1, linkToken: "pB1b2C3d4E5f6G7h8I9j0K" },
    { id: "g3", name: "רותי", phone: "0541112222", rsvp: "pending", count: 1 },
  ],
};
beforeEach(() => { localStorage.clear(); ROWS = []; VIEWS = null; });

const run = async (e = ev) => {
  const patchEvent = vi.fn();
  const { container } = render(<RSVPResponsesScreen activeEvent={e} patchEvent={patchEvent} go={vi.fn()} showToast={vi.fn()} />);
  await screen.findByText("אישרו הגעה");
  await new Promise(r => setTimeout(r, 50));
  return { container, patchEvent, results: () => patchEvent.mock.calls.map(([fn]) => (typeof fn === "function" ? fn(e) : fn)) };
};

describe("an answer from a personal link", () => {
  it("lands on that guest by itself — no phone in the answer, a shortened name", async () => {
    ROWS = [{ id: "r1", guest_id: "g1", guest_name: "דנה", phone: null, status: "yes", guests_count: 3,
              created_at: "2026-09-20T10:00:00Z" }];
    const { results } = await run();
    await waitFor(() => expect(results().length).toBeGreaterThan(0));
    const last = results().at(-1);
    expect(last.guests.find(g => g.id === "g1")).toMatchObject({ rsvp: "confirmed", count: 3 });
    expect(last.guests).toHaveLength(3);                       // no new guest
    expect(screen.queryByText("+ הוסיפו לרשימה")).toBeNull();
  });

  // Review 13.12: the answer came from a row merged away since — its id now
  // lives on in the kept row's formerIds.
  it("an answer carrying the id of a row merged into this one lands on this one", async () => {
    ROWS = [{ id: "r1", guest_id: "gone", guest_name: "דנה", phone: null, status: "yes", guests_count: 2,
              created_at: "2026-09-20T10:00:00Z" }];
    const e = { ...ev, guests: ev.guests.map(g => (g.id === "g1" ? { ...g, formerIds: ["gone"] } : g)) };
    const { results } = await run(e);
    await waitFor(() => expect(results().length).toBeGreaterThan(0));
    const last = results().at(-1);
    expect(last.guests.find(g => g.id === "g1")).toMatchObject({ rsvp: "confirmed", count: 2 });
    expect(last.guests).toHaveLength(3);
  });

  it("a forwarded link (another name) waits for the host, and can be added as someone new", async () => {
    ROWS = [{ id: "r1", guest_id: "g1", guest_name: "משה רוזן", phone: null, status: "yes", guests_count: 2,
              created_at: "2026-09-20T10:00:00Z" }];
    const { results } = await run();
    expect(results().some(r => r.guests?.find(g => g.id === "g1")?.rsvp === "confirmed")).toBe(false);
    expect(screen.getByText(/מהקישור האישי של דנה כהן, בשם אחר/)).toBeTruthy();
    expect(screen.getByText("+ הוסיפו כאורח חדש")).toBeTruthy();
  });

  it("'yes' by phone on the general link, then 'no' from the personal link: one guest, counted once, as no", async () => {
    ROWS = [
      { id: "r2", guest_id: "g1", guest_name: "דנה כהן", phone: null, status: "no", guests_count: 0, created_at: "2026-09-21T10:00:00Z" },
      { id: "r1", guest_name: "דנה כהן", phone: "050-1234567", status: "yes", guests_count: 2, created_at: "2026-09-20T10:00:00Z" },
    ];
    const { container } = await run();
    const tile = (label) => [...container.querySelectorAll('[data-tour="rsvps.stats"] span')]
      .find(el => el.textContent === label).previousElementSibling.textContent;
    expect(tile("תשובות")).toBe("1");
    expect(tile("אישרו הגעה")).toBe("0");
    expect(tile("לא מגיעים")).toBe("1");
  });
});

describe("who has not answered", () => {
  it("opened-and-not-answered first, then not opened, then never sent — each with its chip", async () => {
    VIEWS = new Map([["g2", { firstViewedAt: "2026-09-20T10:00:00Z", lastViewedAt: "2026-09-20T10:00:00Z", views: 1 }]]);
    const { container } = await run();
    const panel = container.querySelector('[data-tour="rsvps.unanswered"]');
    await waitFor(() => expect(within(panel).getByText("צפה בהזמנה")).toBeTruthy());
    const order = [...panel.querySelectorAll("[data-gid]")].map(el => el.dataset.gid);
    expect(order).toEqual(["g2", "g1", "g3"]);
    expect(panel.querySelector('[data-gid="g1"] [data-view]').textContent).toBe("לא פתח");
    expect(panel.querySelector('[data-gid="g3"] [data-view]')).toBeNull();
    expect(panel.textContent).toContain("1 פתחו ולא ענו");
  });

  it("views unknown (no table yet): no 'לא פתח' for anyone", async () => {
    VIEWS = null;
    const { container } = await run();
    const panel = container.querySelector('[data-tour="rsvps.unanswered"]');
    expect(panel.querySelectorAll("[data-view]").length).toBe(0);
  });

  it("copying a never-sent guest's link mints their token and copies the personal address", async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { patchEvent, container } = await run();
    const panel = container.querySelector('[data-tour="rsvps.unanswered"]');
    within(panel).getByRole("button", { name: "העתיקו קישור אישי: רותי" }).click();
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const fn = patchEvent.mock.calls.map(c => c[0]).find(f => typeof f === "function" && f(ev).guests?.find(g => g.id === "g3")?.linkToken);
    const token = fn(ev).guests.find(g => g.id === "g3").linkToken;
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(writeText.mock.calls[0][0]).toBe(`${window.location.origin}/rsvp/RSVPTOKEN?p=${token}`);
  });
});
