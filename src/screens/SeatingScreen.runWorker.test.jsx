// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { render, act, waitFor } from "../test/dom.js";
import { autoAssign } from "../logic/seating.js";

/* 192 P-04 (verifier): the run was one 2.4s main-thread task at 4x with
 * 1,000 rows — the button said "מחשב הושבה…" and then nothing answered. It
 * goes through autoAssignAsync (a worker) now; while it is out, the page is
 * live, so the board is inert — a seat chosen meanwhile would be overwritten
 * by the result — and "נקו הכל" / "בטלו" wait. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
let release;
const calls = [];
vi.mock("../logic/autoAssignAsync.js", () => ({
  autoAssignAsync: (...args) => { calls.push(args); return new Promise(r => { release = () => r(autoAssign(...args)); }); },
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const ev0 = {
  id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
  guests: Array.from({ length: 4 }, (_, i) => ({ id: "g" + i, name: "אורח " + i, rsvp: "confirmed", count: 2, side: "bride" })),
  tables: [{ id: "t0", name: "שולחן 1", capacity: 10 }],
  seating: {}, constraints: [], lockedGuests: [], lockedTables: [],
};

describe("the run works off the main thread (P-04)", () => {
  it("the board is inert while the engine is out, and live again with the result", async () => {
    const states = [];
    function Host() {
      const [ev, setEv] = useState(ev0);
      states.push(ev);
      return <SeatingScreen activeEvent={ev} patchEvent={fn => setEv(e => fn(e))} go={() => {}} showToast={() => {}} />;
    }
    render(<MemoryRouter><Host /></MemoryRouter>);
    const runBtn = [...document.querySelectorAll("button")].find(b => /הושבה אוטומטית/.test(b.textContent));
    // Waited for, not slept: the run starts after a paint (requestAnimationFrame
    // + setTimeout), and a fixed 30ms lost that race on a loaded machine.
    await act(async () => { runBtn.click(); });
    await waitFor(() => expect(calls).toHaveLength(1));  // through the worker wrapper
    expect(runBtn.textContent).toMatch(/מחשב הושבה/);
    const waiting = document.querySelector('[data-tour="seating.waiting"]');
    expect(waiting.closest("[inert]")).not.toBeNull();   // the board cannot be edited now
    await act(async () => { release(); });
    await waitFor(() => expect(Object.keys(states[states.length - 1].seating)).toHaveLength(4));
    await waitFor(() => expect(document.querySelector("[inert]")).toBeNull());
  });
});
