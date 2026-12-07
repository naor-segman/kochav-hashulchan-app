// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* 155 (owner, 7.12): "חץ שסוגר את כל רשימת פרטי האורחים או פותח אותה, וחץ
 * לכל אורח… ברשימות ארוכות זה ממש ממש ארוך". */

const server = new Map();
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchCollabEvent: async () => ({ cloudId: "c1", name: "החתונה", type: "חתונה" }),
  fetchCollabGuests: async () => [...server.values()].map(r => ({ ...r })),
  deleteCollabGuest: async () => {},
  upsertCollabGuest: async (_t, row) => { server.set(row.id, { ...row }); },
}));
const { default: CollabScreen } = await import("./CollabScreen.jsx");
const tick = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  server.clear();
  server.set("r1", { id: "r1", name: "דנה כהן", phone: "0521234567", side: "bride", guest_group: "משפחה", guests_count: 2, companions: ["רון"] });
  server.set("r2", { id: "r2", name: "אבי לוי", phone: "", side: "groom", guest_group: "חברים", guests_count: 1, companions: [] });
});
afterEach(() => vi.useRealTimers());

const open = async () => {
  render(<MemoryRouter initialEntries={["/collab/tok12345"]}><Routes>
    <Route path="/collab/:token" element={<CollabScreen />} />
  </Routes></MemoryRouter>);
  await tick(0); await tick(0);
};
const body = (name) => document.getElementById(
  screen.getByRole("button", { name: `הפרטים של ${name}` }).getAttribute("aria-controls"));

describe("folding the shared table (155)", () => {
  it("one row folds to its name and a summary line, and opens again", async () => {
    await open();
    const btn = screen.getByRole("button", { name: "הפרטים של דנה כהן" });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(body("דנה כהן").hidden).toBe(false);
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(body("דנה כהן").hidden).toBe(true);
    expect(screen.getByText("2 מקומות · צד כלה · משפחה")).toBeTruthy();
    expect(body("אבי לוי").hidden).toBe(false);          // the other row is untouched
    expect(screen.getByDisplayValue("דנה כהן")).toBeTruthy();   // the name stays editable
    fireEvent.click(btn);
    expect(body("דנה כהן").hidden).toBe(false);
  });

  it("the one button folds every row, then opens every row", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "קפלו את הפרטים של כולם" }));
    expect(body("דנה כהן").hidden).toBe(true);
    expect(body("אבי לוי").hidden).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "פתחו את הפרטים של כולם" }));
    expect(body("דנה כהן").hidden).toBe(false);
    expect(body("אבי לוי").hidden).toBe(false);
  });

  it("a row added while everything is folded opens, ready to type in", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "קפלו את הפרטים של כולם" }));
    fireEvent.click(screen.getByRole("button", { name: "+ הוסיפו שורה" }));
    expect(body("השורה").hidden).toBe(false);
  });
});
