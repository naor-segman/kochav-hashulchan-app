import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CAPS, MB, toShown, toStored, boundsError } from "./capsConfig.js";

/* The limits screen checks the bounds before the round trip; the server is
 * the authority. This reads admin_set_caps' own bounds from the migration, so
 * the two cannot drift: a screen that let 6000 through, or refused 5000,
 * would fail here. */
const sql = readFileSync(new URL("../../../supabase/migrations/20261213000100_admin_panel.sql", import.meta.url), "utf8");
const server = Object.fromEntries([...sql.matchAll(/"(\w+)":\s*\[(\d+), (\d+),\s*"([^"]+)"\]/g)].map((m) => [m[1], { min: +m[2], max: +m[3], msg: m[4] }]));

describe("capsConfig", () => {
  it("read the server's bounds (an empty map would pass anything)", () => {
    expect(Object.keys(server)).toHaveLength(5);
  });
  it("the same five caps, the same bounds (in the unit typed), the same message", () => {
    expect(CAPS.map((c) => c.key).sort()).toEqual(Object.keys(server).sort());
    for (const c of CAPS) {
      const k = c.unit === "mb" ? MB : 1;
      expect([c.min * k, c.max * k, c.boundsMsg], c.key).toEqual([server[c.key].min, server[c.key].max, server[c.key].msg]);
    }
  });
  it("converts MB both ways and checks bounds on what is typed", () => {
    const ev = CAPS.find((c) => c.key === "max_event_payload_bytes");
    expect(toShown(ev, 8_000_000)).toBe(8);
    expect(toStored(ev, "12")).toBe(12_000_000);
    expect(boundsError(ev, "33")).toBe("גודל אירוע: בין 1 ל־32 MB");
    expect(boundsError(ev, "1.5")).toBe("גודל אירוע: בין 1 ל־32 MB");
    expect(boundsError(ev, "32")).toBeNull();
    const ai = CAPS.find((c) => c.key === "ai_daily_global_cap");
    expect(boundsError(ai, "0")).toBe("זיהויי AI ביום: בין 1 ל־5000");
    expect(boundsError(ai, "")).toBe("זיהויי AI ביום: בין 1 ל־5000");
    expect(toStored(ai, "")).toBeNull();
  });
});
