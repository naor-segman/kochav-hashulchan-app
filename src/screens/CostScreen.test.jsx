// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* The budget screen's guest count, measured on the rendered DOM.
 *
 * WHAT WENT WRONG. `totalGuests` summed `count` over EVERY guest row, including
 * the ones who had said no. It was the only guest aggregate on the screen that
 * did: the three right below it filter `rsvp !== "declined"`, and so do the
 * seating screen, the entrance counter, the name-tag printer, the analytics and
 * the Excel export.
 *
 * Three numbers on the screen came out of it, and the third is the one that costs
 * money: "מספר אורחים", "עלות לאורח", and the catering hint — "קייטרינג = N
 * אורחים × ₪X לאורח" — which is a figure a host reads out to a caterer. A
 * declined family of six inflated it by six covers.
 *
 * It is measured here and not asserted from the function because the function is
 * a `useMemo` inside the component, and because the failure is what the host
 * READS, not what the reducer returns.
 */

// Supabase is absent locally (no .env), so the gift read on mount resolves to
// nothing. Mocked anyway so the test never depends on that being true.
vi.mock("../utils/publicTokens.js", () => ({
  fetchEventGifts: () => Promise.resolve([]),
  setGiftHidden:   () => Promise.resolve(),
}));

const CostScreen = (await import("./CostScreen.jsx")).default;

/** 100 attending people in 25 rows, plus a family of six who declined. */
const ev = {
  id: "e1",
  type: "חתונה",
  guests: [
    ...Array.from({ length: 25 }, (_, i) => ({ id: `g${i}`, name: `א${i}`, count: 4, rsvp: "yes" })),
    { id: "no1", name: "משפחה שלא באה", count: 6, rsvp: "declined" },
  ],
  tables: [],
  // ₪20,000 actual, all of it catering, so both per-guest figures are exact.
  costs: { categories: [{ id: "c1", name: "קייטרינג", budget: "20000", actual: "20000" }] },
};

const renderScreen = () =>
  render(<CostScreen activeEvent={ev} patchEvent={() => {}} showToast={() => {}} />);

describe("CostScreen — a guest who said no is not a cover", () => {
  it("counts 100 attending people, not 106", () => {
    renderScreen();
    // The stat is rendered with he-IL grouping, so the string is what to look for.
    expect(screen.getByText("מספר אורחים")).toBeInTheDocument();
    const stat = screen.getByText("מספר אורחים").previousSibling;
    expect(stat.textContent.replace(/[^\d]/g, "")).toBe("100");
  });

  it("divides the cost by the people who are coming", () => {
    renderScreen();
    // ₪20,000 / 100 = ₪200. Over 106 it would have read ₪189.
    const stat = screen.getByText("עלות לאורח").previousSibling;
    expect(stat.textContent).toContain("200");
    expect(stat.textContent).not.toContain("189");
  });

  it("quotes the caterer the number of covers they will serve", () => {
    renderScreen();
    const hint = screen.getByText(/קייטרינג =/);
    expect(hint.textContent).toContain("100");
    expect(hint.textContent).not.toContain("106");
    // Words, not "₪200/אורח" (104): a slash between a number and a word is
    // left to the bidi order. Under "עלות לאורח" the number stands alone.
    expect(hint.textContent).toBe("קייטרינג = 100 אורחים × ₪200 לאורח");
    expect(screen.getByText("עלות לאורח").previousSibling.textContent).toBe("₪200");
  });
});

describe("CostScreen — says which unit it is counting (107)", () => {
  it("the gift-estimate line counts RECORDS and says so", () => {
    renderScreen();
    // 25 attending rows = 100 people. The door screen's "מתוך N אורחים" is
    // people, so this line must not say "אורחים" for rows.
    expect(screen.getByText(/מתוך 25 רשומות/)).toBeInTheDocument();
    expect(screen.queryByText(/מתוך 25 אורחים/)).toBeNull();
  });
});

describe("CostScreen — a budget updated elsewhere while the screen is open (107)", () => {
  it("shows the incoming budget, and the next edit builds on it — not on the stale copy", async () => {
    const { fireEvent } = await import("../test/dom.js");
    const patchEvent = vi.fn();
    const v1 = { ...ev, costs: { categories: [{ id: "c1", name: "קייטרינג", budget: "20000", actual: "" }] } };
    const { rerender } = render(<CostScreen activeEvent={v1} patchEvent={patchEvent} showToast={() => {}} />);
    // The other device added a DJ; hydration hands this screen the new budget.
    const v2 = { ...ev, costs: { categories: [...v1.costs.categories, { id: "c2", name: "DJ", budget: "6000", actual: "" }] } };
    rerender(<CostScreen activeEvent={v2} patchEvent={patchEvent} showToast={() => {}} />);
    expect(screen.getByDisplayValue("DJ")).toBeInTheDocument();
    // Now the host types — the write must still contain the DJ.
    fireEvent.change(screen.getByDisplayValue("20000"), { target: { value: "21000" } });
    const written = patchEvent.mock.calls.at(-1)[0].costs.categories;
    expect(written.map(c => c.id)).toEqual(["c1", "c2"]);
    expect(written[0].budget).toBe("21000");
  });
});

describe("CostScreen — the cloud's copy of the SAME budget is not an update (29.9 review)", () => {
  it("keys in a different order (jsonb reorders them) are not adopted and written back", () => {
    const patchEvent = vi.fn();
    const base = { type: "חתונה", guests: [], tables: [], seating: {} };
    const v1 = { ...base, id: "e1", costs: { categories: [{ id: "c1", name: "קייטרינג", budget: "20000", actual: "" }] } };
    const { rerender } = render(<CostScreen activeEvent={v1} patchEvent={patchEvent} showToast={() => {}} />);
    patchEvent.mockClear();
    const v2 = { ...v1, costs: { categories: [{ id: "c1", name: "קייטרינג", actual: "", budget: "20000" }] } };
    rerender(<CostScreen activeEvent={v2} patchEvent={patchEvent} showToast={() => {}} />);
    expect(patchEvent).not.toHaveBeenCalled();
  });
});

// Fourth review 30.9: a budgeted category with nothing spent read "−₪45,000"
// in green — a saving that has not happened — and the total summed it.
describe("CostScreen — no saving is shown for money not yet spent", () => {
  it("shows the difference only for categories with spending", () => {
    const e = { ...ev, costs: { categories: [
      { id: "c1", name: "קייטרינג", budget: "45000", actual: "" },
      { id: "c2", name: "אולם",     budget: "30000", actual: "32000" },
    ] } };
    const { container } = render(<CostScreen activeEvent={e} patchEvent={() => {}} showToast={() => {}} />);
    const txt = container.textContent;
    expect(txt).not.toContain("45,000−");
    expect(txt).not.toMatch(/−₪45,000|−₪43,000/);
    expect(txt).toContain("+₪2,000");          // the hall, over by 2,000 — row and total
  });
});

describe("CostScreen — part paid is remaining, not a saving (fifth review)", () => {
  it("₪4,000 of ₪10,000 reads 'נותר ₪6,000', not a green −₪6,000", () => {
    const e = { ...ev, costs: { categories: [{ id: "c1", name: "צילום", budget: "10000", actual: "4000" }] } };
    const { container } = render(<CostScreen activeEvent={e} patchEvent={() => {}} showToast={() => {}} />);
    expect(container.textContent).toContain("נותר ₪6,000");
    expect(container.textContent).not.toMatch(/−₪6,000/);
  });
});

/* The quick per-guest gift estimate REPLACES what the host typed for a
 * specific guest. Owner, 3.10: ask first. */
describe("CostScreen — the quick gift estimate asks before replacing", () => {
  const withEst = (est) => ({
    ...ev, guests: [
      { id: "a", name: "דנה", count: 2, rsvp: "confirmed", estGift: est },
      { id: "b", name: "יוסי", count: 1, rsvp: "confirmed" },
    ],
  });
  const fill = async (evt, amount) => {
    const patchEvent = vi.fn();
    render(<CostScreen activeEvent={evt} patchEvent={patchEvent} showToast={() => {}} />);
    fireEvent.change(document.getElementById("bulk-gift"), { target: { value: String(amount) } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "החילו על כל הרשומות" })); });
    return patchEvent;
  };

  it("asks when a guest has an estimate of their own, and changes nothing on cancel", async () => {
    const patchEvent = await fill(withEst(1500), 400);
    expect(screen.getByText(/כבר הזנתם סכום משוער משלהם/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "ביטול" })); });
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("replaces them all once the host agrees", async () => {
    const patchEvent = await fill(withEst(1500), 400);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "החליפו את כולם" })); });
    const next = patchEvent.mock.calls[0][0](withEst(1500));
    expect(next.guests.map(g => g.estGift)).toEqual([800, 400]);
  });

  it("does not ask when nothing different would be overwritten", async () => {
    const patchEvent = await fill(withEst(undefined), 400);
    expect(screen.queryByText(/כבר הזנתם סכום משוער משלהם/)).toBeNull();
    expect(patchEvent).toHaveBeenCalledTimes(1);
  });
});

/* 192 DP-01 / AV-04: one tap on a row's ✕ deleted the category and its
 * amounts for good. A row that holds money now asks first; an empty row still
 * goes at once, and focus lands on the next row instead of <body>. */
describe("CostScreen — removing a category that holds money asks first (192 DP-01, AV-04)", () => {
  const withRows = () => ({ ...ev, costs: { categories: [
    { id: "c1", name: "אולם",     budget: "40000", actual: "12000" },
    { id: "c2", name: "קייטרינג", budget: "90000", actual: "" },
    { id: "c3", name: "ריק",      budget: "",      actual: "" },
  ] } });

  it("names the category on the button", () => {
    render(<CostScreen activeEvent={withRows()} patchEvent={() => {}} showToast={() => {}} />);
    expect(screen.getByRole("button", { name: "הסירו את אולם" })).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "הסירו" })).toHaveLength(0);
  });

  it("asks, and keeps the row and its amounts on cancel", async () => {
    const patchEvent = vi.fn();
    render(<CostScreen activeEvent={withRows()} patchEvent={patchEvent} showToast={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "הסירו את אולם" })); });
    expect(screen.getByText(/למחוק את "אולם"\?/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "ביטול" })); });
    expect(screen.getByDisplayValue("אולם")).toBeInTheDocument();
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("removes it once the host agrees", async () => {
    const patchEvent = vi.fn();
    render(<CostScreen activeEvent={withRows()} patchEvent={patchEvent} showToast={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "הסירו את אולם" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "מחקו" })); });
    const written = patchEvent.mock.calls.at(-1)[0].costs.categories;
    expect(written.map(c => c.id)).toEqual(["c2", "c3"]);
  });

  it("an empty row goes without asking, and focus moves to the next row", async () => {
    const patchEvent = vi.fn();
    const e = { ...ev, costs: { categories: [
      { id: "c1", name: "ריק", budget: "", actual: "" },
      { id: "c2", name: "שני", budget: "", actual: "" },
    ] } };
    render(<CostScreen activeEvent={e} patchEvent={patchEvent} showToast={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "הסירו את ריק" })); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(patchEvent.mock.calls.at(-1)[0].costs.categories.map(c => c.id)).toEqual(["c2"]);
    // The next row's ✕, not its name field: a text field focused after a tap
    // raises the phone's keyboard over the table (192, verifier).
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "הסירו את שני" }));
    expect(document.activeElement.tagName).not.toBe("INPUT");
  });
});

/* 192 DP-17 / G4-05: "-500" was stored and subtracted from the totals. */
describe("CostScreen — an amount is never negative (192 DP-17, G4-05)", () => {
  it("a typed minus is stored as 0 and the totals do not drop", () => {
    const patchEvent = vi.fn();
    const e = { ...ev, costs: { categories: [
      { id: "c1", name: "אולם",   budget: "1000", actual: "1000" },
      { id: "c2", name: "מוזיקה", budget: "",     actual: "" },
    ] } };
    render(<CostScreen activeEvent={e} patchEvent={patchEvent} showToast={() => {}} />);
    fireEvent.change(screen.getByLabelText("תקציב — מוזיקה"), { target: { value: "-500" } });
    expect(patchEvent.mock.calls.at(-1)[0].costs.categories[1].budget).toBe("0");
    const stat = screen.getByText("תקציב מתוכנן").previousSibling;
    expect(stat.textContent).toContain("1,000");
  });

  it("a negative already stored is not subtracted from the totals", () => {
    const e = { ...ev, costs: { categories: [
      { id: "c1", name: "אולם",     budget: "-5",   actual: "-5" },
      { id: "c2", name: "קייטרינג", budget: "1000", actual: "1000" },
    ] } };
    render(<CostScreen activeEvent={e} patchEvent={() => {}} showToast={() => {}} />);
    expect(screen.getByText("תקציב מתוכנן").previousSibling.textContent).toContain("1,000");
    expect(screen.getByText("תקציב מתוכנן").previousSibling.textContent).not.toContain("995");
  });
});

/* 192 DP-16: on a phone the totals row read as two bare numbers. */
describe("CostScreen — the totals row says which number is which (192 DP-16)", () => {
  it("labels the totals' budget, actual and difference cells", () => {
    const { container } = render(<CostScreen activeEvent={ev} patchEvent={() => {}} showToast={() => {}} />);
    const totals = screen.getByText("סה״כ").closest("div").parentElement;
    const labels = [...totals.querySelectorAll("[data-label]")].map(n => n.dataset.label);
    expect(labels).toEqual(["תקציב", "בפועל", "הפרש"]);
    expect(container).toBeTruthy();
  });
});

/* 192 DP-19: "צפי נטו −₪40,000" and "לפי ההערכה, חסרים" with no estimate. */
describe("CostScreen — no net verdict without a gift estimate (192 DP-19)", () => {
  it("shows '—' and asks for an estimate instead of a deficit", () => {
    const e = { ...ev, costs: { categories: [{ id: "c1", name: "אולם", budget: "40000", actual: "" }] } };
    const { container } = render(<CostScreen activeEvent={e} patchEvent={() => {}} showToast={() => {}} />);
    const net = screen.getByText("צפי נטו (צפוי − מתוכנן)").previousSibling;
    expect(net.textContent).toBe("—");
    expect(container.textContent).not.toContain("לפי ההערכה, חסרים");
    expect(container.textContent).toContain("הזינו מתנה משוערת");
  });

  it("still nets once there is an estimate", () => {
    const e = { ...ev,
      guests: [{ id: "a", name: "דנה", count: 2, rsvp: "yes", estGift: 1000 }],
      costs: { categories: [{ id: "c1", name: "אולם", budget: "4000", actual: "" }] } };
    const { container } = render(<CostScreen activeEvent={e} patchEvent={() => {}} showToast={() => {}} />);
    expect(screen.getByText("צפי נטו (צפוי − מתוכנן)").previousSibling.textContent).toBe("−₪3,000");
    expect(container.textContent).toContain("לפי ההערכה, חסרים ₪3,000");
  });
});
