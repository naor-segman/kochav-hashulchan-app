// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "../../test/dom.js";
import UnsavedRowsNotice from "./UnsavedRowsNotice.jsx";
import { keepUnsavedRows, readUnsavedRows } from "../../utils/unsavedRows.js";

beforeEach(() => localStorage.clear());

describe("UnsavedRowsNotice (review of 30.12 #5)", () => {
  it("nothing kept → nothing shown", () => {
    const { container } = render(<UnsavedRowsNotice ev={{ id: "E" }} />);
    expect(container.innerHTML).toBe("");
  });

  it("names the rows let go, live, and closes on this device", () => {
    render(<UnsavedRowsNotice ev={{ id: "E" }} />);
    act(() => keepUnsavedRows("E", [{ id: "x", name: "דנה כהן", phone: "050-1234567" }]));
    expect(screen.getByRole("heading", { name: "לא נשמרו — אין מקום בחבילה" })).toBeTruthy();
    expect(screen.getByText(/דנה כהן/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הבנתי, אפשר להסתיר" }));
    expect(screen.queryByRole("heading", { name: "לא נשמרו — אין מקום בחבילה" })).toBeNull();
    expect(readUnsavedRows("E")).toEqual([]);
  });
});
