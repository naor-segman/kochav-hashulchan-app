// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import PageHeader from "./PageHeader.jsx";

/* 192 r3: the explanation is clamped on a phone; cut, the rest could not be
   read at all. jsdom lays nothing out, so the observer and the sizes are
   given; the browser check is qa/shellBars.mjs (sub). */
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function withSizes(scrollHeight, clientHeight) {
  let fire;
  vi.stubGlobal("ResizeObserver", class { constructor(cb) { fire = cb; } observe() {} disconnect() {} });
  const r = render(<PageHeader title="אורחים" sub="רשימת המוזמנים: מי הוזמן, מאיזה צד. מי באמת הגיע נרשם ביום האירוע." />);
  const p = r.container.querySelector("p");
  Object.defineProperty(p, "scrollHeight", { value: scrollHeight, configurable: true });
  Object.defineProperty(p, "clientHeight", { value: clientHeight, configurable: true });
  act(() => fire());
  return p;
}

describe("PageHeader — a cut explanation opens whole (192 r3)", () => {
  it("cut: 'עוד' is offered, opens it, and says so", () => {
    const p = withSizes(60, 40);
    const more = screen.getByRole("button", { name: "עוד" });
    expect(more.getAttribute("aria-controls")).toBe(p.id);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    const less = screen.getByRole("button", { name: "פחות" });
    expect(less.getAttribute("aria-expanded")).toBe("true");
    expect(p.className).toMatch(/pageSubOpen/);
  });
  it("whole: no button", () => {
    withSizes(40, 40);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
