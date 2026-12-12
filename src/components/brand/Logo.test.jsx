// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import Logo from "./Logo.jsx";
import { COMPANY } from "../../data/company.js";
import { wordLogo, toSvgString } from "./logoGeometry.js";

describe("Logo (owner's pick 6.10, direction B2; words only since 12.12)", () => {
  it("names itself for screen readers, or hides when told it is decorative", () => {
    const { container, rerender } = render(<Logo />);
    const svg = container.querySelector("svg");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(COMPANY.name);
    rerender(<Logo decorative />);
    expect(container.querySelector("svg").getAttribute("aria-hidden")).toBe("true");
  });

  it("paints with tokens, never raw colours — a palette change reaches the logo", () => {
    for (const tone of ["light", "dark"]) {
      const { container } = render(<Logo tone={tone} />);
      const paints = [...container.querySelectorAll("[fill],[stroke]")]
        .flatMap(el => [el.getAttribute("fill"), el.getAttribute("stroke")]).filter(v => v && v !== "none");
      expect(paints.length).toBeGreaterThan(10);
      for (const p of paints) expect(p).toMatch(/^var\(--[a-z-]+\)$/);
    }
  });

  // WORKPLAN 133 (owner, 12.12): "להוריד את הסימן הזה של השולחן מכל המקומות
  // ולהשאיר רק את המילים". The table is drawn with circles (top, plates,
  // centre piece) and rects (chairs); the letters are strokes only.
  it("shows the words only — no table, no chairs, in either tone", () => {
    for (const tone of ["light", "dark"]) {
      const { container } = render(<Logo tone={tone} />);
      expect(container.querySelectorAll("circle, rect")).toHaveLength(0);
      for (const p of ["--surface", "--logo-teal", "--logo-yellow", "--logo-orange"])
        expect(container.innerHTML).not.toContain(p);
      // 5 letters of "unica" in the ink, 4 of "plan" in the accent.
      const ink = tone === "dark" ? "var(--nav-text)" : "var(--text)";
      const letters = [...container.querySelectorAll("path[stroke-width='17.6']")];
      expect(letters.filter(p => p.getAttribute("stroke") === ink)).toHaveLength(5);
      expect(letters.filter(p => p.getAttribute("stroke") === "var(--accent)")).toHaveLength(4);
    }
  });

  it("its box hugs the letters — the old table's room above them is gone", () => {
    const [x, y, w, h] = wordLogo().viewBox.split(" ").map(Number);
    expect(y).toBeGreaterThan(-10);       // the stacked logo started at -150, for the table
    expect(w / h).toBeGreaterThan(1.9);   // wider than tall: a wordmark, not a badge
    expect(x).toBeLessThan(0);
  });

  // The favicon, home-screen icons and og-image are the same words since
  // 12.12 (owner: "האייקון צריך לכלול את שתי המילים") — qa/lib/brandIcons.test.mjs.
  it("the icon options leave the logo itself alone", () => {
    const heavy = wordLogo({ stroke: 36, planScale: 0.85, planStroke: 42.35 });
    expect(heavy.groups[0].shapes.filter(x => x.strokeWidth === 36)).toHaveLength(5);
    expect(heavy.groups[1].shapes.filter(x => x.strokeWidth === 42.35)).toHaveLength(4);
    expect(wordLogo().viewBox).toBe("-4 -4 456.0 220.8");
    expect(wordLogo().groups[0].shapes.filter(x => x.strokeWidth === 17.6)).toHaveLength(5);
  });

  it("serialises to a standalone SVG with every role resolved", () => {
    const svg = toSvgString(wordLogo(), { ink: "#111111", white: "#ffffff", accent: "#E8437B" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toMatch(/="(ink|white|accent|undefined)"/);
  });
});
