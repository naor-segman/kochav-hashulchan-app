import { describe, it, expect, vi, afterEach } from "vitest";
import { autoAssign } from "./seating.js";

/* 192 P-04: the run goes to a worker so the page stays live — and must give
 * exactly what the synchronous engine gives, worker or not. */
const guests = Array.from({ length: 30 }, (_, i) => ({ id: "g" + i, name: "אורח " + i, count: 1 + (i % 3), side: i % 2 ? "bride" : "groom", group: ["משפחה", "עבודה"][i % 2], rsvp: "confirmed" }));
const tables = Array.from({ length: 6 }, (_, i) => ({ id: "t" + i, name: "שולחן " + (i + 1), capacity: 10 }));
const constraints = [{ id: "c1", type: "apart", guestA: "g1", guestB: "g3" }];
const args = [guests, tables, constraints, {}, null, []];

const load = async () => { vi.resetModules(); return (await import("./autoAssignAsync.js")).autoAssignAsync; };
afterEach(() => { delete globalThis.Worker; });

describe("autoAssignAsync", () => {
  it("with no Worker, runs here and gives the engine's result", async () => {
    const run = await load();
    expect(await run(...args)).toEqual(autoAssign(...args));
  });

  it("posts the arguments to a worker and resolves with its answer", async () => {
    const posted = [];
    globalThis.Worker = class {
      constructor(url, opts) { this.url = String(url); this.opts = opts; }
      postMessage(msg) {
        posted.push({ url: this.url, type: this.opts?.type, msg });
        // The worker runs the same pure function on a clone.
        const clone = structuredClone(msg);
        queueMicrotask(() => this.onmessage({ data: { id: clone.id, result: autoAssign(...clone.args) } }));
      }
      terminate() {}
    };
    const run = await load();
    const out = await run(...args);
    expect(out).toEqual(autoAssign(...args));
    expect(posted).toHaveLength(1);
    expect(posted[0].url).toMatch(/seatingWorker/);
    expect(posted[0].type).toBe("module");
  });

  it("a worker that cannot start → the result is computed here", async () => {
    globalThis.Worker = class { constructor() { throw new Error("blocked"); } };
    const run = await load();
    expect(await run(...args)).toEqual(autoAssign(...args));
  });

  it("a worker that dies mid-run → the waiting run is computed here", async () => {
    globalThis.Worker = class {
      postMessage() { queueMicrotask(() => this.onerror({ preventDefault() {} })); }
      terminate() {}
    };
    const run = await load();
    expect(await run(...args)).toEqual(autoAssign(...args));
  });
});
