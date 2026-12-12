// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, act } from "../test/dom.js";

/* 192 SEAT-18: the venue-staff sheet printed "שולחן 4 11/10" with no mark,
 * while the full print framed it red and warned. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const ev = {
  id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
  guests: [{ id: "a", name: "משפחה א", count: 8, rsvp: "confirmed", side: "bride" },
           { id: "b", name: "משפחה ב", count: 3, rsvp: "confirmed", side: "bride" },
           { id: "c", name: "משפחה ג", count: 2, rsvp: "confirmed", side: "groom" }],
  tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }, { id: "t2", name: "שולחן 2", capacity: 10 }],
  seating: { a: "t1", b: "t1", c: "t2" }, constraints: [], lockedGuests: [], lockedTables: [],
};

describe("staff print marks an over-full table (SEAT-18)", () => {
  it("in words and with the alert shape, only on that table", () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const { container } = render(<MemoryRouter><SeatingScreen activeEvent={ev} patchEvent={() => {}} go={() => {}} showToast={() => {}} /></MemoryRouter>);
    const btn = [...container.querySelectorAll("button")].find(b => /לצוות האולם/.test(b.textContent));
    act(() => { btn.click(); });
    const compact = document.querySelector('[class*="pvCompactOnly"]');
    const tables = [...compact.querySelectorAll('[class*="pvCompactTable"]')];
    const t1 = tables.find(t => /שולחן 1/.test(t.textContent));
    const t2 = tables.find(t => /שולחן 2/.test(t.textContent));
    expect(t1.className).toMatch(/pvCompactOver/);
    expect(t1.querySelector('[class*="pvCompactCount"]').textContent).toMatch(/11\/10.*חריגה/);
    expect(t1.querySelector('[class*="pvCompactCount"] svg')).not.toBeNull();
    expect(t2.className).not.toMatch(/pvCompactOver/);
    expect(t2.textContent).not.toMatch(/חריגה/);
    print.mockRestore();
  });
});
