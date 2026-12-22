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

/* 192 — the tables screen on a phone (owner: "כל הממשק בטלפון לא כזה נוח"),
   the findings of the audit, each pinned. */

beforeAll(() => {
  // As a browser does: showModal moves focus into the dialog.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
    this.querySelector("button, input, select, [tabindex]")?.focus();
  };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

const guests = (n) => [...Array(n)].map((_, i) => ({ id: "g" + i, name: "אורח " + i, count: 1, rsvp: "confirmed", side: "bride" }));
const T = (id, name, extra = {}) => ({ id, name, capacity: 10, shape: "round", type: "regular", ...extra });

function Harness({ ev0, onState, toast }) {
  const [ev, setEv] = useState(normalizeEvent(ev0));
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <TableBuilderScreen activeEvent={ev} patchEvent={patchEvent} go={vi.fn()} showToast={toast || vi.fn()} />;
}
const mount = (ev0, toast) => {
  let last = normalizeEvent(ev0);
  render(<Harness ev0={{ id: "e1", name: "x", type: "חתונה", ...ev0 }} onState={s => { last = s; }} toast={toast} />);
  return () => last;
};
const flush = () => act(async () => {});

describe("tray '−' and the venue's reserve (192 T-07)", () => {
  it("takes the ordinary table, not the reserve that was added after it", () => {
    const state = mount({ guests: guests(3), tables: [T("t1", "שולחן 1"), T("r1", "רזרבה 1", { reserve: true })] });
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-10" }));
    expect(state().tables.map(t => t.id)).toEqual(["r1"]);
  });
  it("asks before taking the reserve when it is all that is left", async () => {
    const state = mount({ guests: guests(3), tables: [T("r1", "רזרבה 1", { reserve: true })] });
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-10" }));
    await flush();
    expect(state().tables).toHaveLength(1);
    expect(screen.getByText(/שולחן הרזרבה של האולם/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הורידו" }));
    await flush();
    expect(state().tables).toEqual([]);
  });
  it("the question about a table people sit at says how many once", async () => {
    mount({ guests: guests(5), tables: [T("t1", "שולחן 1")], seating: { g0: "t1", g1: "t1" } });
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-10" }));
    await flush();
    const text = screen.getByText(/כבר יושבים 2/).closest("dialog, [role=dialog], [role=alertdialog]")?.textContent
      || screen.getByText(/כבר יושבים 2/).textContent;
    expect(text.match(/יושבים/g)).toHaveLength(1);
    expect(text).toMatch(/הם יחזרו לרשימת הממתינים להושבה/);
  });
  it("the reserve's question adds the count when people sit at it", async () => {
    mount({ guests: guests(3), tables: [T("r1", "רזרבה 1", { reserve: true })], seating: { g0: "r1" } });
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-10" }));
    await flush();
    const el = screen.getByText(/שולחן הרזרבה של האולם/);
    const text = el.closest("dialog, [role=dialog], [role=alertdialog]")?.textContent || el.textContent;
    expect(text.match(/יושבים/g)).toHaveLength(1);
    expect(text).toMatch(/יושבים בו 1/);
  });
  it("the tray names a long table the way its sheet does (192 T-16)", () => {
    mount({ guests: guests(3), tables: [T("k1", "שולחן 1", { shape: "rect", capacity: 12, type: "knight" })] });
    expect(screen.getByRole("button", { name: "הוסיפו מלבן ל-12" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, 0 מתוך 12/ }));
    const sheet = screen.getByRole("dialog", { name: "שולחן 1" });
    expect(within(sheet).getByRole("button", { name: "מלבן" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("the table's sheet (192 T-08, T-09)", () => {
  const open = (name) => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp("^" + name + ", ") }));
    return screen.getByRole("dialog", { name });
  };
  it("'מלבן' makes it a knights' table, and back to 'עגול' makes it a regular one again", () => {
    const state = mount({ guests: guests(3), tables: [T("t5", "שולחן 5")] });
    const sheet = open("שולחן 5");
    fireEvent.click(within(sheet).getByRole("button", { name: "מלבן" }));
    expect(state().tables[0]).toMatchObject({ shape: "rect", type: "knight" });
    fireEvent.click(within(sheet).getByRole("button", { name: "עגול" }));
    expect(state().tables[0]).toMatchObject({ shape: "round", type: "regular" });
  });
  it("a VIP table keeps its type when its shape changes", () => {
    const state = mount({ guests: guests(3), tables: [T("t5", "שולחן 5", { type: "vip" })] });
    const sheet = open("שולחן 5");
    fireEvent.click(within(sheet).getByRole("button", { name: "מלבן" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "ריבוע" }));
    expect(state().tables[0]).toMatchObject({ shape: "square", type: "vip" });
  });
  for (const how of ["סיימתי", "סגירה", "Escape"]) {
    it(`a taken name does not close the sheet on ${how} — the error stays and the field has focus`, () => {
      const state = mount({ guests: guests(3), tables: [T("t5", "שולחן 5"), T("t6", "שולחן 6")] });
      const sheet = open("שולחן 5");
      const name = within(sheet).getByLabelText("שם השולחן");
      fireEvent.change(name, { target: { value: "שולחן 6" } });
      if (how === "Escape") fireEvent(sheet, new Event("cancel", { cancelable: true }));
      else fireEvent.click(within(sheet).getByRole("button", { name: how }));
      expect(screen.getByRole("dialog", { name: "שולחן 5" })).toBeTruthy();
      expect(within(sheet).getByRole("alert").textContent).toContain("כבר יש שולחן בשם \"שולחן 6\"");
      expect(document.activeElement).toBe(name);
      expect(state().tables[0].name).toBe("שולחן 5");
      // Fixed, it closes and the name is saved.
      fireEvent.change(name, { target: { value: "הורי החתן" } });
      fireEvent.click(within(sheet).getByRole("button", { name: "סיימתי" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(state().tables[0].name).toBe("הורי החתן");
    });
  }
  it("an emptied name does not close on ✕ either", () => {
    mount({ guests: guests(3), tables: [T("t5", "שולחן 5")] });
    const sheet = open("שולחן 5");
    fireEvent.change(within(sheet).getByLabelText("שם השולחן"), { target: { value: "  " } });
    fireEvent.click(within(sheet).getByRole("button", { name: "סגירה" }));
    expect(within(sheet).getByRole("alert").textContent).toContain("לא יכול להיות ריק");
  });
});

describe("a table's seats can be typed (192 T-15)", () => {
  it("in the table's sheet: typed, applied on Enter, held to 1–100; − / + still step", () => {
    const state = mount({ guests: guests(3), tables: [T("t1", "שולחן 1")] });
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, / }));
    const sheet = screen.getByRole("dialog", { name: "שולחן 1" });
    const seats = within(sheet).getByRole("spinbutton", { name: "מקומות לשולחן" });
    expect(seats.getAttribute("inputmode")).toBe("numeric");
    fireEvent.change(seats, { target: { value: "24" } });
    fireEvent.keyDown(seats, { key: "Enter" });
    expect(state().tables[0].capacity).toBe(24);
    fireEvent.change(seats, { target: { value: "500" } });
    fireEvent.blur(seats);
    expect(state().tables[0].capacity).toBe(100);
    fireEvent.change(seats, { target: { value: "" } });
    fireEvent.blur(seats);
    expect(state().tables[0].capacity).toBe(100);
    expect(seats.value).toBe("100");
    fireEvent.click(within(sheet).getByRole("button", { name: "פחות מקומות" }));
    expect(state().tables[0].capacity).toBe(99);
  });
  it("in 'שולחן אחר': typed, then added at that size", () => {
    const state = mount({ guests: guests(3), tables: [T("t1", "שולחן 1")] });
    fireEvent.click(screen.getByRole("button", { name: /שולחן אחר/ }));
    const seats = screen.getByRole("spinbutton", { name: "מקומות בשולחן החדש" });
    fireEvent.change(seats, { target: { value: "24" } });
    fireEvent.blur(seats);
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state().tables.at(-1).capacity).toBe(24);
  });
});

describe("focus after a sheet closes (192 AV-05, G4-03)", () => {
  const tick = () => act(async () => { await new Promise(r => setTimeout(r, 5)); });
  for (const how of ["סיימתי", "סגירה", "Escape"]) {
    it(`a table's sheet closed by ${how} gives focus back to the table that opened it`, async () => {
      mount({ guests: guests(3), tables: [T("t5", "שולחן 5")] });
      const opener = screen.getByRole("button", { name: /^שולחן 5, / });
      opener.focus();
      fireEvent.click(opener);
      const sheet = screen.getByRole("dialog", { name: "שולחן 5" });
      expect(sheet.contains(document.activeElement)).toBe(true);
      if (how === "Escape") fireEvent(sheet, new Event("cancel", { cancelable: true }));
      else fireEvent.click(within(sheet).getByRole("button", { name: how }));
      await tick();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^שולחן 5, / }));
    });
  }
  it("a fixture's sheet does the same", async () => {
    mount({ guests: guests(3), tables: [T("t1", "שולחן 1")], floorPlan: { aspect: 1.5,
      tablePositions: { t1: { x: 0.2, y: 0.2 } }, elements: [{ id: "f1", kind: "dancefloor", x: 0.6, y: 0.6, len: 0.3, wid: 0.2 }] } });
    const opener = screen.getByRole("button", { name: /רחבת ריקודים — לחצו לעריכה/ });
    opener.focus();
    fireEvent.click(opener);
    const sheet = screen.getByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "סיימתי" }));
    await tick();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /רחבת ריקודים — לחצו לעריכה/ }));
  });
  it("'שולחן אחר' puts focus in its form, and back on the button after adding", () => {
    mount({ guests: guests(3), tables: [T("t1", "שולחן 1")] });
    const btn = screen.getByRole("button", { name: /שולחן אחר/ });
    btn.focus();
    fireEvent.click(btn);
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "צורה" }));
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /שולחן אחר/ }));
  });
});

describe("a fixture marked 'אחר' (192 T-10)", () => {
  it("the sheet says 'אחר' once the host chose it, not 'לא זיהינו'", () => {
    mount({ guests: guests(3), tables: [T("t1", "שולחן 1")], floorPlan: { aspect: 1.5,
      tablePositions: { t1: { x: 0.2, y: 0.2 } }, elements: [{ id: "f1", kind: "dancefloor", x: 0.6, y: 0.6, len: 0.3, wid: 0.2 }] } });
    fireEvent.click(screen.getByRole("button", { name: /רחבת ריקודים — לחצו לעריכה/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "אחר" }));
    const sheet = screen.getByRole("dialog");
    expect(sheet.textContent).not.toContain("לא זיהינו");
    expect(within(sheet).getByRole("button", { name: "אחר" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("the quick build cannot make thousands of tables (192 T-02)", () => {
  const build = () => screen.getByRole("button", { name: /בנו לי את האולם/ });
  it("'99999' is refused with a reason, and the build button is off", () => {
    const state = mount({ guests: [] });
    const guess = screen.getByLabelText(/כמה אורחים בערך/);
    fireEvent.change(guess, { target: { value: "99999" } });
    expect(screen.getByRole("alert").textContent).toBe("מספר שלם בין 1 ל-2000");
    expect(guess.getAttribute("aria-invalid")).toBe("true");
    expect(build().disabled).toBe(true);
    fireEvent.click(build());
    expect(state().tables).toEqual([]);
  });
  it("'2.5' is not a number of guests either", () => {
    mount({ guests: [] });
    fireEvent.change(screen.getByLabelText(/כמה אורחים בערך/), { target: { value: "2.5" } });
    expect(build().disabled).toBe(true);
  });
  it("2000 guests still build, at the edge", () => {
    const state = mount({ guests: [] });
    fireEvent.change(screen.getByLabelText(/כמה אורחים בערך/), { target: { value: "2000" } });
    fireEvent.click(screen.getByRole("button", { name: /ריבוע ל-8/ }));
    fireEvent.click(build());
    expect(state().tables).toHaveLength(250);
  });
  it("a real list too big for one build says so instead of building it", () => {
    const state = mount({ guests: [...Array(250)].map((_, i) => ({ id: "g" + i, name: "x" + i, count: 10, rsvp: "confirmed" })) });
    fireEvent.click(screen.getByRole("button", { name: /ריבוע ל-8/ }));
    expect(screen.getByRole("status").textContent).toContain("313 שולחנות");
    expect(build().disabled).toBe(true);
    fireEvent.click(build());
    expect(state().tables).toEqual([]);
  });
});

describe("the list's edit row (192 T-14, T-01)", () => {
  const editT2 = () => {
    fireEvent.click(screen.getByRole("button", { name: /רשימת שולחנות/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "עריכה" })[1]);
    return screen.getByRole("form", { name: "עריכת שולחן 2" });
  };
  it("refuses 500 seats with the batch form's own rule", () => {
    const state = mount({ guests: guests(3), tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")] });
    const row = editT2();
    const cap = within(row).getByLabelText("מקומות לשולחן");
    expect(cap.getAttribute("max")).toBe("100");
    fireEvent.change(cap, { target: { value: "500" } });
    fireEvent.click(within(row).getByRole("button", { name: "שמרו" }));
    expect(screen.getByRole("alert").textContent).toBe("מספר מקומות בין 1 ל-100");
    expect(state().tables[1].capacity).toBe(10);
    fireEvent.change(cap, { target: { value: "2.5" } });
    fireEvent.click(within(row).getByRole("button", { name: "שמרו" }));
    expect(state().tables[1].capacity).toBe(10);
  });
  it("Enter in the seats field saves (it was the name field only)", () => {
    const state = mount({ guests: guests(3), tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2")] });
    const row = editT2();
    const cap = within(row).getByLabelText("מקומות לשולחן");
    fireEvent.change(cap, { target: { value: "14" } });
    fireEvent.submit(row);
    expect(state().tables[1].capacity).toBe(14);
    expect(screen.queryByRole("form")).toBeNull();
  });
});

describe("a hall with its places and no photo on this device (192 T-06)", () => {
  const mapped = () => ({
    guests: guests(3),
    tables: [T("t1", "שולחן 1"), T("t2", "שולחן 2"), T("t3", "שולחן 3")],
    floorPlan: { aspect: 1.5, image: null,
      tablePositions: { t1: { x: 0.2, y: 0.2, len: 0.08 }, t2: { x: 0.6, y: 0.2, len: 0.08 } },
      elements: [{ id: "f1", kind: "dancefloor", x: 0.5, y: 0.7, len: 0.3, wid: 0.2 }] },
  });
  // 195.3: there is no sketch tab to draw an invented room any more — the
  // hall tab is that hall, movable, with no photo toggle (the photo is on
  // the device that uploaded it).
  it("the hall tab draws that hall as the map, tables movable, and offers no photo it does not have", () => {
    mount(mapped());
    expect(screen.queryByRole("button", { name: /סקיצת אולם/ })).toBeNull();
    const room = screen.getByRole("group", { name: "מפת האולם" });
    expect(within(room).getByRole("button", { name: /^שולחן 1, .*לחצו לעריכה, גררו או הזיזו בחצים/ })).toBeTruthy();
    expect(within(room).queryByText("כניסה")).toBeNull();
    expect(room.querySelector("img")).toBeNull();
    expect(screen.queryByRole("button", { name: /הצילום מתחת למפה/ })).toBeNull();
  });
  it("a table the map does not place yet is put on it from the hall tab: מקמו, then a tap", () => {
    const state = mount(mapped());
    const room = screen.getByRole("group", { name: "מפת האולם" });
    room.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200, right: 300, bottom: 200 });
    fireEvent.click(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" }));
    expect(screen.getByText(/לחצו במפה איפה לשים את "שולחן 3"/)).toBeTruthy();
    fireEvent.click(room, { clientX: 150, clientY: 100 });
    expect(state().floorPlan.tablePositions.t3).toEqual({ x: 0.5, y: 0.5 });
    expect(screen.queryByText(/לחצו במפה איפה לשים/)).toBeNull();
    expect(screen.queryByRole("button", { name: "מקמו את שולחן 3 במפה" })).toBeNull();
  });
  it("a tap on a fixture while placing places the table, it does not open the fixture", () => {
    const state = mount(mapped());
    const room = screen.getByRole("group", { name: "מפת האולם" });
    room.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200, right: 300, bottom: 200 });
    fireEvent.click(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" }));
    fireEvent.click(screen.getByRole("button", { name: /רחבת ריקודים — לחצו לעריכה/ }), { clientX: 150, clientY: 140 });
    expect(state().floorPlan.tablePositions.t3).toEqual({ x: 0.5, y: 0.7 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("the keyboard places it too: מקמו focuses a marker on the emptiest spot, the arrows move it, Enter puts it there", () => {
    const state = mount(mapped());
    fireEvent.click(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" }));
    const marker = screen.getByRole("button", { name: /^המקום של שולחן 3:/ });
    expect(document.activeElement).toBe(marker);
    // Away from both tables (0.2,0.2 and 0.6,0.2): the bottom of the room.
    expect(parseFloat(marker.style.top)).toBeGreaterThanOrEqual(80);
    const x0 = parseFloat(marker.style.left) / 100, y0 = parseFloat(marker.style.top) / 100;
    fireEvent.keyDown(marker, { key: "ArrowLeft" });
    fireEvent.keyDown(marker, { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(screen.getByRole("button", { name: /^המקום של שולחן 3:/ }), { key: "Enter" });
    const pos = state().floorPlan.tablePositions.t3;
    expect(pos.x).toBeCloseTo(x0 - 0.02, 3);
    expect(pos.y).toBeCloseTo(y0 - 0.1, 3);
    // Focus lands on the table just placed, not on <body>.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^שולחן 3, .*לחצו לעריכה/ }));
  });
  it("Escape on the marker places nothing and gives focus back to its מקמו", () => {
    const state = mount(mapped());
    fireEvent.click(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^המקום של שולחן 3:/ }), { key: "Escape" });
    expect(state().floorPlan.tablePositions.t3).toBeUndefined();
    expect(screen.queryByRole("button", { name: /^המקום של/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" }));
  });
  // 192 r3: the hint's "ביטול" — Shift+Tab from the marker, then Enter — left
  // focus on <body>; only Escape handed it back.
  it("'ביטול' in the hint places nothing and gives focus back to its מקמו", () => {
    const state = mount(mapped());
    fireEvent.click(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" }));
    const cancel = screen.getByRole("button", { name: "ביטול" });
    cancel.focus();
    fireEvent.click(cancel);
    expect(state().floorPlan.tablePositions.t3).toBeUndefined();
    expect(screen.queryByRole("button", { name: /^המקום של/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "מקמו את שולחן 3 במפה" }));
  });
});
