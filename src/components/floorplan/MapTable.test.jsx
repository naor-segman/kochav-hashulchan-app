// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render } from "../../test/dom.js";
import MapTable from "./MapTable.jsx";

/* The number on a table is what a host reads off the hall. 158 (9.12): a map
 * fitted to a phone drew round tables 34px wide with an 8px number. */
const onScreenPx = (size, label = "7", shape = "round") => {
  const { container } = render(<MapTable shape={shape} capacity={10} label={label} size={size} showCount={false} />);
  const fs = parseFloat(container.querySelector("text").style.fontSize);
  return (fs * size) / 100;
};

describe("MapTable number", () => {
  it("is never under 11px on screen at any size the hall map draws (30 and up)", () => {
    for (const size of [30, 34, 40, 50]) expect(onScreenPx(size)).toBeGreaterThanOrEqual(10.99);
  });
  it("keeps its usual size on an ordinary table", () => {
    expect(onScreenPx(100)).toBe(26);
  });
  it("does not outgrow the tabletop", () => {
    const { container } = render(<MapTable shape="round" capacity={10} label="12" size={10} showCount={false} />);
    expect(parseFloat(container.querySelector("text").style.fontSize)).toBeLessThanOrEqual(38);
  });
});
