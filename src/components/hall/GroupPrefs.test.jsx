// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const TableBuilderScreen = (await import("../../screens/TableBuilderScreen.jsx")).default;

/* 160 — "הקבוצות שלכם" under the hall: a chip per group; a tap opens it, and
   the host marks which groups may fill its seats and near/far a fixture. */

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

const people = (p, n, group, side = "bride") => [...Array(n)].map((_, i) => ({ id: p + i, name: p + i, count: 1, rsvp: "confirmed", side, group }));
const tables = [0, 1, 2].map(i => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 12 }));

function Harness({ ev0, onState }) {
  const [ev, setEv] = useState(normalizeEvent(ev0));
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <TableBuilderScreen activeEvent={ev} patchEvent={patchEvent} go={vi.fn()} showToast={vi.fn()} />;
}
const mount = (ev0) => {
  let last = normalizeEvent(ev0);
  render(<Harness ev0={{ id: "e1", name: "x", type: "חתונה", tables, ...ev0 }} onState={s => { last = s; }} />);
  return () => last;
};
const strip = () => screen.getByRole("region", { name: /הקבוצות שלכם/ });
const openGroup = (name) => fireEvent.click(within(strip()).getByRole("button", { name: new RegExp("^" + name) }));
const sheet = () => screen.getByRole("dialog");

describe("the groups strip (160)", () => {
  it("lists each group once, both sides together, with its seats", () => {
    mount({ guests: [...people("a", 14, "צבא"), ...people("b", 3, "צבא", "groom"), ...people("s", 10, "לימודים"),
      { id: "x", name: "x", count: 2, rsvp: "declined", side: "bride", group: "שכנים" }] });
    const names = within(within(strip()).getByRole("list")).getAllByRole("button").map(b => b.textContent);
    expect(names).toEqual(["לימודים 10", "צבא 17"]);   // a declined guest's group is not offered
  });

  it("no groups in the list — no strip", () => {
    mount({ guests: people("a", 5, "") });
    expect(screen.queryByRole("region", { name: /הקבוצות שלכם/ })).toBeNull();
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
