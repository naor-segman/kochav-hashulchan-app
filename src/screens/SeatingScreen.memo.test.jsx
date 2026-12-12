// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, act, fireEvent } from "../test/dom.js";
import { useCallback, useState } from "react";

/* 192 P-02: opening a confirm dialog, or a table card, re-rendered every
 * waiting row and every option in it — 1.4 s for a dialog to appear at
 * 1,000 rows on a phone. The waiting list is memoised now; this counts the
 * renders of its rows. */
const renders = new Map();
vi.mock("../components/seating/DraggableGuestRow.jsx", () => ({
  default: ({ guestId, className, children }) => {
    renders.set(guestId, (renders.get(guestId) || 0) + 1);
    return <div className={className}>{children}</div>;
  },
}));
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const ev = {
  id: "e1", name: "אירוע", type: "חתונה",
  guests: Array.from({ length: 40 }, (_, i) => ({ id: "g" + i, name: "אורח " + i, side: "bride", count: 1, rsvp: "confirmed" })),
  tables: Array.from({ length: 5 }, (_, i) => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 4 })),
  seating: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ["g" + i, "t" + Math.floor(i / 4)])),
  constraints: [], lockedGuests: [], lockedTables: [],
};
const waitingIds = Array.from({ length: 20 }, (_, i) => "g" + (20 + i));
const waitingRenders = () => waitingIds.reduce((n, id) => n + (renders.get(id) || 0), 0);
const button = (re) => [...document.body.querySelectorAll("button")].find(b => re.test(b.textContent));

describe("the waiting list does not re-render for things that do not touch it", () => {
  it("a confirm dialog opening, a card opening", async () => {
    render(<MemoryRouter><SeatingScreen activeEvent={ev} patchEvent={() => {}} go={() => {}} showToast={() => {}} /></MemoryRouter>);
    const first = waitingRenders();
    expect(first).toBeGreaterThan(0);
    await act(async () => { button(/^נקו הכל$/).click(); });
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    act(() => { document.querySelector('button[aria-label="פתחו את שולחן 1"]').click(); });
    expect(waitingRenders()).toBe(first);
  });
});

describe("seating one guest re-renders only the table it lands at", () => {
  it("the other cards' rows do not render again (their callbacks are stable)", async () => {
    const noop = () => {};
    // Stable, as App's useCallback'd patchEvent is.
    function Host() {
      const [e, setE] = useState(ev);
      const patchEvent = useCallback(fn => setE(x => fn(x)), []);
      return <SeatingScreen activeEvent={e} patchEvent={patchEvent} go={noop} showToast={noop} />;
    }
    render(<MemoryRouter><Host /></MemoryRouter>);
    act(() => { button(/פתחו הכל/).click(); });
    const t2rows = ["g4", "g5", "g6", "g7"];   // seated at שולחן 2
    const count = () => t2rows.reduce((n, id) => n + (renders.get(id) || 0), 0);
    const before = count();
    expect(before).toBeGreaterThan(0);
    const sel = document.querySelector('select[aria-label="שבצו את אורח 20 לשולחן"]');
    await act(async () => { fireEvent.focus(sel); });
    await act(async () => { fireEvent.change(sel, { target: { value: "t4" } }); });
    expect(document.querySelector('select[aria-label="השולחן של אורח 20"]')).not.toBeNull();
    expect(count()).toBe(before);
  });
});
