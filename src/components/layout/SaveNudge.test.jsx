// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";
import SaveNudge from "./SaveNudge.jsx";
import { shouldNudgeSave } from "../../utils/saveNudge.js";

/* 178 (owner, 8.12): trying without an account stays open; after real work,
 * one quiet line offers to keep it, and "לא עכשיו" hides it for this visit. */
const guests = (n) => Array.from({ length: n }, (_, i) => ({ id: "g" + i, name: "אורח " + i }));

describe("when to offer saving (178)", () => {
  it("not for a fresh event, nor for nine guests", () => {
    expect(shouldNudgeSave({ guests: [], seating: {} })).toBe(false);
    expect(shouldNudgeSave({ guests: guests(9), seating: {} })).toBe(false);
    expect(shouldNudgeSave(null)).toBe(false);
  });
  it("at ten guests, or once anyone is seated", () => {
    expect(shouldNudgeSave({ guests: guests(10), seating: {} })).toBe(true);
    expect(shouldNudgeSave({ guests: guests(2), seating: { g0: "t1" } })).toBe(true);
  });
});

describe("the line itself (178)", () => {
  beforeEach(() => { sessionStorage.clear(); });

  it("offers a free account, carrying the draft", () => {
    render(<MemoryRouter><SaveNudge event={{ guests: guests(12), seating: {} }} /></MemoryRouter>);
    const link = screen.getByRole("link", { name: "פתחו חשבון חינם" });
    expect(link.getAttribute("href")).toBe("/signup");
    fireEvent.click(link);
    expect(sessionStorage.getItem("kochav_carry_drafts")).toBeTruthy();
  });

  it("\"לא עכשיו\" hides it for the rest of the visit", () => {
    const ev = { guests: guests(12), seating: {} };
    const { unmount } = render(<MemoryRouter><SaveNudge event={ev} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "לא עכשיו" }));
    expect(screen.queryByRole("region", { name: "שמירת העבודה" })).toBeNull();
    unmount();
    render(<MemoryRouter><SaveNudge event={ev} /></MemoryRouter>);
    expect(screen.queryByRole("region", { name: "שמירת העבודה" })).toBeNull();
  });
});
