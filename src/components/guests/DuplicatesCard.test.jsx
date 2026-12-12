// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";

afterEach(cleanup);
import { useState } from "react";
import DuplicatesCard from "./DuplicatesCard.jsx";

/* Owner 11.12 — the possible-duplicates card above the guest list. */
const guests = [
  { id: "a", name: "רוחמה לוי", phone: "", count: 1, side: "bride", group: "משפחה", rsvp: "pending" },
  { id: "b", name: "רוחמה לוי", phone: "050-1111111", count: 2, companions: ["אבי לוי"], side: "bride", group: "משפחה", rsvp: "confirmed" },
  { id: "c", name: "דנה כהן", phone: "052-2222222", count: 1, side: "groom", group: "חברים", rsvp: "pending" },
  { id: "d", name: "יוסי כהן", phone: "052-2222222", count: 1, side: "groom", group: "חברים", rsvp: "pending" },
];
function Harness({ onState }) {
  const [ev, setEv] = useState({ id: "e", guests, seating: {}, constraints: [], lockedGuests: [], dismissedDuplicates: [] });
  const patchEvent = (fn) => setEv(e => { const n = typeof fn === "function" ? fn(e) : { ...e, ...fn }; onState(n); return n; });
  return <DuplicatesCard ev={ev} patchEvent={patchEvent} sideLabel={s => (s === "bride" ? "צד דנה" : "צד יוסי")} confirm={async () => true} />;
}

describe("DuplicatesCard", () => {
  it("lists each pair with why; 'two different people' removes it for good; merge makes one guest", async () => {
    let last = null;
    render(<Harness onState={s => { last = s; }} />);
    expect(screen.getByText(/ייתכן שיש כפילויות ברשימה \(2\)/)).toBeTruthy();
    // Folded is not drawn (192, P-05): the pairs appear when the card opens.
    expect(screen.queryByText("אותו שם")).toBeNull();
    await act(async () => { fireEvent.click(screen.getByText(/ייתכן שיש כפילויות ברשימה/)); });
    expect(screen.getByText("אותו שם")).toBeTruthy();
    expect(screen.getByText("אותו טלפון")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "שני אנשים שונים" })[1]);
    expect(last.dismissedDuplicates).toEqual(["c|d"]);
    expect(screen.getByText(/ייתכן שיש כפילויות ברשימה \(1\)/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "לאחד לאורח אחד" })); });
    expect(last.guests.map(g => g.id)).toEqual(["a", "c", "d"]);
    expect(last.guests[0]).toMatchObject({ phone: "050-1111111", count: 2, rsvp: "confirmed" });
    expect(screen.queryByText(/ייתכן שיש כפילויות/)).toBeNull();
  });
});

/* 192 — P-05. 1,000 guests: the folded card drew all 692 pairs (9,255
 * elements) and redrew them on every keystroke in the screen. */
describe("DuplicatesCard — what it costs (192)", () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ id: "g" + i, name: "אורח " + Math.floor(i / 2) + " משפחה", phone: "", count: 1, side: "bride", group: "משפחה" }));
  const ev = { id: "e", guests: many, dismissedDuplicates: [] };

  it("draws no pair while folded, and 30 at a time when open", async () => {
    const { container } = render(<DuplicatesCard ev={ev} patchEvent={() => {}} sideLabel={() => "צד"} confirm={async () => true} />);
    expect(screen.getByText(/\(60\)/)).toBeTruthy();
    expect(container.querySelectorAll("li")).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByText(/ייתכן שיש כפילויות/)); });
    expect(container.querySelectorAll("li")).toHaveLength(30);
    fireEvent.click(screen.getByRole("button", { name: /הציגו עוד 30/ }));
    expect(container.querySelectorAll("li")).toHaveLength(60);
  });

  it("does not render again when its props are the same", () => {
    let renders = 0;
    const sideLabel = () => { renders++; return "צד"; };
    const patchEvent = () => {};
    const confirm = async () => true;
    const few = { id: "e", guests: many.slice(0, 4), dismissedDuplicates: [] };
    const { rerender } = render(<DuplicatesCard ev={few} patchEvent={patchEvent} sideLabel={sideLabel} confirm={confirm} />);
    fireEvent.click(screen.getByText(/ייתכן שיש כפילויות/));
    const after = renders;
    expect(after).toBeGreaterThan(0);
    rerender(<DuplicatesCard ev={few} patchEvent={patchEvent} sideLabel={sideLabel} confirm={confirm} />);
    expect(renders).toBe(after);
  });
});
