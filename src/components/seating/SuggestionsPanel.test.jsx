// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "../../test/dom.js";
import SuggestionsPanel from "./SuggestionsPanel.jsx";

const s = (over) => ({ id: "x", severity: "info", section: "fixes", explanation: "החליפו בין א׳ לב׳", canApply: true, applyAction: { type: "swapGuests" }, ...over });
const open = () => { const t = screen.getByRole("button", { name: /עוזר חכם/ }); if (t.getAttribute("aria-expanded") !== "true") fireEvent.click(t); };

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
    expect(screen.getByRole("button", { name: /עוזר חכם/ }).getAttribute("aria-expanded")).toBe("false");
  });
});
