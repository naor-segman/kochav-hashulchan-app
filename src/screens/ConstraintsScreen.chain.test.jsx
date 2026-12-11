// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";
import ConstraintsScreen from "./ConstraintsScreen.jsx";

/* 192 SEAT-07, SEAT-14, AV-12, M-06 — the constraints screen as the audit
 * drove it on a phone. */
const G = (id, name, extra = {}) => ({ id, name, side: "bride", group: "משפחה", ...extra });
const mk = (constraints, guests) => normalizeEvent({ id: "e1", name: "x", type: "חתונה",
  guests: guests || [G("a", "עומר שושן"), G("b", "יעל יוסף"), G("c", "מיכל פרץ")], constraints });

const setup = (ev) => {
  const patchEvent = vi.fn(), showToast = vi.fn();
  const utils = render(<MemoryRouter><ConstraintsScreen activeEvent={ev} patchEvent={patchEvent} go={() => {}} showToast={showToast} /></MemoryRouter>);
  const a = screen.getAllByRole("combobox", { name: "אורח א׳" })[0];
  const b = screen.getAllByRole("combobox", { name: "אורח ב׳" })[0];
  const pick = (input, name) => {
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: name } });
    fireEvent.click(screen.getAllByRole("option", { name: new RegExp(name) })[0]);
  };
  return { ...utils, patchEvent, showToast, a, b, pick };
};

const origScroll = Element.prototype.scrollIntoView;
afterEach(() => {
  vi.restoreAllMocks();
  delete window.matchMedia;
  Element.prototype.scrollIntoView = origScroll;
});
const coarse = (on) => {
  window.matchMedia = q => ({ matches: on && q === "(pointer: coarse)", media: q, addEventListener() {}, removeEventListener() {} });
};

describe("constraints — a chain of 'together' rules", () => {
  it("refuses 'apart' between two guests already bound through a third, naming the chain", () => {
    const ev = mk([
      { id: "c1", type: "together", guestA: "a", guestB: "b" },
      { id: "c2", type: "together", guestA: "b", guestB: "c" },
    ]);
    const { patchEvent, showToast, a, b, pick } = setup(ev);
    fireEvent.click(screen.getByRole("button", { name: /לא יכולים לשבת יחד/ }));
    pick(a, "עומר שושן");
    pick(b, "מיכל פרץ");
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(patchEvent).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalledWith("האילוץ נוסף ✓");
    const alert = screen.getByRole("alert").textContent;
    expect(alert).toMatch(/עומר שושן ומיכל פרץ כבר חייבים לשבת יחד דרך יעל יוסף/);
  });

  it("refuses 'together' that would bind an 'apart' pair through a chain", () => {
    const ev = mk([
      { id: "c1", type: "together", guestA: "a", guestB: "b" },
      { id: "c2", type: "apart", guestA: "a", guestB: "c" },
    ]);
    const { patchEvent, a, b, pick } = setup(ev);
    pick(a, "יעל יוסף");
    pick(b, "מיכל פרץ");
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(patchEvent).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/גם עומר שושן ומיכל פרץ יצטרכו לשבת יחד/);
  });
});

describe("constraints — the list and the refusal line (SEAT-14)", () => {
  it("a removed rule takes the refusal line about it with it", async () => {
    const ev = mk([{ id: "c1", type: "apart", guestA: "a", guestB: "b" }]);
    const { a, b, pick, patchEvent } = setup(ev);
    pick(a, "עומר שושן");
    pick(b, "יעל יוסף");
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(screen.getByRole("alert").textContent).toMatch(/כבר יש אילוץ הפוך/);
    fireEvent.click(screen.getByRole("button", { name: /^הסירו: עומר שושן/ }));
    const ok = await screen.findByRole("button", { name: "הסירו" });
    await act(async () => { fireEvent.click(ok); });
    expect(patchEvent).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says which of two same-named guests a row means", () => {
    const guests = [G("a", "אבי כהן"), G("m1", "מיכל מלכה", { group: "עבודה", phone: "0535020330" }),
                    G("m2", "מיכל מלכה", { side: "groom", group: "שכנים" })];
    render(<MemoryRouter><ConstraintsScreen activeEvent={mk([{ id: "c1", type: "together", guestA: "a", guestB: "m2" }], guests)}
      patchEvent={() => {}} go={() => {}} showToast={() => {}} /></MemoryRouter>);
    const row = screen.getByRole("button", { name: /^הסירו: אבי כהן/ }).closest("div");
    expect(row.textContent).toMatch(/מיכל מלכה.*שכנים/);
    expect(row.textContent).not.toMatch(/עבודה/);
    // A name nobody else has carries no meta.
    expect(row.textContent).not.toMatch(/אבי כהן[^י]*משפחה/);
  });
});

describe("constraints — the pickers", () => {
  it("each label points at its picker's input (AV-12)", () => {
    setup(mk([]));
    for (const name of ["אורח א׳", "אורח ב׳"]) {
      const label = screen.getAllByText(name, { selector: "label" })[0];
      const target = document.getElementById(label.htmlFor);
      expect(target).not.toBeNull();
      expect(target.getAttribute("role")).toBe("combobox");
    }
  });

  it("on a touch screen, focusing a picker brings it to the top of the screen (M-06)", () => {
    coarse(true);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(fn => { fn(0); return 0; });
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    const { a } = setup(mk([]));
    fireEvent.focus(a);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
  });

  it("a mouse does not move the page", () => {
    coarse(false);
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    const { a } = setup(mk([]));
    fireEvent.focus(a);
    expect(spy).not.toHaveBeenCalled();
  });
});
