import { describe, it, expect } from "vitest";
import { generateSuggestions } from "./seatingAnalysis.js";

/* 192 SEAT-15: the assistant speaks in the plural imperative the rest of the
 * app uses, and never assumes a guest is a man. */
const G = (id, name, side, group, count = 1) => ({ id, name, side, group, count, rsvp: "confirmed" });

describe("assistant wording", () => {
  it("over capacity: 'החזירו את', not 'החזר את'", () => {
    const guests = [G("a", "מאיה כהן", "bride", "משפחה", 6), G("b", "דנה לוי", "bride", "משפחה", 6)];
    const out = generateSuggestions(guests, [{ id: "t", name: "שולחן 1", capacity: 10 }], [], { a: "t", b: "t" });
    const over = out.find(x => x.type === "overloaded");
    expect(over.recommendedAction).toMatch(/^החזירו את /);
  });

  it("apart at one table: 'החזירו את'", () => {
    const guests = [G("a", "מאיה כהן", "bride", "משפחה"), G("b", "דנה לוי", "bride", "משפחה")];
    const out = generateSuggestions(guests, [{ id: "t", name: "שולחן 1", capacity: 10 }],
      [{ id: "c", type: "apart", guestA: "a", guestB: "b" }], { a: "t", b: "t" });
    expect(out.find(x => x.type === "apart_violated").recommendedAction).toMatch(/^החזירו את /);
  });

  it("no masculine-only reason on a swap", () => {
    const tables = [{ id: "t1", name: "שולחן 1", capacity: 4 }, { id: "t2", name: "שולחן 2", capacity: 4 }];
    const guests = [
      G("a", "מיכל פרידמן", "bride", "עבודה"), G("b", "רון כהן", "bride", "משפחה"), G("c", "טל כהן", "bride", "משפחה"),
      G("d", "דנה לוי", "bride", "משפחה"), G("e", "רות שחר", "bride", "עבודה"), G("f", "נועה שחר", "bride", "עבודה"),
    ];
    const seating = { a: "t1", b: "t1", c: "t1", d: "t2", e: "t2", f: "t2" };
    const swaps = generateSuggestions(guests, tables, [], seating).filter(x => x.type === "swap_guests");
    expect(swaps.length).toBeGreaterThan(0);
    for (const x of swaps) expect(x.whyMatters).not.toMatch(/יהיה קרוב|לחבריו|מכריו/);
  });
});
