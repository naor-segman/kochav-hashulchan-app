// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within, act } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const TableBuilderScreen = (await import("../../screens/TableBuilderScreen.jsx")).default;

/* 159 (owner, 7.12 / 8.12): the tables screen is the hall — built in a tap
   from the guest list, every table drawn, "+" / "−" per kind, a tap opens a
   table. */

beforeAll(() => {
  // jsdom has no <dialog> methods.
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

const guests = (n) => [...Array(n)].map((_, i) => ({ id: "g" + i, name: "אורח " + i, count: 1, rsvp: "confirmed", side: "bride" }));

function Harness({ ev0, onState }) {
  const [ev, setEv] = useState(normalizeEvent(ev0));
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <TableBuilderScreen activeEvent={ev} patchEvent={patchEvent} go={vi.fn()} showToast={vi.fn()} />;
}
const mount = (ev0) => {
  let last = normalizeEvent(ev0);
  render(<Harness ev0={{ id: "e1", name: "x", type: "חתונה", ...ev0 }} onState={s => { last = s; }} />);
  return () => last;
};
const flush = () => act(async () => {});

describe("an empty hall (159)", () => {
  it("counts the list, suggests tables for the kind picked, and builds them in one tap", () => {
    const state = mount({ guests: guests(86) });
    expect(screen.getByText("86")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "סוג השולחן" })).getByRole("button", { name: /עגול ל-12/ }));
    expect(screen.getByRole("status").textContent).toContain("8 שולחנות עגול ל-12 = 96 מקומות");
    expect(screen.getByRole("status").textContent).toContain("ועוד 10 פנויים");
    fireEvent.click(screen.getByRole("button", { name: /בנו לי את האולם/ }));
    const t = state().tables;
    expect(t).toHaveLength(8);
    expect(t.every(x => x.capacity === 12 && x.shape === "round")).toBe(true);
    expect(t.map(x => x.name)).toEqual(["שולחן 1", "שולחן 2", "שולחן 3", "שולחן 4", "שולחן 5", "שולחן 6", "שולחן 7", "שולחן 8"]);
  });

  it("with no guests yet, asks roughly how many", () => {
    const state = mount({ guests: [] });
    fireEvent.change(screen.getByLabelText(/כמה אורחים בערך/), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: /עגול ל-10/ }));
    fireEvent.click(screen.getByRole("button", { name: /בנו לי את האולם/ }));
    expect(state().tables).toHaveLength(5);
  });
});

describe("the hall (159)", () => {
  const T = (id, name, extra = {}) => ({ id, name, capacity: 12, shape: "round", type: "regular", ...extra });

  it("the meter says whether everyone has a seat", () => {
    mount({ guests: guests(30), tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")] });
    expect(screen.getByText("24 מקומות ל-30 אורחים")).toBeTruthy();
    expect(screen.getByText("חסרים 6 מקומות")).toBeTruthy();
  });

  it("'+' adds one of the kind with the next name; '−' takes the newest empty one away", () => {
    const state = mount({ guests: guests(5), tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")], seating: { g0: "t2" } });
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו עגול ל-12" }));
    expect(state().tables.map(t => t.name)).toEqual(["שולחן 1", "שולחן 2", "שולחן 3"]);
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-12" }));
    expect(state().tables.map(t => t.id)).toEqual(["t1", "t2"]);
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-12" }));
    expect(state().tables.map(t => t.id)).toEqual(["t2"]);        // t1 is empty, t2 has a guest
  });

  it("'−' on a table people sit at asks first, and seats them back in the waiting list", async () => {
    const state = mount({ guests: guests(5), tables: [T("t1", "שולחן 1")], seating: { g0: "t1", g1: "t1" } });
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-12" }));
    await flush();
    expect(screen.getByText(/כבר יושבים 2/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הורידו" }));
    await flush();
    expect(state().tables).toEqual([]);
    expect(state().seating).toEqual({});
  });

  it("a tap opens the table: seats, shape and name change live; a duplicate name is refused", () => {
    const state = mount({ guests: guests(5), tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")] });
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, 0 מתוך 12/ }));
    const sheet = screen.getByRole("dialog", { name: "שולחן 1" });
    fireEvent.click(within(sheet).getByRole("button", { name: "יותר מקומות" }));
    expect(state().tables[0].capacity).toBe(13);
    fireEvent.click(within(sheet).getByRole("button", { name: "מלבן" }));
    expect(state().tables[0]).toMatchObject({ shape: "rect", type: "knight" });
    const name = within(sheet).getByLabelText("שם השולחן");
    fireEvent.change(name, { target: { value: "שולחן 2" } });
    fireEvent.blur(name);
    expect(within(sheet).getByRole("alert").textContent).toContain("כבר יש שולחן");
    fireEvent.change(name, { target: { value: "הורי הכלה" } });
    fireEvent.blur(name);
    expect(state().tables[0].name).toBe("הורי הכלה");
  });
});

describe("a table's seating preference (159/160)", () => {
  const T = (id, name, extra = {}) => ({ id, name, capacity: 12, shape: "round", type: "regular", ...extra });
  const army = [...Array(14)].map((_, i) => ({ id: "a" + i, name: "חייל " + i, count: 1, rsvp: "confirmed", side: "groom", group: "חברים מהצבא" }));
  const parents = [{ id: "p1", name: "אמא", count: 2, rsvp: "confirmed", side: "bride", group: "הורים" },
                   { id: "p2", name: "הורי החתן", count: 2, rsvp: "confirmed", side: "groom", group: "הורים" }];

  it("a group and a side are chosen on the table, and the hall shows it", () => {
    const state = mount({ brideName: "דנה", groomName: "יוסי", guests: [...army, ...parents], tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")] });
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, / }));
    const sheet = screen.getByRole("dialog", { name: "שולחן 1" });
    fireEvent.click(within(within(sheet).getByRole("group", { name: "קבוצה" })).getByRole("button", { name: /הורים/ }));
    fireEvent.click(within(within(sheet).getByRole("group", { name: "צד" })).getByRole("button", { name: "צד דנה" }));
    expect(state().tables[0].prefer).toEqual({ group: "הורים", side: "bride" });
    expect(within(sheet).getByRole("status").textContent).toContain("2 מקומות בבחירה הזו");
    expect(screen.getByText("הורים · צד דנה")).toBeTruthy();
  });

  it("a group bigger than the table says how many will sit elsewhere; 'בלי העדפה' clears it", () => {
    const state = mount({ guests: army, tables: [T("t1", "שולחן 1")] });
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, / }));
    const sheet = screen.getByRole("dialog", { name: "שולחן 1" });
    fireEvent.click(within(sheet).getByRole("button", { name: /חברים מהצבא/ }));
    expect(within(sheet).getByRole("status").textContent).toContain("2 ישבו בשולחן אחר");
    fireEvent.click(within(sheet).getByRole("button", { name: "בלי העדפה" }));
    expect("prefer" in state().tables[0]).toBe(false);
  });

  it("the ⓘ explains it is a wish, not a placement, with two examples", () => {
    mount({ guests: army, tables: [T("t1", "שולחן 1")] });
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, / }));
    // The sheet's own ⓘ — the groups strip under the hall has one too (160).
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "הסבר" }));
    const text = document.body.textContent;
    expect(text).toContain("זו העדפה, לא שיבוץ");
    expect(text).toContain("לא צריך לסמן בכל שולחן");
    expect(text).toContain("בשולחן האבירים");
    expect(text).toContain("בשולחן שליד הרחבה");
  });

  it("with no groups on the guest list, says where to add them", () => {
    mount({ guests: [{ id: "x", name: "x", count: 1, rsvp: "confirmed", side: "bride" }], tables: [T("t1", "שולחן 1")] });
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, / }));
    expect(screen.getByText(/עוד אין קבוצות ברשימת האורחים/)).toBeTruthy();
  });
});

describe("the hall drawn as the venue's map (158)", () => {
  const tables = [
    { id: "t1", name: "שולחן 7", capacity: 12, shape: "rect", type: "knight" },
    { id: "t2", name: "רזרבה 2", capacity: 10, shape: "round" },
    { id: "t3", name: "שולחן 9", capacity: 8, shape: "square" },   // not on the map
  ];
  const floorPlan = {
    image: null, aspect: 1.25,
    tablePositions: { t1: { x: 0.25, y: 0.25, len: 0.1, wid: 0.04, angle: 90 }, t2: { x: 0.5, y: 0.5, len: 0.06, wid: 0.06 } },
    elements: [{ id: "el1", kind: "dancefloor", label: "רחבת ריקודים", x: 0.5, y: 0.8, len: 0.3, wid: 0.2 },
               { id: "el2", kind: "other", label: "פסנתר", x: 0.9, y: 0.1, len: 0.05, wid: 0.04 }],
  };

  it("draws the placed tables and the fixtures in the room, the rest under it", () => {
    mount({ tables, floorPlan });
    const room = screen.getByRole("group", { name: "מפת האולם" });
    const inRoom = within(room).getAllByRole("button", { name: /מתוך/ }).map(b => b.getAttribute("aria-label"));
    expect(inRoom.length).toBe(2);
    expect(inRoom[0]).toMatch(/^שולחן 7,/);
    expect(within(room).getByText("רחבת ריקודים")).toBeTruthy();
    expect(within(room).getByText("פסנתר")).toBeTruthy();
    // 195 decision 4: the rest wait in the tray under the map.
    const dock = document.querySelector("[data-tour='tables.dock']");
    expect(within(dock).getByText("עוד שולחן אחד מתוך 3")).toBeTruthy();
    expect(within(dock).getByRole("button", { name: "מקמו את שולחן 9 במפה" }).textContent).toContain("8 מקומות");
    // The photograph is not shown — this is the map.
    expect(room.querySelector("img")).toBeNull();
  });

  // Seats, not rows: a family of 3 is 3 of the table's chairs (the count is
  // kept per table once per change since 11.12 — this pins what it counts).
  it("each table on the map counts seats, not rows", () => {
    mount({ tables, floorPlan,
      guests: [{ id: "a", name: "משפחת כהן", count: 3, rsvp: "confirmed", side: "bride" }, { id: "b", name: "דנה", count: 1, rsvp: "confirmed", side: "bride" }],
      seating: { a: "t1", b: "t1" } });
    const room = screen.getByRole("group", { name: "מפת האולם" });
    expect(within(room).getByRole("button", { name: /^שולחן 7, 4 מתוך 12/ })).toBeTruthy();
    expect(within(room).getByRole("button", { name: /^רזרבה 2, רזרבה, 0 מתוך 10/ })).toBeTruthy();
  });

  // 189 (owner 11.12): "אם הם לוחצים על איזור לבן ריק על המפה, זה יקפיץ להם
  // את המפה כ'יחידה אחת'… ואז ללחוץ איקס כדי לחזור לעריכה".
  it("a tap on an empty spot of the room opens the whole hall; ✕ goes back", () => {
    mount({ tables, floorPlan });
    fireEvent.click(screen.getByRole("group", { name: "מפת האולם" }));
    const whole = screen.getByRole("dialog", { name: "האולם כולו" });
    expect(within(whole).getAllByRole("button", { name: /מתוך/ }).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(within(whole).getByRole("button", { name: "סגירה וחזרה לעריכה" }));
    expect(screen.queryByRole("dialog", { name: "האולם כולו" })).toBeNull();
  });

  it("a tap on a table or a fixture does NOT open the whole hall — it opens that table", () => {
    mount({ tables, floorPlan });
    fireEvent.click(within(screen.getByRole("group", { name: "מפת האולם" })).getByRole("button", { name: /^שולחן 7,/ }));
    expect(screen.queryByRole("dialog", { name: "האולם כולו" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "שולחן 7" })).toBeTruthy();
  });

  it("from the whole hall, a table tapped goes back to editing it; the link opens it too", () => {
    mount({ tables, floorPlan });
    fireEvent.click(screen.getByRole("button", { name: "לראות את כל האולם" }));
    const whole = screen.getByRole("dialog", { name: "האולם כולו" });
    fireEvent.click(within(whole).getByRole("button", { name: /^רזרבה 2,/ }));
    expect(screen.queryByRole("dialog", { name: "האולם כולו" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "רזרבה 2" })).toBeTruthy();
  });

  // 192 T-12 (owner 12.12: "אפשר זום וגלילה") — the window zooms: "+",
  // "−", "התאמה למסך", each a finger's size; the room's scale is on it.
  it("the whole hall zooms with + / − and goes back with התאמה למסך", () => {
    mount({ tables, floorPlan });
    fireEvent.click(screen.getByRole("button", { name: "לראות את כל האולם" }));
    const whole = screen.getByRole("dialog", { name: "האולם כולו" });
    const scale = () => Number(whole.querySelector("[data-scale]").dataset.scale);
    const plus = within(whole).getByRole("button", { name: "הגדלה" });
    const minus = within(whole).getByRole("button", { name: "הקטנה" });
    const fit = within(whole).getByRole("button", { name: "התאמה למסך" });
    expect(scale()).toBe(1);
    expect(minus.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(plus);
    fireEvent.click(plus);
    expect(scale()).toBeGreaterThan(2);
    expect(minus.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(minus);
    expect(scale()).toBeCloseTo(1.5, 5);
    fireEvent.click(fit);
    expect(scale()).toBe(1);
    expect(fit.getAttribute("aria-disabled")).toBe("true");
  });

  it("a drag in the whole hall that ends on a table does not open it; a tap still does", () => {
    mount({ tables, floorPlan });
    fireEvent.click(screen.getByRole("button", { name: "לראות את כל האולם" }));
    const whole = screen.getByRole("dialog", { name: "האולם כולו" });
    const t7 = within(whole).getByRole("button", { name: /^שולחן 7,/ });
    fireEvent.pointerDown(t7, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.pointerMove(t7, { pointerId: 1, pointerType: "touch", clientX: 160, clientY: 130 });
    fireEvent.pointerUp(t7, { pointerId: 1, pointerType: "touch", clientX: 160, clientY: 130 });
    fireEvent.click(t7, { detail: 1 });
    expect(screen.getByRole("dialog", { name: "האולם כולו" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "שולחן 7" })).toBeNull();
    fireEvent.pointerDown(t7, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.pointerUp(t7, { pointerId: 2, pointerType: "touch", clientX: 101, clientY: 100 });
    fireEvent.click(t7, { detail: 1 });
    expect(screen.queryByRole("dialog", { name: "האולם כולו" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "שולחן 7" })).toBeTruthy();
  });

  it("a table on the map opens its sheet like any other", () => {
    mount({ tables, floorPlan });
    fireEvent.click(within(screen.getByRole("group", { name: "מפת האולם" })).getAllByRole("button", { name: /מתוך/ })[1]);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  // 187d (owner 11.12) — a fixture opens like a table: its name, what it is,
  // and deleting it, written to the hall's own elements.
  it("a fixture on the map opens, and its name and kind are written to the hall", () => {
    const get = mount({ tables, floorPlan });
    fireEvent.click(screen.getByRole("button", { name: /^פסנתר — לחצו לעריכה/ }));
    const dlg = screen.getByRole("dialog", { name: "פסנתר" });
    fireEvent.click(within(dlg).getByRole("button", { name: "בר" }));
    expect(get().floorPlan.elements.find(el => el.id === "el2")).toMatchObject({ kind: "bar", label: "פסנתר" });
    fireEvent.click(within(screen.getByRole("dialog", { name: "פסנתר" })).getByRole("button", { name: "מחקו מהמפה" }));
    expect(get().floorPlan.elements.map(el => el.id)).toEqual(["el1"]);
  });

  it("without the map's proportions it stays the grid it was", () => {
    mount({ tables, floorPlan: { ...floorPlan, aspect: null } });
    expect(screen.queryByRole("group", { name: "מפת האולם" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /— לחצו לעריכה$/ }).length).toBe(3);
  });

  it("the long table is drawn turned, its number upright", () => {
    mount({ tables, floorPlan });
    const btn = within(screen.getByRole("group", { name: "מפת האולם" })).getAllByRole("button", { name: /^שולחן 7/ })[0];
    expect(btn.querySelector("svg g")?.getAttribute("transform")).toBe("rotate(90 60 60)");
    expect(btn.querySelector("svg text").closest("g")).toBeNull();
  });
});
