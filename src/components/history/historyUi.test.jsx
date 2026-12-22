// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor, act } from "../../test/dom.js";

/* 195.7a — the host's side: "גרסאות קודמות" and "אירועים שנמחקו", against a
 * mocked server. The restore itself is the server's (qa/eventHistorySql.mjs);
 * what is pinned here is what the host sees and what is sent. */
const calls = [];
let versions = [];
let bin = [];
vi.mock("../../lib/supabase.js", () => {
  const from = (table) => {
    const q = { select: () => q, eq: (k, v) => { calls.push(["eq", table, k, v]); return q; }, order: () => q,
      limit: async () => ({ data: table === "event_versions" ? versions : [], error: null }) };
    return q;
  };
  return { isSupabaseConfigured: true, supabase: {
    from,
    rpc: async (name, args) => {
      calls.push(["rpc", name, args]);
      if (name === "my_deleted_events") return { data: bin, error: null };
      if (name === "restore_deleted_event") { bin = bin.filter(e => e.id !== args.p_event); return { data: { event_id: args.p_event }, error: null }; }
      if (name === "restore_event_version") return { data: { event_id: "c-1", version: 9 }, error: null };
      return { data: null, error: { code: "PGRST202", message: "x" } };
    },
  } };
});
let user = { id: "u1" };
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => ({ user }) }));
const { default: EventHistoryScreen } = await import("../../screens/EventHistoryScreen.jsx");
const { default: DeletedEventsPanel } = await import("./DeletedEventsPanel.jsx");

const ev = { id: "e1", cloudId: "c-1", name: "החתונה", guests: [{ id: "g1" }, { id: "g2" }], tables: [{ id: "t1" }] };
beforeEach(() => {
  calls.length = 0; user = { id: "u1" };
  versions = [
    { id: 12, created_at: "2026-12-22T10:05:00Z", reason: "deletion", actor: "system", guest_rows: 5, table_count: 1 },
    { id: 11, created_at: "2026-12-21T08:00:00Z", reason: "before_restore", actor: "admin", guest_rows: 4, table_count: 2 },
  ];
  bin = [{ id: "c-9", name: "החינה", guest_count: 40, table_count: 1, deleted_at: "2026-12-20T10:00:00Z", purge_at: new Date(Date.now() + 5.5 * 864e5).toISOString() }];
});

describe("גרסאות קודמות", () => {
  it("lists this event's versions in words and restores one after the confirm", async () => {
    const onRestored = vi.fn(async () => true);
    const showToast = vi.fn();
    render(<MemoryRouter><EventHistoryScreen activeEvent={ev} onRestored={onRestored} showToast={showToast} /></MemoryRouter>);
    const list = await screen.findByTestId("version-list");
    const rows = within(list).getAllByRole("listitem").map(li => li.textContent);
    expect(rows[0]).toMatch(/לפני מחיקה · 5 רשומות · שולחן אחד/);
    expect(rows[1]).toMatch(/לפני שחזור של צוות התמיכה · 4 רשומות · 2 שולחנות/);
    expect(calls).toContainEqual(["eq", "event_versions", "event_id", "c-1"]);
    expect(screen.getByText(/עכשיו באירוע: 2 רשומות · שולחן אחד/)).toBeTruthy();
    fireEvent.click(within(list).getAllByRole("button", { name: "שחזור לגרסה הזו" })[0]);
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toMatch(/5 רשומות · שולחן אחד/);
    expect(dlg.textContent).toMatch(/הקישורים שנשלחו לאורחים לא משתנים/);
    await act(async () => { fireEvent.click(within(dlg).getByRole("button", { name: "שחזור לגרסה הזו" })); });
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("c-1"));
    expect(calls).toContainEqual(["rpc", "restore_event_version", { p_version: 12 }]);
    expect(showToast.mock.calls[0][0]).toMatch(/^האירוע שוחזר לגרסה מ-\d{2}\.\d{2}\.2026 · \d{2}:\d{2}$/);
  });

  it("cancelling the confirm sends nothing", async () => {
    render(<MemoryRouter><EventHistoryScreen activeEvent={ev} onRestored={vi.fn()} showToast={vi.fn()} /></MemoryRouter>);
    const list = await screen.findByTestId("version-list");
    fireEvent.click(within(list).getAllByRole("button", { name: "שחזור לגרסה הזו" })[0]);
    const dlg = await screen.findByRole("alertdialog");
    fireEvent.click(within(dlg).getByRole("button", { name: "ביטול" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(calls.some(c => c[1] === "restore_event_version")).toBe(false);
  });

  it("an event not in the cloud, or signed out: says why there is no history, asks the server nothing", async () => {
    render(<MemoryRouter><EventHistoryScreen activeEvent={{ ...ev, cloudId: null }} /></MemoryRouter>);
    expect(await screen.findByText(/האירוע הזה עוד לא נשמר בענן/)).toBeTruthy();
    user = null;
    render(<MemoryRouter><EventHistoryScreen activeEvent={ev} /></MemoryRouter>);
    expect(await screen.findByText(/רק לאירוע שבחשבון/)).toBeTruthy();
    expect(calls).toEqual([]);
  });
});

describe("אירועים שנמחקו", () => {
  it("is not there while the bin is empty, or signed out", async () => {
    bin = [];
    const { container } = render(<DeletedEventsPanel signedIn />);
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toBe("");
    const r2 = render(<DeletedEventsPanel signedIn={false} />);
    await act(async () => { await Promise.resolve(); });
    expect(r2.container.textContent).toBe("");
  });

  it("lists the bin, with the days left, and brings an event back", async () => {
    const onRestored = vi.fn(async () => true);
    const showToast = vi.fn();
    render(<DeletedEventsPanel signedIn onRestored={onRestored} showToast={showToast} />);
    const toggle = await screen.findByRole("button", { name: /אירועים שנמחקו \(1\)/ });
    fireEvent.click(toggle);
    const panel = screen.getByTestId("deleted-events");
    expect(panel.textContent).toMatch(/40 אורחים · שולחן אחד/);
    expect(panel.textContent).toMatch(/יימחק לצמיתות בעוד 5 ימים/);
    await act(async () => { fireEvent.click(within(panel).getByRole("button", { name: "החזירו את האירוע: החינה" })); });
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("c-9"));
    expect(calls).toContainEqual(["rpc", "restore_deleted_event", { p_event: "c-9" }]);
    expect(showToast).toHaveBeenCalledWith('"החינה" חזר לרשימת האירועים');
  });
});
