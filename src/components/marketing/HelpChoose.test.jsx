// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "../../test/dom.js";
import HelpChoose from "./HelpChoose.jsx";

/* 181 (owner, 8.12): WhatsApp already brings the name and the number — the
 * form asks only the kind of event and its size, neither required. */
describe("help choosing a package (181)", () => {
  it("asks two optional things, and sends even when nothing is filled in", () => {
    render(<HelpChoose />);
    const dlg = document.querySelector("dialog");
    expect(dlg.querySelectorAll("input, select").length).toBe(2);
    expect(dlg.querySelector("[aria-required], [required]")).toBeNull();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    fireEvent.submit(dlg.querySelector("form"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(open.mock.calls[0][0])).toMatch(/^https:\/\/wa\.me\/\d+\?text=היי, אשמח לעזרה בבחירת חבילה\.$/);
    open.mockRestore();
  });

  it("explains what a record is, on a tap", () => {
    render(<HelpChoose />);
    const btn = screen.getByRole("button", { name: "מה זה רשומה?", hidden: true });
    const note = document.getElementById(btn.getAttribute("aria-controls"));
    expect(note.hidden).toBe(true);
    fireEvent.click(btn);
    expect(note.hidden).toBe(false);
  });
});
