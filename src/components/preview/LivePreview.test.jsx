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
// jsdom gives the frame an empty document: give it a body to put a link in.
const frameBody = (frame) => {
  const d = frame.contentDocument;
  if (!d.body) (d.documentElement || d.appendChild(d.createElement("html"))).appendChild(d.createElement("body"));
  return d.body;
};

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

  // The click capture was only covered by qa/site192.mjs (verifier); and the
  // note was drawn under the phone, below the fold of the phone sheet.
  it("a link that would leave the page is stopped, and it says so ON the phone's screen (SI-03)", async () => {
    setWide(true);
    render(<LivePreview src="/events/e1/preview-site" title="תצוגה" />);
    const frame = document.querySelector("iframe");
    const body = frameBody(frame);
    await act(async () => { frame.dispatchEvent(new Event("load")); });
    const a = frame.contentDocument.createElement("a");
    a.setAttribute("href", "https://example.com/rsvp/tok");
    a.textContent = "אישור הגעה";
    body.appendChild(a);
    const click = new frame.contentWindow.MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => { a.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("זו תצוגה בלבד");
    // Inside the phone's screen, not after the device.
    expect(frame.parentElement.parentElement.contains(status)).toBe(true);
  });

  it("a link that opens a new tab is left alone", async () => {
    setWide(true);
    render(<LivePreview src="/events/e1/preview-site" title="תצוגה" />);
    const frame = document.querySelector("iframe");
    const body = frameBody(frame);
    await act(async () => { frame.dispatchEvent(new Event("load")); });
    const a = frame.contentDocument.createElement("a");
    a.setAttribute("href", "https://waze.com/ul?q=x"); a.setAttribute("target", "_blank");
    body.appendChild(a);
    const click = new frame.contentWindow.MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => { a.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
