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
    fireEvent.click(screen.getByRole("button", { name: "הסבר" }));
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
