import { describe, it, expect, vi } from "vitest";
import { handleAccountDelete } from "../functions/_shared/accountDelete.js";

/* account-delete (195.7b) with fake clients. The SQL guards (the typed word,
 * admins, paid purchases, the audit row) are on a real Postgres in
 * qa/supportToolsSql.mjs; this pins the HTTP half and the order. */

const APP = "https://plan.unica-events.co.il";
const ME = "bbbbbbbb-0000-4000-8000-00000000000b";

function setup({ user = { id: ME }, begin, paths, remove, deleteUser } = {}) {
  const calls = [];
  const rec = (...a) => calls.push(a);
  const userClient = vi.fn(() => ({
    auth: { getUser: async () => (user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "x" } }) },
    rpc: async (fn, args) => { rec("user.rpc", fn, args); return begin ? begin(args) : { data: { audit_id: 5 }, error: null }; },
  }));
  const svc = {
    rpc: async (fn, args) => {
      rec("svc.rpc", fn, args);
      if (fn === "admin_storage_paths_for_user") return paths ? paths(args) : { data: [{ bucket_id: "event-site", name: "e1/a.jpg" }], error: null };
      if (fn === "admin_user_action_finish") return { data: { conflict: false }, error: null };
      return { data: null, error: { message: "unexpected" } };
    },
    storage: { from: (b) => ({ remove: async (names) => { rec("remove", b, names); return remove ? remove() : { data: [], error: null }; } }) },
    auth: { admin: { deleteUser: async (id) => { rec("deleteUser", id); return deleteUser ? deleteUser() : { data: {}, error: null }; } } },
  };
  return { calls, deps: { userClient, serviceClient: () => svc, env: {}, log: { error: vi.fn() } } };
}
const req = (body, { auth = "Bearer a.b.c", method = "POST" } = {}) => new Request("https://x.supabase.co/functions/v1/account-delete", {
  method, headers: { ...(auth ? { Authorization: auth } : {}), Origin: APP, "Content-Type": "application/json" },
  body: method === "POST" ? JSON.stringify(body) : undefined,
});
const run = async (body, opts, stubs) => {
  const s = setup(stubs);
  const res = await handleAccountDelete(req(body, opts), s.deps);
  return { ...s, res, status: res.status, json: await res.json().catch(() => null) };
};

describe("account-delete", () => {
  it("files first, then the Auth user, then finish — and always the CALLER's own id", async () => {
    const r = await run({ confirm: "מחיקה", user_id: "someone-else" });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, files_removed: 1 });
    expect(r.calls.map((c) => c[0] + (c[1] && typeof c[1] === "string" && c[0] !== "remove" && c[0] !== "deleteUser" ? ":" + c[1] : ""))).toEqual([
      "user.rpc:account_delete_begin", "svc.rpc:admin_storage_paths_for_user", "remove", "deleteUser", "svc.rpc:admin_user_action_finish",
    ]);
    expect(r.calls.find((c) => c[0] === "deleteUser")[1]).toBe(ME);
    expect(r.calls.find((c) => c[1] === "admin_storage_paths_for_user")[2]).toEqual({ p_user: ME });
    expect(r.calls.find((c) => c[1] === "account_delete_begin")[2]).toEqual({ p_confirm: "מחיקה" });
  });
  it("a file that will not go: the account is NOT deleted, finish says failed, 500", async () => {
    const r = await run({ confirm: "מחיקה" }, undefined, { remove: () => ({ data: null, error: { message: "boom" } }) });
    expect(r.status).toBe(500);
    expect(r.calls.some((c) => c[0] === "deleteUser")).toBe(false);
    expect(r.calls.at(-1)[2]).toMatchObject({ p_audit_id: 5, p_ok: false });
  });
  it("the server's refusal (wrong word, paid purchase) is 422 with its Hebrew, and nothing is deleted", async () => {
    const r = await run({ confirm: "x" }, undefined, { begin: () => ({ data: null, error: { code: "22023", message: "כדי למחוק, הקלידו את המילה: מחיקה" } }) });
    expect(r.status).toBe(422);
    expect(r.json.message).toContain("מחיקה");
    expect(r.calls.length).toBe(1);
  });
  it("no JWT → 401; no `confirm` → 400; GET → 405", async () => {
    expect((await run({ confirm: "מחיקה" }, { auth: null })).status).toBe(401);
    expect((await run({})).status).toBe(400);
    expect((await run(null, { method: "GET" })).status).toBe(405);
  });
  it("not migrated → 503, never 404", async () => {
    const r = await run({ confirm: "מחיקה" }, undefined, { begin: () => ({ data: null, error: { code: "PGRST202" } }) });
    expect(r.status).toBe(503);
  });
});
