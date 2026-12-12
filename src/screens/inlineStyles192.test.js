import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/* 192 DP-22: spacing and type sizes were hard-coded in inline styles on three
 * screens (gap: 8, fontSize: 13, marginTop: -8 …), against the CSS rules —
 * they live in the screens' CSS modules now. What may stay inline is a value
 * only known at run time: a bar's width. */
const SCREENS = ["CostScreen.jsx", "RSVPResponsesScreen.jsx", "CollabReviewScreen.jsx"];

describe("no static inline styles on the budget, RSVP and shared-table screens (192 DP-22)", () => {
  for (const file of SCREENS) {
    it(file, () => {
      const src = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      const styles = [...src.matchAll(/style=\{\{([^}]*)\}\}/g)].map(m => m[1].trim());
      const staticOnes = styles.filter(s => !/^width:\s*[a-zA-Z(]/.test(s));
      expect(staticOnes).toEqual([]);
    });
  }
});
