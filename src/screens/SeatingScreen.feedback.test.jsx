// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { render, act, fireEvent } from "../test/dom.js";

/* 192 SEAT-10 / SEAT-11: what the seating screen says when a guest is seated
 * or moved through a picker, and what a lock protects. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const G = (id, name) => ({ id, name, count: 1, side: "bride", group: "משפחה", rsvp: "confirmed" });
const base = (over = {}) => ({
  id: "e1", name: "x", type: "חתונה",
  guests: [G("a", "דנה חדד"), G("b", "אורי לוי"), G("c", "מאיה עמר"), G("d", "רון כהן")],
  tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }, { id: "t2", name: "שולחן 2", capacity: 10 }],
  seating: { a: "t1", c: "t1" }, constraints: [], lockedGuests: [], lockedTables: [], ...over,
});
function mount(initial) {
  const showToast = vi.fn();
  let latest = initial;
  function Host() {
    const [ev, setEv] = useState(initial);
    latest = ev;
    return <SeatingScreen activeEvent={ev} patchEvent={fn => setEv(e => fn(e))} go={() => {}} showToast={showToast} />;
  }
  const utils = render(<MemoryRouter><Host /></MemoryRouter>);
  const said = () => showToast.mock.calls.map(c => c[0]);
  return { ...utils, said, ev: () => latest };
}
// Focus first, in its own act: the picker builds its table list on focus
// (192 P-01), as a press does in a browser before the list opens.
const choose = async (sel, value) => {
  await act(async () => { fireEvent.focus(sel); });
  await act(async () => { fireEvent.change(sel, { target: { value } }); });
};
const open = (container, name) => act(() => { container.querySelector(`button[aria-label="פתחו את ${name}"]`).click(); });
const button = (re, root = document.body) => [...root.querySelectorAll("button")].find(b => re.test(b.textContent) || re.test(b.title || ""));
const dialog = () => document.querySelector('[role="alertdialog"]');

describe("pickers say what they did (SEAT-11)", () => {
  it("seating from the waiting list", async () => {
    const { container, said, ev } = mount(base());
    await choose(container.querySelector('select[aria-label="שבצו את אורי לוי לשולחן"]'), "t2");
    expect(ev().seating.b).toBe("t2");
    expect(said()).toContain("אורי לוי שובצ/ה בשולחן 2");
  });

  it("moving, adding and removing inside a table card", async () => {
    const { container, said } = mount(base());
    open(container, "שולחן 1");
    await choose(container.querySelector('select[aria-label="השולחן של דנה חדד"]'), "t2");
    expect(said()).toContain("דנה חדד עבר/ה לשולחן 2");
    await choose(container.querySelector('select[aria-label="השולחן של מאיה עמר"]'), "__remove__");
    expect(said()).toContain("מאיה עמר חזר/ה לרשימת הממתינים");
    await choose(container.querySelector('select[aria-label="הוסיפו אורח לשולחן 1"]'), "d");
    expect(said()).toContain("רון כהן שובצ/ה בשולחן 1");
  });
});

describe("a lock protects (SEAT-10)", () => {
  it("'פנו שולחן' on a locked table asks first; no empties nothing", async () => {
    const { container, ev } = mount(base({ lockedTables: ["t1"] }));
    open(container, "שולחן 1");
    await act(async () => { button(/פנו שולחן/, container).click(); });
    expect(dialog().textContent).toMatch(/שולחן 1 נעול/);
    await act(async () => { button(/^ביטול$|^חזרה$|^לא/, dialog()).click(); });
    expect(ev().seating).toEqual({ a: "t1", c: "t1" });
    await act(async () => { button(/פנו שולחן/, container).click(); });
    await act(async () => { button(/^פנו בכל זאת$/, dialog()).click(); });
    expect(ev().seating).toEqual({});
  });

  it("an unlocked table empties in one tap, as before", async () => {
    const { container, ev } = mount(base());
    open(container, "שולחן 1");
    await act(async () => { button(/פנו שולחן/, container).click(); });
    expect(dialog()).toBeNull();
    expect(ev().seating).toEqual({});
  });

  it("a locked guest's own remove asks first", async () => {
    const { container, ev } = mount(base({ lockedGuests: ["a"] }));
    open(container, "שולחן 1");
    const row = container.querySelector('select[aria-label="השולחן של דנה חדד"]').closest('[class*="tGuestRow"]');
    await act(async () => { button(/החזירו לרשימת הממתינים|הסירו/, row).click(); });
    expect(dialog().textContent).toMatch(/דנה חדד נעול\/ה במקום/);
    expect(ev().seating.a).toBe("t1");
  });

  it("locking and unlocking say so", async () => {
    const { container, said } = mount(base());
    open(container, "שולחן 1");
    await act(async () => { button(/נעלו שולחן/, container).click(); });
    expect(said()).toContain("שולחן 1 ננעל — חישוב מחדש לא יזיז את היושבים בו");
    await act(async () => { button(/שולחן נעול/, container).click(); });
    expect(said()).toContain("הנעילה של שולחן 1 בוטלה");
  });
});
