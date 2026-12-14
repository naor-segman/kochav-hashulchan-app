import { describe, it, expect, vi } from "vitest";

/* invokeAdminAction (176, spec night2 §4.3, §8.4): every answer of the
 * admin-user-action function — and of a server where it is not deployed yet —
 * becomes one AdminRpcError kind. The error objects below are the real
 * functions-js 2.106.1 classes, so `error.context` is a real Response. */
vi.mock("../../lib/supabase.js", () => ({ supabase: null }));
const { invokeAdminAction, classifyFunctionError } = await import("./adminFunctions.js");
const { AdminRpcError, rpcErrorMessage } = await import("./adminRpc.js");
const { FunctionsHttpError, FunctionsFetchError, FunctionsRelayError } = await import("@supabase/functions-js");

const respond = (status, body) => new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const httpError = (status, body) => {
  const response = respond(status, body);
  return { data: null, error: new FunctionsHttpError(response), response };
};
const client = (res) => ({ functions: { invoke: vi.fn(async () => (typeof res === "function" ? res() : res)) } });
const kindOf = async (res) => {
  try {
    await invokeAdminAction("ban", { user_id: "u", confirm_email: "a@b.c" }, { client: client(res) });
    return "resolved";
  } catch (e) {
    expect(e).toBeInstanceOf(AdminRpcError);
    return e;
  }
};

describe("invokeAdminAction — status → kind", () => {
  const cases = [
    ["the platform's 404 for an undeployed function", 404, { code: "NOT_FOUND", message: "Requested function was not found" }, "notDeployed"],
    ["a 404 with no body", 404, undefined, "notDeployed"],
    ["401 (lapsed session, or the platform's JWT check)", 401, { code: "auth" }, "auth"],
    ["the platform's own 401", 401, { msg: "Invalid JWT" }, "auth"],
    ["403 mfa", 403, { code: "mfa" }, "mfa"],
    ["403 forbidden", 403, { code: "forbidden" }, "forbidden"],
    ["422 invalid", 422, { code: "invalid", message: "האימייל שהוקלד לא תואם" }, "invalid"],
    ["422 not_found", 422, { code: "not_found" }, "notFound"],
    ["503 not_migrated", 503, { code: "not_migrated" }, "notMigrated"],
    ["503 not_configured (deployed without ADMIN_ORIGINS)", 503, { code: "not_configured" }, "notDeployed"],
    ["500 failed", 500, { code: "failed", message: "הפעולה לא הושלמה", files_removed: 2 }, "other"],
    ["413", 413, { code: "too_large" }, "other"],
    ["a 503 that is not ours", 503, { message: "upstream" }, "other"],
  ];
  for (const [label, status, body, kind] of cases) {
    it(`${label} → ${kind}`, async () => {
      const e = await kindOf(httpError(status, body));
      expect(e.kind).toBe(kind);
    });
  }
  it("invalid keeps the server's Hebrew message, which the screen shows as is", async () => {
    const e = await kindOf(httpError(422, { code: "invalid", message: "החשבון כבר חסום" }));
    expect(rpcErrorMessage(e)).toBe("החשבון כבר חסום");
  });
  it("notDeployed reads the §0.2 sentence", async () => {
    const e = await kindOf(httpError(404, { code: "NOT_FOUND" }));
    expect(rpcErrorMessage(e)).toBe("הפעולה הזאת תעבוד אחרי הפעלת הפונקציה בשרת (מחכה לאישור שלכם).");
  });
  it("500 keeps files_removed in data (a failed delete may have removed files)", async () => {
    const e = await kindOf(httpError(500, { code: "failed", message: "הפעולה לא הושלמה", files_removed: 2 }));
    expect(e.data.files_removed).toBe(2);
  });
  it("a fetch failure → network", async () => {
    expect((await kindOf({ data: null, error: new FunctionsFetchError(new TypeError("Failed to fetch")) })).kind).toBe("network");
  });
  it("invoke itself throwing → network", async () => {
    expect((await kindOf(() => { throw new TypeError("Load failed"); })).kind).toBe("network");
  });
  it("a relay error → other", async () => {
    expect((await kindOf({ data: null, error: new FunctionsRelayError(respond(502, {})), response: respond(502, {}) })).kind).toBe("other");
  });
  it("a 200 that is not {ok: true} is never success", async () => {
    expect((await kindOf({ data: { ok: false }, error: null })).kind).toBe("other");
    expect((await kindOf({ data: null, error: null })).kind).toBe("other");
  });
});

describe("invokeAdminAction — the request", () => {
  it("resolves with the body and sends {action, ...args} to admin-user-action", async () => {
    const c = client({ data: { ok: true, action: "delete", files_removed: 3 }, error: null });
    await expect(invokeAdminAction("delete", { user_id: "u1", confirm_email: "a@b.c", note: "n" }, { client: c }))
      .resolves.toEqual({ ok: true, action: "delete", files_removed: 3 });
    expect(c.functions.invoke).toHaveBeenCalledWith("admin-user-action", { body: { action: "delete", user_id: "u1", confirm_email: "a@b.c", note: "n" } });
  });
  it("refuses an unknown action without calling the server", async () => {
    const c = client({ data: { ok: true }, error: null });
    await expect(invokeAdminAction("nuke", {}, { client: c })).rejects.toBeInstanceOf(AdminRpcError);
    expect(c.functions.invoke).not.toHaveBeenCalled();
  });
  it("no client → other, not a crash", async () => {
    await expect(invokeAdminAction("ban", {}, { client: null })).rejects.toMatchObject({ kind: "other" });
  });
});

describe("classifyFunctionError", () => {
  it("a 404 carrying one of OUR codes is not 'not deployed' (we never send 404, so it is a bug)", () => {
    expect(classifyFunctionError(404, { code: "not_found" })).toBe("other");
    expect(classifyFunctionError(404, { code: "NOT_FOUND" })).toBe("notDeployed");
  });
  it("status 0 → network", () => expect(classifyFunctionError(0, null)).toBe("network"));
});
