// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen, fireEvent, waitFor, within } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";
import GuestManagerScreen from "./GuestManagerScreen.jsx";

/* 192 — G-05 / G-13. The bulk bar offered only the four RSVP answers. A list
 * pasted into the wrong side or group meant editing every row; a bad import
 * meant deleting every row, each with its own confirm; and nothing undid an
 * import. Its buttons were 30px tall on a phone. */

const G = (id, name, side, group, extra = {}) => ({ id, name, side, group, count: 1, rsvp: "pending", ...extra });
const EV = {
  id: "e1", name: "החתונה", type: "חתונה", tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }],
  seating: { b: "t1" }, constraints: [{ id: "c1", type: "together", guestA: "a", guestB: "x" }], lockedGuests: ["b"], tokens: {},
  guests: [
    G("a", "דנה כהן", "bride", "חברים"), G("b", "רון כהן", "bride", "חברים"), G("c", "טל כהן", "bride", "חברים"),
    G("x", "יוסי לוי", "groom", "עבודה"),
  ],
};

function mount(ev = EV) {
  let state = ev;
  const patchEvent = vi.fn(fn => { state = typeof fn === "function" ? fn(state) : fn; rerender(tree(state)); });
  const showToast = vi.fn();
  const tree = (e) => <AuthProvider><GuestManagerScreen activeEvent={e} patchEvent={patchEvent} go={vi.fn()} showToast={showToast} /></AuthProvider>;
  const { rerender } = render(tree(ev));
  return { get: () => state, showToast };
}
const bar = () => screen.getByRole("group", { name: /^פעולות על/ });
const confirmDialog = async () => {
  const dlg = await screen.findByRole("alertdialog");
  // The primary action — not "ביטול", not the ✕ (labelled "סגירה").
  fireEvent.click(within(dlg).getAllByRole("button").find(b => !/ביטול/.test(b.textContent) && b.getAttribute("aria-label") !== "סגירה"));
};
const filterSearch = (q) => fireEvent.change(screen.getByLabelText(/^חיפוש אורח/), { target: { value: q } });

describe("bulk actions on the filtered guests (192)", () => {
  it("moves every filtered guest to the other side, after one question", async () => {
    const m = mount();
    filterSearch("כהן");
    fireEvent.change(within(bar()).getByLabelText("העבירו את המסוננים לצד"), { target: { value: "groom" } });
    await confirmDialog();
    await waitFor(() => expect(m.get().guests.filter(g => g.side === "groom").map(g => g.id)).toEqual(["a", "b", "c", "x"]));
  });

  it("moves every filtered guest to another group", async () => {
    const m = mount();
    filterSearch("כהן");
    fireEvent.change(within(bar()).getByLabelText("העבירו את המסוננים לקבוצה"), { target: { value: "עבודה" } });
    await confirmDialog();
    await waitFor(() => expect(m.get().guests.map(g => g.group)).toEqual(["עבודה", "עבודה", "עבודה", "עבודה"]));
  });

  it("deletes every filtered guest with one confirm — seat, constraints and locks with them", async () => {
    const m = mount();
    filterSearch("כהן");
    fireEvent.click(within(bar()).getByRole("button", { name: "מחקו 3 אורחים" }));
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toMatch(/למחוק 3 אורחים/);
    expect(dlg.textContent).toMatch(/אחד מהם משובץ — השיבוץ שלו יוסר/);
    await confirmDialog();
    await waitFor(() => expect(m.get().guests.map(g => g.id)).toEqual(["x"]));
    expect(m.get().seating).toEqual({});
    expect(m.get().constraints).toEqual([]);
    expect(m.get().lockedGuests).toEqual([]);
  });

  it("one filtered guest is 'אורח אחד', never '1 אורחים', and the verbs agree (192)", async () => {
    const m = mount();
    filterSearch("יוסי");
    expect(bar().getAttribute("aria-label")).toBe("פעולות על האורח המסונן");
    expect(bar().textContent).toMatch(/עדכנו את האורח המסונן:/);
    fireEvent.change(within(bar()).getByLabelText("העבירו את המסוננים לצד"), { target: { value: "bride" } });
    let dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toMatch(/להעביר אורח אחד ל/);
    await confirmDialog();
    await waitFor(() => expect(m.get().guests.find(g => g.id === "x").side).toBe("bride"));
    expect(m.showToast.mock.calls.at(-1)[0]).toMatch(/^אורח אחד הועבר ל/);
    fireEvent.click(within(bar()).getByRole("button", { name: "מחקו אורח אחד" }));
    dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toMatch(/למחוק אורח אחד מהרשימה\?/);
    expect(within(dlg).getByRole("button", { name: "מחקו" })).toBeTruthy();
    await confirmDialog();
    await waitFor(() => expect(m.get().guests.map(g => g.id)).toEqual(["a", "b", "c"]));
    expect(m.showToast.mock.calls.at(-1)[0]).toBe("אורח אחד נמחק ✓");
    // Nothing anywhere said "1 אורחים".
    expect(m.showToast.mock.calls.map(c => c[0]).join("|")).not.toMatch(/(^|\D)1 אורחים/);
  });

  it("an import can be taken back in one tap", async () => {
    const m = mount();
    fireEvent.click(screen.getByText("להדביק רשימה שכבר יש לכם"));
    fireEvent.change(screen.getByLabelText("הדביקו כאן את רשימת השמות"), { target: { value: "אבי אבן\nנוי בר\nשי גל" } });
    fireEvent.click(screen.getByText(/בדקו .* לפני ההוספה/));
    fireEvent.click(screen.getByText(/הוסיפו 3 אורחים/));
    expect(m.get().guests).toHaveLength(7);
    expect(screen.getByRole("status").textContent).toMatch(/נוספו 3 אורחים מהרשימה/);
    fireEvent.click(screen.getByRole("button", { name: /בטלו את ההוספה/ }));
    await waitFor(() => expect(m.get().guests.map(g => g.id)).toEqual(["a", "b", "c", "x"]));
    expect(screen.queryByText(/בטלו את ההוספה/)).toBeNull();
  });

  it("every control in the bar is 44px tall on a touch screen (G-13)", () => {
    const css = readFileSync("src/screens/GuestManagerScreen.module.css", "utf8");
    const coarse = css.match(/@media \(pointer: coarse\) \{\s*\.bulkRsvpBtn,[^}]*\}/);
    expect(coarse?.[0]).toMatch(/min-height:\s*44px/);
    expect(coarse?.[0]).toMatch(/\.bulkSelect/);
    expect(coarse?.[0]).toMatch(/\.bulkDelete/);
  });
});
