// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render } from "../../test/dom.js";
import EventDayServiceScreen from "./EventDayServiceScreen.jsx";
import { PER_PAGE } from "../../data/nameTagSizes.js";
import { pageFit, SIZE_PRESETS } from "../../data/cardDesign.js";

/* Audit 3.10, C8: the event-day page said "שש-עשרה מדבקות בעמוד" while the
 * name-tag screen prints 32 stickers a sheet. The page now reads the number
 * from the same table the screen prints by; this pins both ends — the page
 * shows that table's numbers, and the table matches the print CSS. */
describe("event-day page quotes the name-tag print geometry (C8)", () => {
  it("the rendered page shows each perPage from data/nameTagSizes.js", () => {
    const { container } = render(<MemoryRouter><EventDayServiceScreen user={null} /></MemoryRouter>);
    const t = container.textContent;
    expect(t).toContain(`${PER_PAGE.tag} תגים או ${PER_PAGE.small} מדבקות בעמוד`);
    expect(t).toContain(`כרטיס מקום יוצא ${PER_PAGE.card} בעמוד, וכרטיס שולחן ${PER_PAGE.table}.`);
    expect(t).not.toMatch(/שש-עשרה|שנים-עשר תגים/);
  });

  it("the table is the print arithmetic of the default sizes (columns × rows)", () => {
    // 171: the geometry moved from a comment in the print CSS into
    // data/cardDesign.js pageFit, which lays the pages out — so the numbers the
    // page quotes are checked against the function that prints, not prose.
    for (const key of ["table", "card", "tag", "small"]) {
      const f = pageFit(key, SIZE_PRESETS[key][0]);
      expect(f.cols * f.rows, key).toBe(PER_PAGE[key]);
    }
  });
});
