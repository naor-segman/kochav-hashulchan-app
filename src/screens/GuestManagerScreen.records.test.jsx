// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";
import GuestManagerScreen from "./GuestManagerScreen.jsx";

/* 30.12 — WORKPLAN 195 decision 27: at 100% of the package a NEW record cannot
 * be added, on the free package too (100). Measured on the rendered screen,
 * signed out (no Supabase in tests): a draft is the free package. Typing at
 * 99 adds the 100th; at 100 the add is shut and the notice says why; a paste
 * bigger than the room adds what fits and says how many were left out. Editing
 * a guest at 100 still works. */

const rows = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: `אורח מספר ${i}`, side: "bride", group: "חברים", count: 1, rsvp: "pending", ...extra }));
const EV = (guests) => ({ id: "e1", name: "החתונה", type: "חתונה", tables: [], seating: {}, constraints: [], tokens: {}, guests });

function mount(ev) {
  let state = ev;
  const patchEvent = vi.fn(fn => { state = typeof fn === "function" ? fn(state) : fn; rerender(tree(state)); });
  const showToast = vi.fn();
  const tree = (e) => <AuthProvider><GuestManagerScreen activeEvent={e} patchEvent={patchEvent} go={vi.fn()} showToast={showToast} /></AuthProvider>;
  const { rerender } = render(tree(ev));
  return { get: () => state, showToast };
}
const notice = () => document.querySelector("[data-records-notice]");
const addButton = () => screen.getByRole("button", { name: "+ הוסיפו אורח" });
const typeGuest = (name) => {
  fireEvent.change(screen.getAllByLabelText(/^שם/)[0], { target: { value: name } });
};
const paste = (text) => {
  fireEvent.click(screen.getByText("להדביק רשימה שכבר יש לכם"));
  fireEvent.change(screen.getByLabelText("הדביקו כאן את רשימת השמות"), { target: { value: text } });
  fireEvent.click(screen.getByText(/בדקו .* לפני ההוספה/));
};

beforeEach(() => localStorage.clear());

describe("the records block on the guest screen (195 decision 27)", () => {
  it("99 of 100: typing adds the 100th; then the add is shut and the block shows, with the chooser", async () => {
    const m = mount(EV(rows(99)));
    expect(notice().getAttribute("data-records-notice")).toBe("95");
    typeGuest("האורח המאה");
    const btn = addButton();
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(m.get().guests).toHaveLength(100));
    expect(notice().getAttribute("data-records-notice")).toBe("100");
    expect(notice().textContent).toContain("הגעתם למספר הרשומות בחבילה");
    expect(notice().textContent).toContain("כדי להוסיף עוד — מגדילים את החבילה");
    // On this screen it does not close: it is why the add is shut.
    expect(screen.queryByRole("button", { name: "סגירת ההתראה" })).toBeNull();
    expect([...document.querySelectorAll("[data-step]")].map(b => b.getAttribute("data-step"))).toEqual(["150", "200", "300", "400"]);
    typeGuest("עוד אחד");
    expect(addButton().disabled).toBe(true);
    expect(addButton().getAttribute("title")).toBe("הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה");
  });

  it("the declined count: 98 coming + 2 declined is full", () => {
    mount(EV([...rows(98), ...rows(2, { rsvp: "declined" }).map(g => ({ ...g, id: "d" + g.id }))]));
    expect(notice().getAttribute("data-records-notice")).toBe("100");
  });

  it("a paste of 5 with room for 2: the first 2 go in, and the toast says 3 were left out", async () => {
    const m = mount(EV(rows(98)));
    paste("אבי אבן\nנוי בר\nשי גל\nדן רז\nליה טל");
    expect(document.body.textContent).toContain("יש מקום לעוד 2 רשומות בחבילה, ולכן ייכנסו רק 2 הראשונות");
    fireEvent.click(screen.getByText(/הוסיפו 5 אורחים/));
    await waitFor(() => expect(m.get().guests).toHaveLength(100));
    expect(m.get().guests.slice(98).map(g => g.name)).toEqual(["אבי אבן", "נוי בר"]);
    const [text, level] = m.showToast.mock.calls.at(-1);
    expect(text).toMatch(/3 לא נוספו — הגעתם למספר הרשומות בחבילה/);
    expect(level).toBe("warn");
  });

  it("at 100: a paste is refused before the review, with the block's words", () => {
    const m = mount(EV(rows(100)));
    paste("אבי אבן\nנוי בר");
    expect(m.showToast).toHaveBeenLastCalledWith("הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה", "err");
    expect(m.get().guests).toHaveLength(100);
  });

  it("at 100: editing a guest still saves", async () => {
    const m = mount(EV(rows(100)));
    fireEvent.click(document.querySelector("[data-gid='g7'] [data-act='edit']"));
    const names = screen.getAllByLabelText(/^שם/);
    fireEvent.change(names[names.length - 1], { target: { value: "שם מתוקן" } });
    fireEvent.click(screen.getByRole("button", { name: /שמרו/ }));
    await waitFor(() => expect(m.get().guests.find(g => g.id === "g7").name).toBe("שם מתוקן"));
    expect(m.get().guests).toHaveLength(100);
  });
});
