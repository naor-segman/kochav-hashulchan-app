// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import Logo from "./Logo.jsx";
import { COMPANY } from "../../data/company.js";
import { markLogo, stackedLogo, wordLogo, toSvgString } from "./logoGeometry.js";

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

  it("the static pictures keep the table until the owner decides (favicon, icons, og-image)", () => {
    const s = stackedLogo();
    expect(s.groups).toHaveLength(3);
    expect(s.groups[1].shapes.filter(x => x.stroke === "ink" && x.strokeWidth > 10)).toHaveLength(5);
    expect(s.groups[2].shapes.filter(x => x.stroke === "accent" && x.strokeWidth > 10)).toHaveLength(4);
    // The words are the same words, placed the same way, as in the app.
    expect(s.groups.slice(1)).toEqual(wordLogo().groups);
    expect(markLogo().groups).toHaveLength(1);
  });

  it("serialises to a standalone SVG with every role resolved", () => {
    const svg = toSvgString(markLogo(), { ink: "#111111", detail: "#111111", paper: "#ffffff", white: "#ffffff",
      accent: "#E8437B", chair1: "#E8437B", chair2: "#2BB3C0", chair3: "#F6B523", chair4: "#F07D2E" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toMatch(/="(ink|detail|paper|accent|chair\d|undefined)"/);
  });
});
