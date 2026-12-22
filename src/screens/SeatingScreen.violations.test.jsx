// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { render, act } from "../test/dom.js";

/* 192 M-04 / SEAT-07: one list of problems, each with its fix where there is
 * one, and no "חשבו מחדש" for a pair of rules no run can keep. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const G = (id, name, count = 1) => ({ id, name, count, side: "bride", group: "משפחה", rsvp: "confirmed" });
const T = (id, name, capacity = 10) => ({ id, name, capacity });
function mount(initial) {
  const showToast = vi.fn();
  let latest = initial;
  const go = vi.fn();
  function Host() {
    const [ev, setEv] = useState(initial);
    latest = ev;
    return <SeatingScreen activeEvent={ev} patchEvent={fn => setEv(e => fn(e))} go={go} showToast={showToast} />;
  }
  render(<MemoryRouter><Host /></MemoryRouter>);
  return { showToast, go, ev: () => latest };
}
const card = () => document.querySelector('[class*="violCard"]');
const button = (re, root = document.body) => [...root.querySelectorAll("button")].find(b => re.test(b.textContent));

describe("violations card carries the fix (M-04)", () => {
  const ev = () => ({
    id: "e1", name: "x", type: "חתונה", guests: [G("a", "משפחת כהן", 9), G("b", "מאיה לוי", 2)],
    tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")], seating: { a: "t1", b: "t1" },
    constraints: [], lockedGuests: [], lockedTables: [],
  });

  it("an over-full table has a 'תקנו' button that does the assistant's fix, said right", async () => {
    const { showToast, ev: now } = mount(ev());
    const fix = button(/^תקנו$/, card());
    expect(fix.getAttribute("aria-label")).toMatch(/^תקנו: החזירו את מאיה לוי לרשימת הממתינים/);
    await act(async () => { fix.click(); });
    await act(async () => { button(/^אישור$/).click(); });
    expect(now().seating.b).toBeUndefined();
    expect(showToast.mock.calls.map(c => c[0])).toContain("מאיה לוי חזר/ה לרשימת הממתינים ✓");
  });

  it("a table no single guest can relieve still says what to do — with no button", () => {
    // 3 over, every row 1 seat: the assistant has no one-tap fix and says
    // "move guests by hand". It left the assistant (mirror) and must not
    // vanish from the card too.
    mount({
      id: "e1", name: "x", type: "חתונה",
      guests: Array.from({ length: 13 }, (_, i) => G("g" + i, "אורח " + i)),
      tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")],
      seating: Object.fromEntries(Array.from({ length: 13 }, (_, i) => ["g" + i, "t1"])),
      constraints: [], lockedGuests: [], lockedTables: [],
    });
    const row = [...card().querySelectorAll('[class*="violRow"]')].find(r => /שולחן 1: 13 מושבים/.test(r.textContent));
    expect(row.textContent).toMatch(/העבירו אורחים ידנית לשולחן עם מקום פנוי/);
    expect(button(/^תקנו$/, row)).toBeUndefined();
  });

  // 195.5 reverses M-04 for the floating assistant only: its button says
  // "בעיה אחת", so its panel must show that problem and its fix — a tap that
  // listed nothing would be a dead end. The card on the page keeps it too.
  it("the floating assistant names the problem it counts, with its one-tap fix", async () => {
    const { ev: now } = mount(ev());
    const fab = document.querySelector('[data-tour="seating.assistant"]');
    expect(fab.textContent).toMatch(/בעיה אחת/);
    await act(async () => { fab.click(); });
    const panel = document.querySelector("dialog");
    expect(panel.textContent).toMatch(/שולחן 1 חורג מהקיבולת/);
    expect(card().textContent).toMatch(/שולחן 1: 11 מושבים על 10 מקומות/);
    const apply = [...panel.querySelectorAll("button")].find(b => /^החילו: החזירו את מאיה לוי/.test(b.getAttribute("aria-label") || ""));
    await act(async () => { apply.click(); });
    expect(document.querySelector("dialog")).toBeNull();   // closed for the confirm
    await act(async () => { button(/^אישור$/).click(); });
    expect(now().seating.b).toBeUndefined();
    // Its own undo step: one "בטלו" puts her back.
    await act(async () => { button(/^\s*בטלו\s*$/).click(); });
    expect(now().seating.b).toBe("t1");
    // And nothing of the old card is left at the bottom of the page.
    expect([...document.querySelectorAll("button[aria-expanded]")].filter(b => /עוזר חכם/.test(b.textContent) && !b.hasAttribute("data-tour"))).toEqual([]);
  });
});

describe("contradicting rules are named, not sent to 'חשבו מחדש' (SEAT-07)", () => {
  it("A–B together, B–C together, A apart from C", () => {
    const { go } = mount({
      id: "e1", name: "x", type: "חתונה",
      guests: [G("a", "עומר שושן"), G("b", "יעל יוסף"), G("c", "מיכל פרץ")],
      tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")], seating: { a: "t1", b: "t1", c: "t2" },
      constraints: [
        { id: "c1", type: "together", guestA: "a", guestB: "b" },
        { id: "c2", type: "together", guestA: "b", guestB: "c" },
        { id: "c3", type: "apart", guestA: "a", guestB: "c" },
      ], lockedGuests: [], lockedTables: [],
    });
    const text = card().textContent;
    expect(text).toMatch(/יעל יוסף ומיכל פרץ צריכים לשבת יחד/);
    expect(text).toMatch(/סותר אילוץ אחר/);
    expect(text).toMatch(/האילוצים סותרים זה את זה/);
    expect(text).not.toMatch(/ניתן לתקן אוטומטית/);
    expect(button(/^חשבו מחדש$/, card())).toBeUndefined();
    act(() => { button(/למסך האילוצים/, card()).click(); });
    expect(go).toHaveBeenCalledWith("constraints");
  });
});
