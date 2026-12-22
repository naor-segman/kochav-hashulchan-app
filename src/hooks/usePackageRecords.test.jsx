// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

/* The read of the package's numbers (195.8). The rule that matters: anything
 * short of a clean answer is "not known" — a paid event whose read failed must
 * not be measured against the free package's 100. */

vi.mock("../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: false }));
const { fetchEventRecords } = await import("./usePackageRecords.js");

const client = (answer) => ({ rpc: vi.fn(async (name, args) => (typeof answer === "function" ? answer(name, args) : answer)) });

describe("fetchEventRecords", () => {
  it("asks event_records for the CLOUD id and reads the three numbers", async () => {
    const c = client({ data: { plan: "pro", purchased: 300, override: 400 }, error: null });
    const r = await fetchEventRecords("cloud-1", c);
    expect(c.rpc).toHaveBeenCalledWith("event_records", { p_event: "cloud-1" });
    expect(r).toEqual({ ready: true, plan: "pro", purchased: 300, override: 400 });
  });
  it("a free event with no purchase row", async () => {
    const r = await fetchEventRecords("c", client({ data: { plan: "free", purchased: null, override: null }, error: null }));
    expect(r).toEqual({ ready: true, plan: "free", purchased: null, override: null });
  });
  it("an error (the migration not applied yet) → not known", async () => {
    const r = await fetchEventRecords("c", client({ data: null, error: { code: "PGRST202" } }));
    expect(r.ready).toBe(false);
  });
  it("null (not the owner) → not known", async () => {
    expect((await fetchEventRecords("c", client({ data: null, error: null }))).ready).toBe(false);
  });
  it("a throw → not known", async () => {
    expect((await fetchEventRecords("c", { rpc: async () => { throw new Error("offline"); } })).ready).toBe(false);
  });
  it("no client or no cloud id → not known, no call", async () => {
    expect((await fetchEventRecords("c", null)).ready).toBe(false);
    const c = client({ data: {}, error: null });
    expect((await fetchEventRecords(null, c)).ready).toBe(false);
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("junk numbers are dropped", async () => {
    const r = await fetchEventRecords("c", client({ data: { plan: "pro", purchased: "300", override: 1.5 }, error: null }));
    expect(r).toEqual({ ready: true, plan: "pro", purchased: null, override: null });
  });
});
