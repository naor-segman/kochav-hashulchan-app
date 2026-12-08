import { describe, it, expect } from "vitest";
import { AREAS, areaLanding, BUILD_STEPS } from "./eventAreas.js";

describe("165 (owner, 8.12): אישורי הגעה first in its row", () => {
  it("sits first, beside האירוע; the tab still opens פרטי האירוע; the steps keep 1–5", () => {
    const list = AREAS.find(a => a.id === "list");
    expect(list.items.slice(0, 2).map(i => i.id)).toEqual(["rsvps", "setup"]);
    expect(areaLanding(list)).toBe("setup");
    expect(BUILD_STEPS.map(s => s.id)).toEqual(["setup", "guests", "tables", "constraints", "seating"]);
  });
});
