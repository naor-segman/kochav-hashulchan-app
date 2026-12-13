import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { AI_KINDS, aiKindLabel, estimateIls, formatIls } from "./aiCost.js";

/* Every kind an edge function claims has a Hebrew name and a price, read from
 * the functions themselves — a new kind without one would show as "זיהוי מסוג
 * אחר" with no estimate. */
const FN = new URL("../../../supabase/functions/", import.meta.url);
const claimed = readdirSync(FN, { withFileTypes: true }).filter((d) => d.isDirectory())
  .flatMap((d) => { try { return [readFileSync(new URL(`${d.name}/index.ts`, FN), "utf8")]; } catch { return []; } })
  .flatMap((src) => [...src.matchAll(/claim_ai_event_call",\s*\{\s*call_kind:\s*"([\w-]+)"/g)].map((m) => m[1]));

describe("aiCost", () => {
  it("read the edge functions (an empty list would pass anything)", () => {
    expect(claimed.length).toBeGreaterThanOrEqual(2);
  });
  it("names and prices every kind an edge function claims", () => {
    expect(claimed.filter((k) => !(k in AI_KINDS))).toEqual([]);
  });
  it("estimates, rounds, and formats", () => {
    expect(estimateIls("detect-floor-plan", 20)).toBe(4.6);
    expect(estimateIls("excel-import", 3)).toBe(0.06);
    expect(estimateIls("nope", 3)).toBeNull();
    expect(formatIls(4.6)).toBe("₪4.60");
    expect(formatIls(123.4)).toBe("₪123");
    expect(aiKindLabel("toString")).toBe("זיהוי מסוג אחר");
  });
});
