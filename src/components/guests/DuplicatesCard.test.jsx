// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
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
