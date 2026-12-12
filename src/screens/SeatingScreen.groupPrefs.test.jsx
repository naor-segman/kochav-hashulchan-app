// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { render, act } from "../test/dom.js";
import { autoAssign } from "../logic/seating.js";

/* 160 — the run hands the engine the host's group pairs and near/far wishes,
 * with the hall's fixtures. Set on the tables screen, they would otherwise be
 * saved and never used. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const calls = [];
vi.mock("../logic/autoAssignAsync.js", () => ({
  autoAssignAsync: (...args) => { calls.push(args); return Promise.resolve(autoAssign(...args)); },
}));
const SeatingScreen = (await import("./SeatingScreen.jsx")).default;

const many = (p, n, group) => Array.from({ length: n }, (_, i) => ({ id: p + i, name: p + i, rsvp: "confirmed", count: 1, side: "bride", group }));
const ev0 = {
  id: "e1", name: "אירוע", type: "חתונה", date: "2027-06-01",
  guests: [...many("a", 14, "צבא"), ...many("s", 10, "לימודים"), ...many("w", 10, "עבודה")],
  tables: [0, 1, 2, 3].map(i => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 12 })),
  seating: {}, constraints: [], lockedGuests: [], lockedTables: [],
  floorPlan: { tablePositions: {}, elements: [{ id: "f1", kind: "stage", x: 0.5, y: 0.1 }], aspect: 1.5 },
  groupPrefs: { fill: [["צבא", "לימודים"]], place: {} },
};

describe("auto-seating uses the group preferences (160)", () => {
  it("passes the pairs and the fixtures, and the army's 2 complete studies' table", async () => {
    const states = [];
    function Host() {
      const [ev, setEv] = useState(ev0);
      states.push(ev);
      return <SeatingScreen activeEvent={ev} patchEvent={fn => setEv(e => fn(e))} go={() => {}} showToast={() => {}} />;
    }
    render(<MemoryRouter><Host /></MemoryRouter>);
    const runBtn = [...document.querySelectorAll("button")].find(b => /הושבה אוטומטית/.test(b.textContent));
    await act(async () => { runBtn.click(); await new Promise(r => setTimeout(r, 30)); });
    expect(calls).toHaveLength(1);
    expect(calls[0][6]).toMatchObject({ fill: [["לימודים", "צבא"]], fixtures: [{ kind: "stage" }], aspect: 1.5 });
    const seating = states[states.length - 1].seating;
    // The table studies sit at holds all 10 of them and 2 army friends.
    const at = ev0.guests.filter(g => seating[g.id] === seating.s0);
    expect(at.filter(g => g.group === "לימודים")).toHaveLength(10);
    expect(at.filter(g => g.group === "צבא")).toHaveLength(2);
  });
});
