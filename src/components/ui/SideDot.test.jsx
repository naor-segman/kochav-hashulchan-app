// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render } from "../../test/dom.js";
import SideDot from "./SideDot.jsx";

/* 192 AV-11: a dot is colour only; where the side matters it can say it. */
describe("SideDot", () => {
  it("with a label: said to a screen reader and shown on hover", () => {
    const { container } = render(<SideDot side="bride" label="צד דנה" />);
    expect(container.querySelector(".sr-only").textContent).toBe("צד דנה");
    expect(container.querySelector("span[title]").title).toBe("צד דנה");
  });
  it("without one: the bare mark, as everywhere else", () => {
    const { container } = render(<SideDot side="groom" />);
    expect(container.querySelectorAll("span")).toHaveLength(1);
    expect(container.textContent).toBe("");
  });
});
