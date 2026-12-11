// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within, act } from "../test/dom.js";
import VendorsScreen from "./VendorsScreen.jsx";

/**
 * Suppliers are one list shown in two tabs (167): "הצעות מחיר" holds what is
 * still open, "ספקים סגורים" what is booked.
 *
 * The status tests come from 3.10: a status chosen in the edit form used to be
 * dropped on save, and an earlier fix for THAT had reverted a close pressed on
 * the row while the editor was open. Both are pinned, in the quotes tab where
 * the status select now lives.
 */

const V = (id, o = {}) => ({ id, name: id, category: "photographer", status: "quoted", contact: "", phone: "",
                              price: "", paid: "", payment: "none", note: "", ...o });

function Harness({ view, vendors, onState }) {
  const [ev, setEv] = useState({ id: "e1", vendors });
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <VendorsScreen view={view} activeEvent={ev} patchEvent={patchEvent} showToast={vi.fn()} />;
}

const mount = (view, vendors) => {
  let last = { vendors };
  render(<Harness view={view} vendors={vendors} onState={s => { last = s; }} />);
  return () => last.vendors;
};
const byId = (list, id) => list.find(v => v.id === id);
const flush = () => act(async () => {});

describe("VendorsScreen — editing a status (quotes tab)", () => {
  it("a status chosen in the edit form is saved", () => {
    const state = mount("quotes", [V("צלם", { status: "lead" })]);
    fireEvent.click(screen.getByRole("button", { name: "עריכת צלם" }));
    fireEvent.change(screen.getByLabelText("מה המצב"), { target: { value: "quoted" } });
    fireEvent.click(screen.getByRole("button", { name: /שמרו/ }));
    expect(state()[0].status).toBe("quoted");
  });

  it("a close pressed on the row while editing is not reverted by saving", async () => {
    const state = mount("quotes", [V("צלם", { status: "lead" })]);
    fireEvent.click(screen.getByRole("button", { name: "עריכת צלם" }));
    fireEvent.click(screen.getByRole("button", { name: /סגרנו/ }));
    await flush();
    fireEvent.change(screen.getByLabelText(/שם/), { target: { value: "צלם אירועים" } });
    fireEvent.click(screen.getByRole("button", { name: /שמרו/ }));
    expect(state()[0]).toMatchObject({ name: "צלם אירועים", status: "booked" });
  });
});

describe("VendorsScreen — הצעות מחיר (167)", () => {
  it("groups the open offers by category, cheapest first, and marks the cheapest", () => {
    mount("quotes", [
      V("a", { price: "9000" }), V("b", { price: "7000" }), V("c"),
      V("dj", { category: "music", price: "4000" }),
      V("closed", { status: "booked", price: "1" }), V("no", { status: "declined", price: "2" }),
    ]);
    const photo = screen.getByRole("region", { name: "צילום" });
    const names = [...photo.querySelectorAll('[class*="name"]')].map(n => n.textContent);
    expect(names).toEqual(["b", "a", "c"]);               // no price goes last
    expect(within(photo).getAllByText("הכי משתלמת")).toHaveLength(1);
    // One priced offer is nothing to compare — no tag.
    expect(within(screen.getByRole("region", { name: "מוזיקה / DJ" })).queryByText("הכי משתלמת")).toBeNull();
    // Booked and declined are not open offers.
    expect(screen.queryByText("closed")).toBeNull();
    expect(screen.queryByText("no")).toBeNull();          // folded until opened
  });

  it("סגרנו with rivals asks, and yes marks the rivals declined", async () => {
    const state = mount("quotes", [V("a", { price: "9000" }), V("b", { price: "7000" }), V("dj", { category: "music" })]);
    fireEvent.click(within(screen.getByRole("region", { name: "צילום" })).getAllByRole("button", { name: /סגרנו/ })[0]);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "כן, סמנו" }));
    await flush();
    expect(byId(state(), "b").status).toBe("booked");
    expect(byId(state(), "a").status).toBe("declined");
    expect(byId(state(), "dj").status).toBe("quoted");   // another category is untouched
  });

  it("סגרנו — keeping the rivals open leaves them as they were", async () => {
    const state = mount("quotes", [V("a", { price: "9000" }), V("b", { price: "7000" })]);
    fireEvent.click(screen.getAllByRole("button", { name: /סגרנו/ })[0]);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "השאירו פתוחות" }));
    await flush();
    expect(byId(state(), "b").status).toBe("booked");
    expect(byId(state(), "a").status).toBe("quoted");
  });

  it("לא ממשיכים folds the offer away, and it can be brought back", () => {
    const state = mount("quotes", [V("a", { price: "9000" })]);
    fireEvent.click(screen.getByRole("button", { name: "לא ממשיכים" }));
    expect(byId(state(), "a").status).toBe("declined");
    fireEvent.click(screen.getByRole("button", { name: /לא ממשיכים \(1\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "החזירו להצעות" }));
    expect(byId(state(), "a").status).toBe("quoted");
  });

  it("a new offer is 'quoted' and its form has no payment fields", () => {
    const state = mount("quotes", []);
    fireEvent.click(screen.getByRole("button", { name: /הצעה חדשה/ }));
    expect(screen.queryByLabelText(/שולם עד כה/)).toBeNull();
    expect(screen.getByLabelText(/המחיר בהצעה/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/שם/), { target: { value: "צלמת" } });
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state()[0]).toMatchObject({ name: "צלמת", status: "quoted" });
  });
});

describe("VendorsScreen — ספקים סגורים (167)", () => {
  it("shows only booked, and its totals count only booked", () => {
    mount("booked", [
      V("hall", { category: "venue", status: "booked", price: "40000", paid: "5000", payment: "deposit" }),
      V("open", { price: "9000" }),
    ]);
    expect(screen.getByText("hall")).toBeTruthy();
    expect(screen.queryByText("open")).toBeNull();
    // ₪40,000 committed — the ₪9,000 open quote used to be summed in.
    expect(screen.getByText("סה\"כ סגור").previousSibling.textContent).toBe("₪40,000");
    expect(screen.getByText("נותר לשלם").previousSibling.textContent).toBe("₪35,000");
  });

  it("החזירו להצעות reopens a closed supplier", () => {
    const state = mount("booked", [V("hall", { status: "booked" })]);
    fireEvent.click(screen.getByRole("button", { name: "החזירו להצעות" }));
    expect(state()[0].status).toBe("quoted");
  });

  it("a supplier added here is booked, with the payment fields", () => {
    const state = mount("booked", []);
    fireEvent.click(screen.getByRole("button", { name: /ספק שסגרתם/ }));
    expect(screen.queryByLabelText("מה המצב")).toBeNull();
    fireEvent.change(screen.getByLabelText(/שם/), { target: { value: "אולם" } });
    fireEvent.change(screen.getByLabelText(/שולם עד כה/), { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו" }));
    expect(state()[0]).toMatchObject({ name: "אולם", status: "booked", paid: "1000" });
  });
});

describe("VendorsScreen — \"אחר\" with the host's own word (168)", () => {
  it("the box appears only under אחר, and the word is saved and shown on the row", () => {
    const state = mount("booked", [V("צלם", { status: "booked" })]);
    fireEvent.click(screen.getByRole("button", { name: "עריכת צלם" }));
    expect(screen.queryByLabelText("סוג הספק (אחר)")).toBeNull();
    fireEvent.change(screen.getByLabelText("קטגוריה"), { target: { value: "other" } });
    fireEvent.change(screen.getByLabelText("סוג הספק (אחר)"), { target: { value: "  קונדיטוריה " } });
    fireEvent.click(screen.getByRole("button", { name: /שמרו/ }));
    expect(state()[0]).toMatchObject({ category: "other", categoryText: "קונדיטוריה" });
    expect(screen.getByText("קונדיטוריה")).toBeTruthy();
  });

  it("switching back to a listed category drops the word", () => {
    const state = mount("booked", [V("צלם", { status: "booked" })]);
    fireEvent.click(screen.getByRole("button", { name: "עריכת צלם" }));
    fireEvent.change(screen.getByLabelText("קטגוריה"), { target: { value: "other" } });
    fireEvent.change(screen.getByLabelText("סוג הספק (אחר)"), { target: { value: "מגנטים" } });
    fireEvent.change(screen.getByLabelText("קטגוריה"), { target: { value: "music" } });
    fireEvent.click(screen.getByRole("button", { name: /שמרו/ }));
    expect(state()[0]).toMatchObject({ category: "music", categoryText: "" });
  });
});

/* 192 DP-06: the same on suppliers — the second ✎ re-filled an off-screen form. */
describe("VendorsScreen — every ✎ brings the form into view (192 DP-06)", () => {
  it("the second edit scrolls the form into view and focuses the name", () => {
    const scrolled = [];
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this); };
    try {
      mount("quotes", [V("ספק 1"), V("ספק 3")]);
      fireEvent.click(screen.getByRole("button", { name: "עריכת ספק 1" }));
      const before = scrolled.length;
      fireEvent.click(screen.getByRole("button", { name: "עריכת ספק 3" }));
      expect(scrolled.length).toBe(before + 1);
      const name = screen.getByDisplayValue("ספק 3");
      expect(scrolled.at(-1).contains(name)).toBe(true);
      expect(document.activeElement).toBe(name);
    } finally {
      Element.prototype.scrollIntoView = orig;
    }
  });
});

/* 192 DP-15 / M-18: the phone field opened the Hebrew keyboard. */
describe("VendorsScreen — the phone field opens the dial pad (192 DP-15, M-18)", () => {
  it("type=tel, inputmode=tel, LTR", () => {
    mount("quotes", []);
    fireEvent.click(screen.getByRole("button", { name: /הצעה חדשה/ }));
    const phone = screen.getByPlaceholderText("052-1234567");
    expect(phone).toHaveAttribute("type", "tel");
    expect(phone).toHaveAttribute("inputmode", "tel");
    expect(phone).toHaveAttribute("dir", "ltr");
  });
});
