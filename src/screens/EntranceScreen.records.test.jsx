// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";
import EntranceScreen from "./EntranceScreen.jsx";

/* 30.12 — WORKPLAN 195 decision 27: a walk-in at the door is a NEW record, so
 * it is blocked once the package is full (the server would refuse the save).
 * Signed out (no Supabase in tests), a draft is the free package — 100. */

const guests = (n) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: `אורח ${i}`, count: 1, rsvp: "confirmed", side: "bride" }));
const mount = (n, date = "") => {
  localStorage.setItem("kochav_tour_v1", JSON.stringify({ entrance: 1 }));
  const EV = { id: "e1", name: "החתונה", date, cloudId: null, tokens: { hostess: "h1234567" }, tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }], seating: {}, guests: guests(n) };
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

/* Round 3 (owner 30.12): "on the EVENT DAY the host may add guests past the
 * 100% records cap (door). Other days: block stays." The day runs from 00:00
 * of the date in Israel until 06:00 the next morning. Only Date is faked. */
describe("door — the event day opens the cap (round 3)", () => {
  afterEach(() => vi.useRealTimers());
  const at = (iso) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)); };

  it("100 of 100 on the event day: no block, the walk-in is added", () => {
    at("2026-06-10T09:00:00Z");   // 12:00 in Israel
    const patch = mount(100, "2026-06-10");
    expect(document.querySelector("[data-records-full]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו וסמנו כהגיעו" }));
    expect(patch).toHaveBeenCalledTimes(1);
  });
  it("01:30 the next morning is still the event day", () => {
    at("2026-06-10T22:30:00Z");   // 01:30 on 11.6 in Israel
    const patch = mount(100, "2026-06-10");
    fireEvent.click(screen.getByRole("button", { name: "הוסיפו וסמנו כהגיעו" }));
    expect(patch).toHaveBeenCalledTimes(1);
  });
  it("06:00 the next morning the day is over: blocked", () => {
    at("2026-06-11T03:00:00Z");   // 06:00 on 11.6 in Israel
    const patch = mount(100, "2026-06-10");
    expect(document.querySelector("[data-records-full]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "הוסיפו וסמנו כהגיעו" }).disabled).toBe(true);
    expect(patch).not.toHaveBeenCalled();
  });
  it("23:59 the evening before: blocked", () => {
    at("2026-06-09T20:59:00Z");   // 23:59 on 9.6 in Israel
    mount(100, "2026-06-10");
    expect(screen.getByRole("button", { name: "הוסיפו וסמנו כהגיעו" }).disabled).toBe(true);
  });
});
