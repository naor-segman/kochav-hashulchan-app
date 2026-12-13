import { describe, it, expect } from "vitest";
import { normalizeEvent } from "./eventHelpers.js";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "./cloudSync.js";

/* WORKPLAN 176, spec §5.1 / §10.4: per-event switches live in the admin-only
 * `event_flags` table and are read through `event_features()`. They must never
 * ride in the event itself — not in `payload`, not in either cloudSync mapper,
 * not out of normalizeEvent. If they did, a host could edit them in
 * localStorage and sync them up, and an admin switch would become a customer
 * setting. Stray keys are planted on every input; none may come out. */

const FLAG_KEYS = ["flags", "features", "event_flags", "eventFlags", "eventFeatures"];
const plant = (o) => Object.fromEntries([...Object.entries(o), ...FLAG_KEYS.map(k => [k, { ai_bonus: 99, test_switch: true }])]);

function keysDeep(v, out = new Set()) {
  if (Array.isArray(v)) v.forEach(x => keysDeep(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
}

const base = {
  id: "e1", name: "החתונה", type: "חתונה", date: "2027-01-02", venue: "אולם",
  tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }],
  guests: [{ id: "g1", name: "דנה", count: 2 }],
  seating: { g1: "t1" },
};

describe("no admin flag key enters the event (176)", () => {
  it("normalizeEvent drops them", () => {
    const out = normalizeEvent(plant(base));
    for (const k of FLAG_KEYS) expect(keysDeep(out).has(k), k).toBe(false);
  });

  it("mapLocalEventToCloudPayload sends none — neither as a column nor in payload", () => {
    const row = mapLocalEventToCloudPayload(plant(normalizeEvent(base)), "u1");
    for (const k of FLAG_KEYS) expect(keysDeep(row).has(k), k).toBe(false);
  });

  it("mapCloudEventToLocalEvent brings none down, even from a payload that carries them", () => {
    const row = { id: "c1", name: "x", type: "חתונה", date: "2027-01-02", version: 3, created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-02T00:00:00Z", ...plant({}), payload: plant({ localId: "e1", tables: [], guests: [] }) };
    const out = mapCloudEventToLocalEvent(row);
    for (const k of FLAG_KEYS) expect(keysDeep(out).has(k), k).toBe(false);
  });

  it("the round trip carries none", () => {
    const up = mapLocalEventToCloudPayload(plant(normalizeEvent(plant(base))), "u1");
    const down = normalizeEvent(mapCloudEventToLocalEvent({ id: "c1", ...up, payload: plant(up.payload) }));
    for (const k of FLAG_KEYS) expect(keysDeep(down).has(k), k).toBe(false);
  });
});
