// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { render, act } from "../test/dom.js";

/* 192 SEAT-06 / SEAT-13 / SEAT-15 — what the seating screen SAYS after a run,
 * after the reserve question and after "seat the rest", and what one undo
 * takes back. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const tick = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const button = (re) => [...document.body.querySelectorAll("button")].find(b => re.test(b.textContent));

// 2 tables of 10 and a reserve of 10; five families of 10 → 2 seated, 3
// standing, the reserve takes 1.
const base = () => ({
  id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
  guests: Array.from({ length: 5 }, (_, i) => ({ id: "g" + i, name: "משפחה " + i, rsvp: "confirmed", count: 10, side: "bride" })),
  tables: [{ id: "t0", name: "שולחן 1", capacity: 10 }, { id: "t1", name: "שולחן 2", capacity: 10 },
           { id: "r1", name: "רזרבה 1", capacity: 10, reserve: true }],
  seating: {}, constraints: [], lockedGuests: [], lockedTables: [],
});

/** The screen with a real patchEvent loop, the way App drives it. */
function mount(initial) {
  const showToast = vi.fn();
  const states = [];
  function Host() {
    const [ev, setEv] = useState(initial);
    states.push(ev);
    return <SeatingScreen activeEvent={ev} patchEvent={fn => setEv(e => fn(e))} go={() => {}} showToast={showToast} />;
  }
  render(<MemoryRouter><Host /></MemoryRouter>);
  const last = () => states[states.length - 1];
  const said = () => showToast.mock.calls.map(c => c[0] + (c[1] ? ` [${c[1]}]` : "")).join(" | ");
  return { last, said, showToast };
}
const dialogText = () => document.querySelector('[role="alertdialog"]')?.textContent || "";

describe("the reserve question says how many it can take (SEAT-06)", () => {
  it("asks for 1 of 3, says 2 will still wait, and after yes says so — no ✓", async () => {
    const { said } = mount(base());
    await act(async () => { button(/הושבה אוטומטית/).click(); });
    await tick();
    const q = dialogText();
    expect(q).toMatch(/3 רשומות נשארו בלי שולחן \(30 מקומות\)/);
    expect(q).toMatch(/מקום ל-1 מתוך 3 \(10 מקומות\), ועוד 2 רשומות יישארו ממתינות/);
    await act(async () => { button(/^להושיב בשולחנות הרזרבה$/).click(); });
    await tick();
    const all = said();
    expect(all).toMatch(/רשומה אחת הושבה בשולחנות הרזרבה\. 2 עדיין ממתינות — .*חסרים עוד 20 מקומות.* \[warn\]/);
    expect(all).not.toMatch(/הרזרבה ✓/);
  });

  it("no question when the reserve would take nobody", async () => {
    const ev = base();
    ev.tables[2].capacity = 4;   // no family of 10 fits
    mount(ev);
    await act(async () => { button(/הושבה אוטומטית/).click(); });
    await tick();
    expect(dialogText()).toBe("");
  });

  it("the waiting list keeps saying how many seats are missing", async () => {
    const ev = base();
    ev.seating = { g0: "t0", g1: "t1" };
    mount(ev);
    const card = document.querySelector('[data-tour="seating.waiting"]');
    // 30 waiting, the two open tables full: 30 missing where a run seats,
    // and the reserve's 10 named beside it — not "20" (verifier, 192).
    expect(card.textContent).toMatch(/חסרים 30 מקומות בשולחנות הפתוחים; גם 10 המקומות הפנויים ברזרבה לא יספיקו/);
  });

  it("after 'לחכות' the card names the run toast's number, not another one", async () => {
    const { said } = mount(base());
    await act(async () => { button(/הושבה אוטומטית/).click(); });
    await tick();
    await act(async () => { button(/^לחכות/).click(); });
    await tick();
    const toastN = said().match(/חסרים עוד (\d+) מקומות/)[1];
    const cardN = document.querySelector('[data-tour="seating.waiting"]').textContent.match(/חסרים (\d+) מקומות/)[1];
    expect(cardN).toBe(toastN);
  });
});

describe("the assistant's 'seat the rest' reports the remainder (SEAT-06)", () => {
  it("1 of 4, 3 still waiting — warn, not ✓", async () => {
    const ev = base();
    ev.seating = { g0: "t0" };
    const { said } = mount(ev);
    const toggle = button(/עוזר חכם/);
    if (toggle.getAttribute("aria-expanded") !== "true") await act(async () => { toggle.click(); });
    const apply = [...document.querySelectorAll("li")].find(li => /לא קיבלו שולחן/.test(li.textContent)).querySelector("button");
    await act(async () => { apply.click(); });
    await act(async () => { button(/^אישור$|^המשיכו$|^כן/).click(); });
    await tick();
    expect(said()).toMatch(/שובצו 1 מתוך 4 — 3 עדיין ממתינות\..* \[warn\]/);
    expect(said()).not.toMatch(/שובצו אוטומטית ✓/);
  });
});

describe("undo after the reserve (SEAT-13)", () => {
  it("one בטלו takes back the reserve, a second the run", async () => {
    const { last } = mount(base());
    await act(async () => { button(/הושבה אוטומטית/).click(); });
    await tick();
    const afterRun = { ...last().seating };
    await act(async () => { button(/^להושיב בשולחנות הרזרבה$/).click(); });
    await tick();
    expect(Object.values(last().seating)).toContain("r1");
    await act(async () => { button(/^\s*בטלו\s*$/).click(); });
    expect(last().seating).toEqual(afterRun);
    await act(async () => { button(/^\s*בטלו\s*$/).click(); });
    expect(last().seating).toEqual({});
  });
});

describe("words (SEAT-15)", () => {
  it("the undo button's title says what it does", async () => {
    const { last } = mount(base());
    expect(button(/^\s*בטלו\s*$/).title).toBe("אין שינויים לביטול");
    await act(async () => { button(/הושבה אוטומטית/).click(); });
    await tick();
    await act(async () => { button(/^להושיב בשולחנות הרזרבה$/).click(); });
    await tick();
    expect(last()).toBeTruthy();
    expect(button(/^\s*בטלו\s*$/).title).toBe("בטלו את השינוי האחרון (אפשר לבטל עוד 1 אחריו)");
  });

  it("clear-all: המשובצות", async () => {
    const ev = base();
    ev.seating = { g0: "t0" };
    mount(ev);
    await act(async () => { button(/^נקו הכל$/).click(); });
    expect(dialogText()).toMatch(/הרשומות המשובצות יחזרו/);
    expect(dialogText()).not.toMatch(/השובצות/);
  });
});

/* 192 r3: the SEAT-06 question with ONE record in it read "רשומה אחת נשארה
 * בלי שולחן (1 מקומות). בשולחנות הרזרבה יש מקום לה (1 מקומות). … להושיב
 * אותן", and with one left over "ועוד רשומה אחת יישארו ממתינות". */
describe("the reserve question agrees in number and gender with one record (192 r3)", () => {
  const small = (n) => ({
    id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
    guests: Array.from({ length: n }, (_, i) => ({ id: "g" + i, name: "אורח " + i, rsvp: "confirmed", count: 1, side: "bride" })),
    tables: [{ id: "t0", name: "שולחן 1", capacity: 2 }, { id: "r1", name: "רזרבה 1", capacity: 1, reserve: true }],
    seating: {}, constraints: [], lockedGuests: [], lockedTables: [],
  });
  it("one left over, the reserve takes it", async () => {
    mount(small(3));
    await act(async () => { button(/הושבה אוטומטית/).click(); });
    await tick();
    const q = dialogText();
    expect(q).toMatch(/רשומה אחת נשארה בלי שולחן \(מקום אחד\)\. בשולחנות הרזרבה יש לה מקום \(מקום אחד\)\./);
    expect(q).toMatch(/להושיב אותה בשולחנות הרזרבה/);
    expect(q).not.toMatch(/1 מקומות|מקום לה|אותן/);
  });
  it("two left over, the reserve takes one, one still waits", async () => {
    mount(small(4));
    await act(async () => { button(/הושבה אוטומטית/).click(); });
    await tick();
    const q = dialogText();
    expect(q).toMatch(/2 רשומות נשארו בלי שולחן \(2 מקומות\)\. בשולחנות הרזרבה יש מקום ל-1 מתוך 2 \(מקום אחד\), ועוד רשומה אחת תישאר ממתינה גם אז\./);
    expect(q).toMatch(/להושיב אותה בשולחנות הרזרבה/);
    expect(q).not.toMatch(/1 מקומות|יישארו|אותן/);
  });
});
