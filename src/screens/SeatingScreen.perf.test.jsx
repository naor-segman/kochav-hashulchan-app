// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, act, fireEvent } from "../test/dom.js";

/* 192 P-01 / P-04 — what the 1,000-row phone measurements came down to, in
 * terms a test can hold: the page does not build an <option> per table per
 * guest, and the run button says it is working before the work. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const N_TABLES = 60;
const ev = () => ({
  id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
  guests: Array.from({ length: 300 }, (_, i) => ({ id: "g" + i, name: "אורח " + i, side: i % 2 ? "bride" : "groom", group: "משפחה", count: 1, rsvp: "confirmed" })),
  tables: Array.from({ length: N_TABLES }, (_, i) => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 4 })),
  // 200 seated (50 full tables), 100 waiting.
  seating: Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["g" + i, "t" + Math.floor(i / 4)])),
  constraints: [], lockedGuests: [], lockedTables: [],
});
const mount = (e = ev()) => render(<MemoryRouter><SeatingScreen activeEvent={e} patchEvent={() => {}} go={() => {}} showToast={() => {}} /></MemoryRouter>);

describe("no option per table per guest (P-01)", () => {
  it("100 waiting, 60 tables: a page of rows, one option each until touched", () => {
    const { container } = mount();
    // Old screen: 100 selects × 61 options = 6,100.
    expect(container.querySelectorAll("option").length).toBeLessThan(40);
  });

  it("opening every card does not build a picker list per seated guest", () => {
    const { container } = mount();
    act(() => { [...container.querySelectorAll("button")].find(b => /פתחו הכל/.test(b.textContent)).click(); });
    const moves = container.querySelectorAll('select[aria-label^="השולחן של"]');
    expect(moves.length).toBeGreaterThan(100);
    // Two options per seated guest (here / remove), not 61.
    expect(container.querySelectorAll('select[aria-label^="השולחן של"] option').length).toBe(moves.length * 2);
    fireEvent.focus(moves[0]);
    expect(moves[0].querySelectorAll("option").length).toBe(N_TABLES + 1);
  });
});

describe("the run says it is working first (P-04)", () => {
  it("busy and disabled before the work; back when done", async () => {
    const { container } = mount({ ...ev(), seating: {} });
    const run = () => [...container.querySelectorAll("button")].find(b => /הושבה אוטומטית|מחשב הושבה|חשבו מחדש/.test(b.textContent));
    await act(async () => { run().click(); });
    expect(run().textContent).toBe("מחשב הושבה…");
    expect(run().disabled).toBe(true);
    expect(run().getAttribute("aria-busy")).toBe("true");
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
    expect(run().textContent).not.toBe("מחשב הושבה…");
    expect(run().disabled).toBe(false);
  });
});
