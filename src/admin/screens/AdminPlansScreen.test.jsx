// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "../../test/dom.js";
import { COMPARE, PACKAGES, priceFor } from "../../data/pricingCurve.js";

/* חבילות ומחירים (176, spec §4.7): imported, never copied — every price on
 * the screen is priceFor()'s, and the gates sentence reads the constant. */
afterEach(() => { vi.resetModules(); vi.doUnmock("../../utils/featureGates.js"); });
async function open(enforced) {
  if (enforced !== undefined) {
    vi.doMock("../../utils/featureGates.js", async (orig) => ({ ...(await orig()), PLAN_GATES_ENFORCED: enforced }));
  }
  const { default: Screen } = await import("./AdminPlansScreen.jsx");
  render(<MemoryRouter><Screen /></MemoryRouter>);
}

describe("חבילות ומחירים", () => {
  it("says the split is frozen and — today — that the gates are off", async () => {
    await open();
    expect(screen.getByTestId("gates-banner").textContent).toBe("המחירים ותוכן החבילות קבועים בקוד — בכוונה (מוקפא). השערים כבויים כרגע: כל הלקוחות מקבלים הכל.");
    expect(screen.queryByRole("button")?.textContent ?? "").not.toMatch(/שמירה|עריכה/);
  });

  it("the sentence follows PLAN_GATES_ENFORCED, not a copy of it", async () => {
    await open(true);
    expect(screen.getByTestId("gates-banner").textContent).toMatch(/השערים פעילים/);
  });

  it("every price is the site's own priceFor(), 100 to 1,000 records", async () => {
    await open();
    const rows = [...within(screen.getByTestId("price-table")).getAllByRole("row")].slice(1);
    expect(rows).toHaveLength(10);
    const first = rows[0].querySelectorAll("td");
    expect([...first].map((td) => td.textContent)).toEqual(PACKAGES.map((p) => `₪${priceFor(p.key, 100).toLocaleString("en-US")}`));
    expect(rows[9].querySelector("th").textContent).toBe("1,000 רשומות");
  });

  it("the comparison is the site's COMPARE list, row for row", async () => {
    await open();
    for (const r of COMPARE) expect(screen.getByRole("rowheader", { name: r.t })).toBeTruthy();
  });
});
