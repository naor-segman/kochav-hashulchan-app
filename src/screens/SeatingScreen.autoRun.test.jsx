// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, act } from "../test/dom.js";

// 136 stage D (review 5.10). After an automatic run that left families
// standing, the toast said "הוסיפו מקומות נוספים" even with 70 seats free —
// the seats were scattered and a family does not split. It now says which of
// the two it is: scattered free seats, or a real shortage of N.

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));

const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const event = (tables, cap, families, size) => ({
  id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
  guests: Array.from({ length: families }, (_, i) => ({ id: "g" + i, name: "משפחה " + i, rsvp: "confirmed", count: size })),
  tables: Array.from({ length: tables }, (_, i) => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: cap })),
  seating: {}, constraints: [], lockedGuests: [], lockedTables: [],
});

// The run paints a busy button first and computes after it (192 P-04), so
// the message arrives a tick later.
async function run(ev) {
  const showToast = vi.fn();
  const { container } = render(
    <MemoryRouter><SeatingScreen activeEvent={ev} patchEvent={() => {}} go={() => {}} showToast={showToast} /></MemoryRouter>,
  );
  const btn = [...container.querySelectorAll("button")].find(b => /הושבה אוטומטית/.test(b.textContent));
  expect(btn).toBeTruthy();
  await act(async () => { btn.click(); });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  return showToast.mock.calls.map(c => c[0]).join(" | ");
}

describe("SeatingScreen — what the automatic run says when families are left", () => {
  it("free seats that would hold them, scattered: says so, not 'add seats'", async () => {
    // 35 tables of 10, 82 families of 4: two per table = 70 placed, 70 seats
    // free in twos, 12 families (48 people) waiting.
    const msg = await run(event(35, 10, 82, 4));
    expect(msg).toMatch(/12 לא נכנסו/);
    expect(msg).toMatch(/יש 70 מקומות פנויים, אבל מפוזרים/);
    expect(msg).not.toMatch(/חסרים/);
  });

  it("a real shortage: says how many seats are missing", async () => {
    // 5 × 10 for 20 families of 4: 10 placed (40), 10 seats free, 40 waiting.
    const msg = await run(event(5, 10, 20, 4));
    expect(msg).toMatch(/חסרים עוד 30 מקומות/);
    expect(msg).not.toMatch(/מפוזרים/);
  });
});

// 188 (owner 11.12): "היא לעולם לא ממלאת רזרבה בלי אישור מפורש מהלקוח! היא
// חייב ללחוץ על כפתור אישור להושיב אנשים ברזרבה או לחילופין שתהיה לו אופציה
// 'לחכות עם ההושבה'". The run closes reserve tables; if someone is left
// standing and the reserve has room, the host is asked — and only a click on
// the explicit button seats anyone there.
describe("SeatingScreen — reserve tables (188)", () => {
  const withReserve = (families, size) => {
    const ev = event(2, 10, families, size);
    ev.tables.push({ id: "r1", name: "רזרבה 1", capacity: 10, reserve: true });
    return ev;
  };
  const tick = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });

  async function start(ev) {
    let state = ev;
    const patches = [];
    const showToast = vi.fn();
    const patchEvent = (fn) => { state = fn(state); patches.push(state.seating); };
    const utils = render(
      <MemoryRouter><SeatingScreen activeEvent={ev} patchEvent={patchEvent} go={() => {}} showToast={showToast} /></MemoryRouter>,
    );
    const btn = [...utils.container.querySelectorAll("button")].find(b => /הושבה אוטומטית/.test(b.textContent));
    await act(async () => { btn.click(); });
    await tick();
    const button = (re) => [...document.body.querySelectorAll("button")].find(b => re.test(b.textContent));
    return { patches, showToast, button };
  }
  const atReserve = (seating) => Object.values(seating).filter(t => t === "r1").length;

  it("the run never seats anyone at a reserve table on its own", async () => {
    const { patches, button } = await start(withReserve(3, 10));
    expect(patches).toHaveLength(1);
    expect(atReserve(patches[0])).toBe(0);
    expect(Object.keys(patches[0])).toHaveLength(2);
    expect(button(/^להושיב בשולחנות הרזרבה$/)).toBeTruthy();
    expect(button(/^לחכות — אדבר עם האולם$/)).toBeTruthy();
  });

  it("'wait' leaves the reserve empty and says the seating waits", async () => {
    const { patches, showToast, button } = await start(withReserve(3, 10));
    await act(async () => { button(/^לחכות — אדבר עם האולם$/).click(); });
    await tick();
    expect(patches).toHaveLength(1);
    expect(atReserve(patches[0])).toBe(0);
    expect(showToast.mock.calls.map(c => c[0]).join(" | ")).toMatch(/ההושבה ממתינה/);
  });

  it("the explicit yes seats the rest at the reserve, keeping everyone else", async () => {
    const { patches, button } = await start(withReserve(3, 10));
    await act(async () => { button(/^להושיב בשולחנות הרזרבה$/).click(); });
    await tick();
    expect(patches).toHaveLength(2);
    expect(atReserve(patches[1])).toBe(1);
    for (const [g, t] of Object.entries(patches[0])) expect(patches[1][g]).toBe(t);
  });

  it("no question when everyone fits without the reserve", async () => {
    const { patches, button } = await start(withReserve(2, 10));
    expect(atReserve(patches[0])).toBe(0);
    expect(Object.keys(patches[0])).toHaveLength(2);
    expect(button(/להושיב בשולחנות הרזרבה/)).toBeFalsy();
  });

  it("the message does not count reserve seats as free", async () => {
    const { showToast } = await start(withReserve(3, 10));
    const said = showToast.mock.calls.map(c => c[0]).join(" | ");
    expect(said).toMatch(/חסרים עוד 10 מקומות/);
  });
});
