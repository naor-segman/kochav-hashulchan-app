// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

/* 30.12 — WORKPLAN 195 decision 27: the family table cannot grow the list past
 * the package. A complete row that is not yet a guest is taken in only while
 * there is room; the rest stay IN THE TABLE (never discarded), the host is told
 * once, and rows already on the list are still updated. */

vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
const row = (i) => ({ id: `r${i}`, name: `קרוב ${i}`, phone: `05012345${String(i).padStart(2, "0")}`, side: "bride", guest_group: "משפחה", guests_count: 1, companions: [], notes: "" });
let ROWS = [];
vi.mock("../utils/publicTokens.js", () => ({
  fetchCollabGuestsOwner: vi.fn(async () => ROWS.map(r => ({ ...r }))),
  upsertCollabGuestOwner: vi.fn(async () => {}),
  deleteCollabGuestsOwner: vi.fn(async () => {}),
  subscribeCollabGuests: vi.fn(() => () => {}),
}));
let PKG;
vi.mock("./usePackageRecords.js", () => ({ readCached: vi.fn(async () => PKG) }));

const { useCollabSync, guestFromCollab } = await import("./useCollabSync.js");
const pub = await import("../utils/publicTokens.js");
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

function eventWith(guests) {
  return normalizeEvent({ id: "e1", cloudId: "c1", name: "x", guests,
    tokens: { rsvp: "a", invite: "b", gift: "c", album: "d", hostess: "e", collab: "f" } });
}
const host = (n) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: `אורח ${i}`, side: "bride", group: "חברים", count: 1, rsvp: "pending" }));

// Runs the hook against a live list: each patch is applied to `state`.
// Runs the hook against a live list, as the app does: each patch is applied
// and the hook is rendered again with the new event.
function run(ev) {
  let state = ev;
  const toast = vi.fn();
  let rerender = () => {};
  const patch = vi.fn((fn) => { const next = fn(state); if (next !== state) { state = next; rerender({ e: state }); } });
  ({ rerender } = renderHook(({ e }) => useCollabSync(e, patch, toast), { initialProps: { e: ev } }));
  return { get: () => state, toast };
}

beforeEach(() => {
  localStorage.clear();
  PKG = { ready: true, plan: "free", purchased: null, override: null, paid: null, usedIds: [] };
  pub.fetchCollabGuestsOwner.mockClear();
  pub.deleteCollabGuestsOwner.mockClear();
});

describe("useCollabSync — the family table and the records cap (27)", () => {
  it("97 of 100 and five new rows in the table: three come in, two wait, told once", async () => {
    ROWS = [1, 2, 3, 4, 5].map(row);
    const m = run(eventWith(host(97)));
    await settle();
    await settle();   // the toast is said after the patch, on the next task
    expect(m.get().guests).toHaveLength(100);
    expect(m.get().guests.slice(97).map(g => g.id)).toEqual(["r1", "r2", "r3"]);
    expect(m.toast).toHaveBeenCalledTimes(1);
    expect(m.toast.mock.calls[0][0]).toMatch(/שורות שלא נכנסו לרשימה — הגעתם למספר הרשומות בחבילה/);
    // Not discarded: nothing was deleted from the table.
    expect(pub.deleteCollabGuestsOwner).not.toHaveBeenCalled();
  });

  it("at 100, a table row that IS a guest is still updated", async () => {
    const on = { ...row(1), id: "g5" };
    const ev = eventWith(host(100));
    ROWS = [{ ...on, name: "שם מהטבלה" }];
    const m = run(ev);
    await settle();
    await settle();
    expect(m.get().guests).toHaveLength(100);
    expect(m.get().guests.find(g => g.id === "g5").name).toBe("שם מהטבלה");
    expect(m.toast).not.toHaveBeenCalled();
  });

  it("a row sent a message and since deleted takes its place in the count (27b)", async () => {
    PKG = { ...PKG, usedIds: ["gone1", "gone2"] };
    ROWS = [1, 2, 3].map(row);
    const m = run(eventWith(host(97)));
    await settle();
    expect(m.get().guests).toHaveLength(98);      // 97 + 2 used-and-deleted = 99, room for one
  });

  it("numbers not known (the read failed): nothing is held back here — the server holds the line", async () => {
    PKG = { ready: false };
    ROWS = [1, 2, 3].map(row);
    const m = run(eventWith(host(99)));
    await settle();
    expect(m.get().guests).toHaveLength(102);
  });

  it("a paid package with no number has no cap", async () => {
    PKG = { ready: true, plan: "pro", purchased: null, override: null, usedIds: [] };
    ROWS = [1, 2].map(row);
    const m = run(eventWith(host(100)));
    await settle();
    expect(m.get().guests).toHaveLength(102);
    expect(guestFromCollab(ROWS[0], null).name).toBe("קרוב 1");
  });
});
