// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "../../test/dom.js";
import LivePreview from "./LivePreview.jsx";

/* 148 (owner, 7.12): the guest page live beside the editor — a phone at the
 * side on a wide screen, a "תצוגה" button and a sheet on a phone. */
const setWide = (wide) => {
  window.matchMedia = (q) => ({ matches: wide && q.includes("min-width: 1100px"), addEventListener() {}, removeEventListener() {} });
};
afterEach(() => { delete window.matchMedia; });

describe("LivePreview (148)", () => {
  it("wide: the page sits beside the form, always there", () => {
    setWide(true);
    render(<LivePreview src="/events/e1/preview-site" title="תצוגה" />);
    expect(screen.getByRole("complementary", { name: "תצוגה חיה" })).toBeTruthy();
    expect(document.querySelector("iframe").getAttribute("src")).toBe("/events/e1/preview-site");
    expect(screen.queryByRole("button", { name: /תצוגה/ })).toBeNull();
  });

  it("phone: a button; the frame is mounted only when the sheet opens", async () => {
    setWide(false);
    render(<LivePreview src="/events/e1/preview-site" title="תצוגה" />);
    expect(document.querySelector("iframe")).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /תצוגה/ })); await new Promise(r => requestAnimationFrame(r)); });
    expect(document.querySelector("dialog").hasAttribute("open")).toBe(true);
    expect(document.querySelector("dialog iframe").getAttribute("src")).toBe("/events/e1/preview-site");
  });
});

describe("LivePreview — the preview is for looking (192)", () => {
  it("the frame is not a tab stop (AV-20)", () => {
    setWide(true);
    render(<LivePreview src="/events/e1/preview-site" title="תצוגה" />);
    expect(document.querySelector("iframe").getAttribute("tabindex")).toBe("-1");
  });
});
