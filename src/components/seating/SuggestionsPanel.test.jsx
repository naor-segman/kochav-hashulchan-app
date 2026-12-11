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
