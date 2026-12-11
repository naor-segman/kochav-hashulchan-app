// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within, act } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const TableBuilderScreen = (await import("../../screens/TableBuilderScreen.jsx")).default;

/* 192 — the tables screen on a phone (owner: "כל הממשק בטלפון לא כזה נוח"),
   the findings of the audit, each pinned. */

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

const guests = (n) => [...Array(n)].map((_, i) => ({ id: "g" + i, name: "אורח " + i, count: 1, rsvp: "confirmed", side: "bride" }));
const T = (id, name, extra = {}) => ({ id, name, capacity: 10, shape: "round", type: "regular", ...extra });

function Harness({ ev0, onState, toast }) {
  const [ev, setEv] = useState(normalizeEvent(ev0));
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <TableBuilderScreen activeEvent={ev} patchEvent={patchEvent} go={vi.fn()} showToast={toast || vi.fn()} />;
}
const mount = (ev0, toast) => {
  let last = normalizeEvent(ev0);
  render(<Harness ev0={{ id: "e1", name: "x", type: "חתונה", ...ev0 }} onState={s => { last = s; }} toast={toast} />);
  return () => last;
};
const flush = () => act(async () => {});

describe("tray '−' and the venue's reserve (192 T-07)", () => {
  it("takes the ordinary table, not the reserve that was added after it", () => {
    const state = mount({ guests: guests(3), tables: [T("t1", "שולחן 1"), T("r1", "רזרבה 1", { reserve: true })] });
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-10" }));
    expect(state().tables.map(t => t.id)).toEqual(["r1"]);
  });
  it("asks before taking the reserve when it is all that is left", async () => {
    const state = mount({ guests: guests(3), tables: [T("r1", "רזרבה 1", { reserve: true })] });
    fireEvent.click(screen.getByRole("button", { name: "הורידו עגול ל-10" }));
    await flush();
    expect(state().tables).toHaveLength(1);
    expect(screen.getByText(/שולחן הרזרבה של האולם/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הורידו" }));
    await flush();
    expect(state().tables).toEqual([]);
  });
  it("the tray names a long table the way its sheet does (192 T-16)", () => {
    mount({ guests: guests(3), tables: [T("k1", "שולחן 1", { shape: "rect", capacity: 12, type: "knight" })] });
    expect(screen.getByRole("button", { name: "הוסיפו מלבן ל-12" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^שולחן 1, 0 מתוך 12/ }));
    const sheet = screen.getByRole("dialog", { name: "שולחן 1" });
    expect(within(sheet).getByRole("button", { name: "מלבן" }).getAttribute("aria-pressed")).toBe("true");
  });
});
