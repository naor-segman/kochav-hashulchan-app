// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";
import EntranceScreen from "./EntranceScreen.jsx";

/* 30.12 — WORKPLAN 195 decision 27: a walk-in at the door is a NEW record, so
 * it is blocked once the package is full (the server would refuse the save).
 * Signed out (no Supabase in tests), a draft is the free package — 100. */

const guests = (n) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: `אורח ${i}`, count: 1, rsvp: "confirmed", side: "bride" }));
const mount = (n) => {
  localStorage.setItem("kochav_tour_v1", JSON.stringify({ entrance: 1 }));
  const EV = { id: "e1", name: "החתונה", cloudId: null, tokens: { hostess: "h1234567" }, tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }], seating: {}, guests: guests(n) };
  const patch = vi.fn();
  render(<AuthProvider><MemoryRouter initialEntries={["/events/e1/entrance"]}><Routes>
    <Route path="/events/:eventId/entrance" element={<EntranceScreen mode="owner" events={[EV]} loading={false} patchEventById={patch} />} />
  </Routes></MemoryRouter></AuthProvider>);
  fireEvent.click(screen.getAllByRole("button", { name: /אורח שהגיע/ })[0]);
  fireEvent.change(screen.getByLabelText("שם האורח"), { target: { value: "אורח מהדלת" } });
  return patch;
};

beforeEach(() => localStorage.clear());

describe("door — a walk-in and the records cap (27)", () => {
  it("99 of 100: the walk-in is added", () => {
    const patch = mount(99);
    expect(document.querySelector("[data-records-full]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו וסמנו כהגיעו" }));
    expect(patch).toHaveBeenCalledTimes(1);
  });
  it("100 of 100: the sheet says why, and adding is shut", () => {
    const patch = mount(100);
    expect(document.querySelector("[data-records-full]").textContent).toContain("הגעתם למספר הרשומות בחבילה");
    const save = screen.getByRole("button", { name: "הוסיפו וסמנו כהגיעו" });
    expect(save.disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText("שם האורח"), { key: "Enter" });
    expect(patch).not.toHaveBeenCalled();
  });
});
