import { describe, it, expect, vi } from "vitest";

/* The admin RPC helper (176, spec §6.2, §10.5): one AdminRpcError kind per
 * server answer, so no screen parses PostgREST codes itself. Every row below
 * is a real shape: PostgREST returns {code, message, details, hint} with an
 * HTTP status, and supabase-js turns a failed fetch into status 0. */
vi.mock("../../lib/supabase.js", () => ({ supabase: null }));
const { rpc, AdminRpcError, classifyRpcError, rpcErrorMessage, RPC_KINDS } = await import("./adminRpc.js");

const answering = (res) => ({ rpc: vi.fn(async () => res) });

describe("classifyRpcError", () => {
  const cases = [
    ["a function that is not on the server yet (PostgREST)", { code: "PGRST202", message: "Could not find the function public.admin_overview without parameters in the schema cache" }, 404, "notMigrated"],
    ["undefined_function from Postgres", { code: "42883", message: "function public.admin_overview() does not exist" }, 404, "notMigrated"],
    ["not an admin", { code: "42501", message: "admin only" }, 403, "forbidden"],
    ["anon / no grant", { code: "42501", message: "permission denied for function admin_overview" }, 401, "forbidden"],
    ["MFA required", { code: "42501", message: "mfa required" }, 403, "mfa"],
    ["out of bounds, with the server's Hebrew", { code: "22023", message: "זיהויי AI לאירוע: בין 1 ל־1000" }, 400, "invalid"],
    ["gone", { code: "P0002", message: "not found" }, 404, "notFound"],
    ["JWT expired", { code: "PGRST303", message: "JWT expired" }, 401, "auth"],
    ["a bare 401", { message: "Unauthorized" }, 401, "auth"],
    ["offline (supabase-js status 0)", { message: "TypeError: Failed to fetch", code: "" }, 0, "network"],
    ["the 15 s deadline", { name: "TimeoutError", message: "The operation was aborted due to timeout" }, 0, "network"],
    ["Safari offline", { message: "Load failed" }, undefined, "network"],
    ["a server bug", { code: "XX000", message: "internal error" }, 500, "other"],
    ["a unique violation", { code: "23505", message: "duplicate key" }, 409, "other"],
  ];
  for (const [label, err, status, kind] of cases) {
    it(`${label} → ${kind}`, () => expect(classifyRpcError(err, status)).toBe(kind));
  }
});

describe("rpc()", () => {
  it("resolves with the function's data and passes name and args through", async () => {
    const client = answering({ data: { users: { total: 3 } }, error: null, status: 200 });
    await expect(rpc("admin_overview", { p: 1 }, { client })).resolves.toEqual({ users: { total: 3 } });
    expect(client.rpc).toHaveBeenCalledWith("admin_overview", { p: 1 });
  });

  it("rejects with a typed error carrying code, message and the function name", async () => {
    const client = answering({ data: null, error: { code: "22023", message: "הערה: עד 2000 תווים", details: null }, status: 400 });
    const err = await rpc("admin_set_note", {}, { client }).catch(e => e);
    expect(err).toBeInstanceOf(AdminRpcError);
    expect([err.kind, err.code, err.message, err.fn]).toEqual(["invalid", "22023", "הערה: עד 2000 תווים", "admin_set_note"]);
  });

  it("an answer of {conflict: true} is a conflict error, with the server's data kept", async () => {
    const client = answering({ data: { conflict: true, updated_at: "2026-12-13T00:00:00Z" }, error: null, status: 200 });
    const err = await rpc("admin_set_caps", {}, { client }).catch(e => e);
    expect(err.kind).toBe("conflict");
    expect(err.data.updated_at).toBe("2026-12-13T00:00:00Z");
  });

  it("{conflict: false} is data, not an error", async () => {
    const client = answering({ data: { conflict: false, audit_id: 7 }, error: null, status: 200 });
    await expect(rpc("admin_set_caps", {}, { client })).resolves.toEqual({ conflict: false, audit_id: 7 });
  });

  it("an undo that came too late is a conflict with its reason", async () => {
    const client = answering({ data: { conflict: true, reason: "expired" }, error: null, status: 200 });
    const err = await rpc("admin_undo", { p_audit_id: 1 }, { client }).catch(e => e);
    expect([err.kind, err.message]).toEqual(["conflict", "expired"]);
  });

  it("a thrown fetch is a network error", async () => {
    const client = { rpc: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) };
    expect((await rpc("admin_overview", {}, { client }).catch(e => e)).kind).toBe("network");
  });

  it("no client (site not configured) rejects instead of crashing", async () => {
    const err = await rpc("admin_overview").catch(e => e);
    expect([err.kind, err.code]).toEqual(["other", "not_configured"]);
  });

  it("arrays and nulls are data", async () => {
    await expect(rpc("admin_list_admins", {}, { client: answering({ data: [], error: null }) })).resolves.toEqual([]);
    await expect(rpc("admin_set_note", {}, { client: answering({ data: null, error: null }) })).resolves.toBeNull();
  });
});

describe("rpcErrorMessage", () => {
  it("has a Hebrew sentence for every kind, and the server's own words for invalid", () => {
    for (const kind of RPC_KINDS) {
      const m = rpcErrorMessage(new AdminRpcError(kind, { message: "x" }));
      expect(m, kind).toMatch(/[א-ת]|^x$/);
    }
    expect(rpcErrorMessage(new AdminRpcError("invalid", { message: "גודל אירוע: בין 1 ל־32 MB" }))).toBe("גודל אירוע: בין 1 ל־32 MB");
    expect(rpcErrorMessage(new AdminRpcError("notMigrated"))).toBe("החלק הזה יעבוד אחרי עדכון השרת (מחכה לאישור שלכם).");
    // spec night2 §0.2 — an edge function that is not deployed yet.
    expect(rpcErrorMessage(new AdminRpcError("notDeployed"))).toBe("הפעולה הזאת תעבוד אחרי הפעלת הפונקציה בשרת (מחכה לאישור שלכם).");
    expect(rpcErrorMessage(new Error("plain"))).toBe("משהו השתבש. נסו שוב.");
  });

  it("no message names the vendor or a variable (spec §0.7)", () => {
    for (const kind of RPC_KINDS) expect(rpcErrorMessage(new AdminRpcError(kind))).not.toMatch(/Supabase|Stripe|VITE_|PGRST|SQL/);
  });
});
