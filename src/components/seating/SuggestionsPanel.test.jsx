// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen, fireEvent, act } from "../../test/dom.js";
import SuggestionsPanel from "./SuggestionsPanel.jsx";
import { assistantStatus } from "./assistantStatus.js";

const s = (over) => ({ id: "x", severity: "info", section: "fixes", explanation: "החליפו בין א׳ לב׳", canApply: true, applyAction: { type: "swapGuests" }, ...over });
const fab = () => screen.getByRole("button", { name: /^עוזר חכם/ });
const open = () => { if (fab().getAttribute("aria-expanded") !== "true") fireEvent.click(fab()); };

describe("SuggestionsPanel", () => {
  it("one violation fewer is said in the singular (192 SEAT-15)", () => {
    render(<SuggestionsPanel suggestions={[s({ violationDelta: -1 }), s({ id: "y", violationDelta: -2 })]} onApply={() => {}} />);
    open();
    expect(screen.getByText("הפרה אחת פחות")).toBeTruthy();
    expect(screen.getByText("2 הפרות פחות")).toBeTruthy();
    expect(screen.queryByText("1 הפרות פחות")).toBeNull();
  });
});

describe("SuggestionsPanel — apply buttons say what they apply (192 AV-13)", () => {
  it("each 'החילו' is named after its recommendation", () => {
    render(<SuggestionsPanel suggestions={[
      s({ id: "1", recommendedAction: "החליפו בין דנה לרון" }),
      s({ id: "2", recommendedAction: "שבצו את טל לשולחן 3" }),
    ]} onApply={() => {}} />);
    open();
    expect(screen.getByRole("button", { name: "החילו: החליפו בין דנה לרון" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "החילו: שבצו את טל לשולחן 3" })).toBeTruthy();
  });

  it("starts closed, however urgent its items (192 SEAT-01)", () => {
    render(<SuggestionsPanel suggestions={[s({ severity: "critical", section: "critical" })]} onApply={() => {}} />);
    expect(fab().getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("dialog")).toBeNull();
  });
});

/* 195.5 — the floating assistant. */
describe("the floating assistant (195.5)", () => {
  it("says what is wrong in words, never colour alone", () => {
    expect(assistantStatus({ suggestions: [s()], problems: 2, waiting: 5 })).toEqual({ tone: "bad", text: "2 בעיות" });
    expect(assistantStatus({ suggestions: [s()], problems: 1 })).toEqual({ tone: "bad", text: "בעיה אחת" });
    expect(assistantStatus({ suggestions: [s()], waiting: 3 })).toEqual({ tone: "warn", text: "3 ממתינים" });
    expect(assistantStatus({ suggestions: [s(), s({ id: "y" })] })).toEqual({ tone: "info", text: "2 הצעות" });
    expect(assistantStatus({ suggestions: [s()] })).toEqual({ tone: "info", text: "הצעה אחת" });
    expect(assistantStatus({ suggestions: [] })).toEqual({ tone: "ok", text: "הכל תקין" });
  });

  it("the button carries the score and the count, and its name says them", () => {
    render(<SuggestionsPanel suggestions={[s(), s({ id: "y" })]} qualityScore={72} problems={1} onApply={() => {}} />);
    expect(fab().getAttribute("aria-label")).toBe("עוזר חכם — בעיה אחת — ציון 72 מתוך 100");
    expect(fab().textContent).toContain("72");
    expect(fab().getAttribute("data-tour")).toBe("seating.assistant");
    expect(fab().getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("opens a dialog named by its title; ✕ and Escape close it", () => {
    render(<SuggestionsPanel suggestions={[s()]} qualityScore={90} onApply={() => {}} />);
    open();
    const d = document.querySelector("dialog");
    expect(d).toBeTruthy();
    expect(document.getElementById(d.getAttribute("aria-labelledby")).textContent).toBe("עוזר חכם");
    expect(fab().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "סגירת העוזר" }));
    expect(document.querySelector("dialog")).toBeNull();
    open();
    fireEvent(document.querySelector("dialog"), new Event("cancel", { cancelable: true }));
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("choosing closes the panel for the confirm, and a 'no' brings it back", async () => {
    let answer;
    const onApply = vi.fn(() => new Promise(r => { answer = r; }));
    render(<SuggestionsPanel suggestions={[s({ recommendedAction: "שבצו את טל" })]} onApply={onApply} />);
    open();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "החילו: שבצו את טל" })); });
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(document.querySelector("dialog")).toBeNull();
    await act(async () => { answer(false); });
    expect(document.querySelector("dialog")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "החילו: שבצו את טל" })); });
    await act(async () => { answer(true); });
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("re-run and undo are offered only when given, and close the panel", () => {
    const onUndo = vi.fn();
    const { unmount } = render(<SuggestionsPanel suggestions={[s()]} onApply={() => {}} />);
    open();
    expect(screen.queryByRole("button", { name: /חשבו מחדש/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /בטלו/ })).toBeNull();
    unmount();
    render(<SuggestionsPanel suggestions={[s()]} onApply={() => {}} onUndo={onUndo} onRerun={() => {}} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: /בטלו את השינוי האחרון/ }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("while the engine runs the button cannot be pressed and no panel shows", () => {
    const { rerender } = render(<SuggestionsPanel suggestions={[s()]} onApply={() => {}} />);
    open();
    rerender(<SuggestionsPanel suggestions={[s()]} onApply={() => {}} busy />);
    expect(fab().disabled).toBe(true);
    expect(fab().getAttribute("aria-busy")).toBe("true");
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("free chat is stage 2: no input, no 'talk to it' placeholder", () => {
    render(<SuggestionsPanel suggestions={[s()]} onApply={() => {}} />);
    open();
    const d = document.querySelector("dialog");
    expect(d.querySelector("input, textarea")).toBeNull();
    expect(d.textContent).not.toMatch(/צ'אט|צ׳אט|דברו|שאלו|בקרוב/);
    expect(readFileSync("src/components/seating/SuggestionsPanel.jsx", "utf8")).not.toMatch(/<(input|textarea)\b/);
  });
});
