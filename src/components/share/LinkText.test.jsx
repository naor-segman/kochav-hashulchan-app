// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import LinkText from "./LinkText.jsx";

afterEach(cleanup);

/* 192 SI-26 follow-up (verifier): the link shown whole must stay what the
 * <input> it replaced was to a screen reader and a keyboard — a named,
 * read-only text box and a tab stop. */
describe("LinkText", () => {
  const URL_ = "https://plan.unica-events.co.il/invite/tok-123";

  it("is a named, read-only text box", () => {
    render(<LinkText url={URL_} label="קישור לאתר האירוע" />);
    const box = screen.getByRole("textbox", { name: "קישור לאתר האירוע" });
    expect(box.getAttribute("aria-readonly")).toBe("true");
    expect(box.textContent).toBe(URL_);
  });

  it("is a tab stop, and focusing it selects the whole address", () => {
    render(<LinkText url={URL_} label="קישור" />);
    const box = screen.getByRole("textbox", { name: "קישור" });
    expect(box.tabIndex).toBe(0);
    fireEvent.focus(box);
    expect(String(window.getSelection())).toBe(URL_);
  });

  it("a copy still goes through the guard", () => {
    const guard = vi.fn();
    render(<LinkText url={URL_} label="קישור" onCopy={guard} />);
    fireEvent.copy(screen.getByRole("textbox", { name: "קישור" }));
    expect(guard).toHaveBeenCalledTimes(1);
  });
});
