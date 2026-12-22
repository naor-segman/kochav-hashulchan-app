// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const ConstraintsScreen = (await import("../../screens/ConstraintsScreen.jsx")).default;
const TableBuilderScreen = (await import("../../screens/TableBuilderScreen.jsx")).default;
const { autoAssign } = await import("../../logic/seating.js");
const { seatingPrefsOf } = await import("../../utils/groupPrefs.js");

/* 160 — the groups: a chip per group; a tap opens it, and the host marks which
   groups may fill its seats and near/far a fixture. 195.4 — on "אילוצים
   והעדפות" now, as its "העדפות" part, with a table for the group too. */

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

const people = (p, n, group, side = "bride") => [...Array(n)].map((_, i) => ({ id: p + i, name: p + i, count: 1, rsvp: "confirmed", side, group }));
const tables = [0, 1, 2].map(i => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 12 }));

function Harness({ ev0, onState }) {
  const [ev, setEv] = useState(normalizeEvent(ev0));
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  const Screen = ev0.screen === "tables" ? TableBuilderScreen : ConstraintsScreen;
  return <Screen activeEvent={ev} patchEvent={patchEvent} go={vi.fn()} showToast={vi.fn()} />;
}
const mount = (ev0) => {
  let last = normalizeEvent(ev0);
  render(<Harness ev0={{ id: "e1", name: "x", type: "חתונה", tables, ...ev0 }} onState={s => { last = s; }} />);
  return () => last;
};
const strip = () => screen.getByRole("region", { name: /^העדפות — איפה כל קבוצה יושבת/ });
const openGroup = (name) => fireEvent.click(within(strip()).getByRole("button", { name: new RegExp("^" + name) }));
const sheet = () => screen.getByRole("dialog");

describe("the groups strip (160)", () => {
  it("lists each group once, both sides together, with its seats", () => {
    mount({ guests: [...people("a", 14, "צבא"), ...people("b", 3, "צבא", "groom"), ...people("s", 10, "לימודים"),
      { id: "x", name: "x", count: 2, rsvp: "declined", side: "bride", group: "שכנים" }] });
    const names = within(within(strip()).getByRole("list")).getAllByRole("button").map(b => b.textContent);
    expect(names).toEqual(["לימודים 10", "צבא 17"]);   // a declined guest's group is not offered
  });

  it("no groups in the list — the part says where groups come from, and offers no chips", () => {
    mount({ guests: people("a", 5, "") });
    const part = screen.getByRole("region", { name: /^העדפות — איפה כל קבוצה יושבת/ });
    expect(part.textContent).toContain("במסך האורחים");
    expect(within(part).queryByRole("list")).toBeNull();
    expect(within(part).getByRole("button", { name: "עברו לאורחים" })).toBeTruthy();
  });

  it("a pair is marked in one tap, shown on both groups, and taken back in one tap", () => {
    const state = mount({ guests: [...people("a", 14, "צבא"), ...people("s", 10, "לימודים"), ...people("w", 10, "עבודה")] });
    openGroup("צבא");
    const studies = within(sheet()).getByRole("button", { name: /לימודים/ });
    expect(studies.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(studies);
    expect(state().groupPrefs.fill).toEqual([["לימודים", "צבא"]]);
    expect(within(sheet()).getByRole("button", { name: /לימודים/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(sheet()).getByRole("button", { name: "סיימתי" }));
    expect(within(strip()).getByRole("button", { name: /^צבא/ }).textContent).toContain("משלימים עם לימודים");
    expect(within(strip()).getByRole("button", { name: /^לימודים/ }).textContent).toContain("משלימים עם צבא");
    openGroup("לימודים");
    fireEvent.click(within(sheet()).getByRole("button", { name: /צבא/ }));
    expect(state().groupPrefs.fill).toEqual([]);
  });

  it("near/far is disabled, with the reason, when the hall does not know where the tables are", () => {
    mount({ guests: people("a", 5, "צבא"), floorPlan: { tablePositions: {}, elements: [{ id: "f", kind: "stage", x: 0.5, y: 0.1 }] } });
    openGroup("צבא");
    const near = within(sheet()).getByRole("button", { name: "קרוב" });
    expect(near.disabled).toBe(true);
    expect(sheet().textContent).toContain("האולם צריך לדעת איפה כל שולחן");
  });

  it("and when the hall has no stage, dance floor or bar", () => {
    mount({ guests: people("a", 5, "צבא"),
      floorPlan: { tablePositions: { t0: { x: 0.1, y: 0.5 }, t1: { x: 0.9, y: 0.5 } }, elements: [] } });
    openGroup("צבא");
    expect(within(sheet()).getByRole("button", { name: "רחוק" }).disabled).toBe(true);
    expect(sheet().textContent).toContain("באולם עוד אין במה, רחבה או בר");
  });

  it("with a map: one chip per fixture and direction; a tap sets it, 'לא משנה' clears it", () => {
    const state = mount({ guests: people("a", 5, "משפחה"),
      floorPlan: { aspect: 1.5, tablePositions: { t0: { x: 0.1, y: 0.5 }, t1: { x: 0.5, y: 0.5 }, t2: { x: 0.9, y: 0.5 } },
        elements: [{ id: "f", kind: "dancefloor", x: 0.9, y: 0.1 }, { id: "g", kind: "stage", x: 0.1, y: 0.1 }] } });
    openGroup("משפחה");
    const chips = within(within(sheet()).getByRole("group", { name: "איפה באולם?" })).getAllByRole("button").map(b => b.textContent);
    expect(chips).toEqual(["לא משנה", "קרוב לבמה", "רחוק מהבמה", "קרוב לרחבת הריקודים", "רחוק מרחבת הריקודים"]);
    fireEvent.click(within(sheet()).getByRole("button", { name: "קרוב לרחבת הריקודים" }));
    expect(state().groupPrefs.place).toEqual({ "משפחה": { want: "near", kind: "dancefloor" } });
    expect(within(sheet()).getByRole("button", { name: "קרוב לרחבת הריקודים" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(sheet()).getByRole("button", { name: "לא משנה" }));
    expect(state().groupPrefs.place).toEqual({});
  });
});

describe("אילוצים והעדפות (195.4)", () => {
  it("the screen is named so, and has two parts: preferences, then constraints", () => {
    mount({ guests: [...people("a", 4, "צבא"), ...people("s", 4, "לימודים")] });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("אילוצים והעדפות");
    const h2 = screen.getAllByRole("heading", { level: 2 }).map(h => h.textContent);
    const pi = h2.findIndex(t => /^העדפות — איפה כל קבוצה יושבת/.test(t));
    const ci = h2.findIndex(t => /^אילוצים — מי עם מי/.test(t));
    expect(pi).toBeGreaterThanOrEqual(0);
    expect(ci).toBeGreaterThan(pi);
    // The constraints' own sections sit under their part.
    expect(screen.getByRole("heading", { level: 3, name: "הוספת אילוץ חדש" })).toBeTruthy();
  });

  it("the tables screen no longer carries the groups", () => {
    mount({ screen: "tables", guests: [...people("a", 4, "צבא"), ...people("s", 4, "לימודים")] });
    expect(screen.queryByText(/הקבוצות שלכם/)).toBeNull();
    expect(screen.queryByRole("region", { name: /העדפות/ })).toBeNull();
  });

  it("a group is put at a table from its sheet, the group says where, and a second tap takes it back", () => {
    const state = mount({ guests: [...people("a", 6, "משפחה של אמא"), ...people("s", 6, "חברים")] });
    openGroup("משפחה של אמא");
    const pick = within(sheet()).getByRole("group", { name: /באיזה שולחן/ });
    fireEvent.click(within(pick).getByRole("button", { name: /^שולחן 2/ }));
    expect(state().tables.find(t => t.id === "t1").prefer).toEqual({ group: "משפחה של אמא", side: null });
    expect(within(pick).getByRole("button", { name: /^שולחן 2/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(sheet()).getByRole("button", { name: "סיימתי" }));
    expect(within(strip()).getByRole("button", { name: /^משפחה של אמא/ }).textContent).toContain("בשולחן 2");
    openGroup("משפחה של אמא");
    fireEvent.click(within(within(sheet()).getByRole("group", { name: /באיזה שולחן/ })).getByRole("button", { name: /שולחן 2/ }));
    expect(state().tables.find(t => t.id === "t1").prefer).toBeUndefined();
  });

  it("a table another group has says so, and choosing it here gives it to this group", () => {
    const state = mount({ guests: [...people("a", 6, "משפחה של אמא"), ...people("s", 6, "חברים")],
      tables: tables.map(t => (t.id === "t2" ? { ...t, prefer: { group: "חברים", side: null } } : t)) });
    openGroup("משפחה של אמא");
    const chip = within(within(sheet()).getByRole("group", { name: /באיזה שולחן/ })).getByRole("button", { name: /^שולחן 3/ });
    expect(chip.textContent).toContain("עכשיו חברים");
    fireEvent.click(chip);
    expect(state().tables.find(t => t.id === "t2").prefer).toEqual({ group: "משפחה של אמא", side: null });
  });

  // 159 stage B, kept: the anchor set here is the table's preference, and
  // the auto-seating seats the group there first.
  it("the auto-seating honours an anchor set here", () => {
    const state = mount({ guests: [...people("a", 6, "משפחה של אמא"), ...people("s", 6, "חברים"), ...people("w", 6, "עבודה")] });
    openGroup("משפחה של אמא");
    fireEvent.click(within(within(sheet()).getByRole("group", { name: /באיזה שולחן/ })).getByRole("button", { name: /^שולחן 3/ }));
    const ev = state();
    const seating = autoAssign(ev.guests, ev.tables, ev.constraints, {}, null, [], seatingPrefsOf(ev));
    const mom = ev.guests.filter(g => g.group === "משפחה של אמא");
    expect(mom.every(g => seating[g.id] === "t2")).toBe(true);
    // Everyone has a seat — a wish, never a cost.
    expect(ev.guests.every(g => seating[g.id])).toBe(true);
  });
});
