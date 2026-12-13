// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, act, fireEvent } from "../test/dom.js";

/* 192 SEAT-08 (owner 11.12: "למה הם לא מסודרים לפי מספרים ברצף?"): tables
 * made out of number order — as a venue map makes them — are shown by number
 * on the screen, and must be by number everywhere else too: the move-to-table
 * picker inside a card and the printed table cards. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

// Made 5, 4, 3, 2, 1 — reversed, as read off a hall map.
const tables = [5, 4, 3, 2, 1].map(n => ({ id: "t" + n, name: "שולחן " + n, capacity: 10 }));
const ev = {
  id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
  guests: [1, 2, 3, 4, 5].map(n => ({ id: "g" + n, name: "אורח " + n, side: "bride", rsvp: "confirmed" })),
  tables, seating: { g1: "t1", g2: "t2", g3: "t3", g4: "t4", g5: "t5" },
  constraints: [], lockedGuests: [], lockedTables: [],
};
const mount = () => render(<MemoryRouter><SeatingScreen activeEvent={ev} patchEvent={() => {}} go={() => {}} showToast={() => {}} /></MemoryRouter>);
const nums = (arr) => arr.map(s => Number((s.match(/שולחן (\d)/) || [])[1])).filter(Boolean);

describe("tables in number order everywhere (SEAT-08)", () => {
  it("the move picker inside an open card", () => {
    const { container } = mount();
    const toggle = container.querySelector('button[aria-label="פתחו את שולחן 3"]');
    act(() => { toggle.click(); });
    const sel = container.querySelector('select[aria-label="השולחן של אורח 3"]');
    // Options are built when the picker is touched (192 P-01).
    fireEvent.focus(sel);
    const others = [...sel.querySelectorAll("optgroup option")].map(o => o.textContent);
    expect(nums(others)).toEqual([1, 2, 4, 5]);
  });

  it("the printed table cards", () => {
    const { container } = mount();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const btn = [...container.querySelectorAll("button")].find(b => /כרטיסי שולחן/.test(b.textContent));
    act(() => { btn.click(); });
    const names = [...document.querySelectorAll('[class*="pvCardTableName"]')].map(e => e.textContent);
    expect(nums(names)).toEqual([1, 2, 3, 4, 5]);
    print.mockRestore();
  });
});

describe("a table card names the sides in words (192 AV-11)", () => {
  it("chips say 'דנה 1', not a dot and a number", () => {
    const { container } = mount();
    const chips = [...container.querySelectorAll('[class*="tChip"]:not([class*="tChipRow"])')].map(c => c.textContent.trim());
    expect(chips.length).toBeGreaterThan(0);
    for (const c of chips) expect(c).toMatch(/[א-ת]+ \d/);
  });
});

/* The print button opens the dialog 200 ms later, so the chosen layout has
 * rendered. Leaving the screen inside those 200 ms printed the NEXT screen —
 * and in the full test run that late window.print() fired after this file's
 * environment was torn down ("window is not defined"), turning the whole run
 * red at random (independent review, 13.12). */
describe("print after leaving the screen", () => {
  it("leaving within the 200 ms cancels the print", () => {
    vi.useFakeTimers();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const { container, unmount } = mount();
    const btn = [...container.querySelectorAll("button")].find(b => /כרטיסי שולחן/.test(b.textContent));
    act(() => { btn.click(); });
    unmount();
    vi.advanceTimersByTime(500);
    expect(print, "printed a screen the host had already left").not.toHaveBeenCalled();
    print.mockRestore();
    vi.useRealTimers();
  });
});
