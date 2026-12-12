// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen } from "../../test/dom.js";
import SectionLabel from "./SectionLabel.jsx";

// Audit 192 AV-07: section titles were <div>s, so a screen's outline was its h1 alone.
describe("SectionLabel is a heading", () => {
  it("h2 by default, under the screen's h1", () => {
    render(<SectionLabel>עיצוב האתר</SectionLabel>);
    expect(screen.getByRole("heading", { level: 2, name: "עיצוב האתר" })).toBeInTheDocument();
  });
  it("one level deeper when it sits under an h2 of its own", () => {
    render(<SectionLabel level={3}>לוז האירוע</SectionLabel>);
    expect(screen.getByRole("heading", { level: 3, name: "לוז האירוע" })).toBeInTheDocument();
  });
});
