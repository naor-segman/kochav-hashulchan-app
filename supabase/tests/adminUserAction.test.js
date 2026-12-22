import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  handleAdminUserAction, beginErrorResponse, batchesByBucket, BAN_FOREVER, MAX_BODY_BYTES,
} from "../functions/_shared/adminUserAction.js";

/* admin-user-action (176, spec night2 §4.1, §8.4) with fake clients. The SQL
 * half (begin / finish guards, the audit rows) is driven against a real
 * Postgres by qa/adminOps2Sql.mjs; this pins the HTTP half: who gets which
 * status, and the order the service role acts in. */

const ADMIN_ORIGIN = "https://unica-plan-admin.netlify.app";
const USER = "bbbbbbbb-0000-4000-8000-00000000000b";

function setup({ getUser, begin, paths, orphans, remove, updateUser, deleteUser, finish } = {}) {
  const calls = [];
  const rec = (name, ...args) => { calls.push([name, ...args]); };
  const userClient = vi.fn(() => ({
    auth: { getUser: async (jwt) => { rec("getUser", jwt); return getUser ? getUser(jwt) : { data: { user: { id: "admin" } }, error: null }; } },
    rpc: async (fn, args) => { rec("user.rpc", fn, args); return begin ? begin(args) : { data: { audit_id: 7, email: "host@x.test" }, error: null }; },
  }));
  const svc = {
    rpc: async (fn, args) => {
      rec("svc.rpc", fn, args);
      if (fn === "admin_storage_paths_for_user") return paths ? paths(args) : { data: [], error: null };
      if (fn === "admin_orphan_storage_paths") return orphans ? orphans() : { data: [], error: null };
      if (fn === "admin_user_action_finish") return finish ? finish(args) : { data: { conflict: false }, error: null };
      return { data: null, error: { message: "unexpected " + fn } };
    },
    storage: { from: (bucket) => ({ remove: async (names) => { rec("remove", bucket, names.length); return remove ? remove(bucket, names) : { data: [], error: null }; } }) },
    auth: { admin: {
      updateUserById: async (id, attrs) => { rec("updateUserById", id, attrs); return updateUser ? updateUser() : { data: {}, error: null }; },
      deleteUser: async (id) => { rec("deleteUser", id); return deleteUser ? deleteUser() : { data: {}, error: null }; },
    } },
  };
  const log = { error: vi.fn() };
  const deps = { userClient, serviceClient: () => svc, env: { ADMIN_ORIGINS: `${ADMIN_ORIGIN},https://admin.plan.unica-events.co.il` }, log };
  return { calls, deps, log, userClient };
}

const req = (body, { method = "POST", auth = "Bearer header.payload.sig", origin = ADMIN_ORIGIN, raw } = {}) =>
  new Request("https://x.supabase.co/functions/v1/admin-user-action", {
    method,
    headers: { ...(auth ? { Authorization: auth } : {}), ...(origin ? { Origin: origin } : {}), "Content-Type": "application/json" },
    body: method === "POST" || method === "PUT" ? (raw ?? JSON.stringify(body)) : undefined,
  });
const run = async (body, opts, stubs) => {
  const s = setup(stubs);
  const res = await handleAdminUserAction(req(body, opts), s.deps);
  const text = await res.text();
  return { ...s, res, status: res.status, json: text ? JSON.parse(text) : null };
};
const ban = { action: "ban", user_id: USER, confirm_email: "host@x.test" };

describe("request checks", () => {
  it("OPTIONS is the CORS preflight, echoing only an ADMIN_ORIGINS origin", async () => {
    const s = setup();
    const ok = await handleAdminUserAction(req(null, { method: "OPTIONS" }), s.deps);
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(ADMIN_ORIGIN);
    const evil = await handleAdminUserAction(req(null, { method: "OPTIONS", origin: "https://plan.unica-events.co.il.evil.example" }), s.deps);
    expect(evil.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(s.calls).toEqual([]);
  });
  it("the customer origin is not allowed unless ADMIN_ORIGINS lists it", async () => {
    const r = await run(ban, { origin: "https://plan.unica-events.co.il" });
    expect(r.res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
  it("ADMIN_ORIGINS not set: every request → 503 not_configured, readable by the caller, and NOTHING runs", async () => {
    for (const unset of [undefined, "", " , "]) {
      const s = setup();
      s.deps.env = { ADMIN_ORIGINS: unset };
      const pre = await handleAdminUserAction(req(null, { method: "OPTIONS" }), s.deps);
      expect(pre.status).toBe(204);
      expect(pre.headers.get("Access-Control-Allow-Origin")).toBe(ADMIN_ORIGIN);
      const res = await handleAdminUserAction(req(ban), s.deps);
      expect(res.status).toBe(503);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ADMIN_ORIGIN);
      expect(res.headers.get("Vary")).toBe("Origin");
      expect(await res.json()).toEqual({ code: "not_configured" });
      expect(s.calls).toEqual([]);
      expect(s.userClient).not.toHaveBeenCalled();
      expect(s.log.error.mock.calls.flat().join(" ")).toMatch(/ADMIN_ORIGINS/);
    }
  });
  it("ADMIN_ORIGINS set: a foreign origin still gets no header (the branch above is only for unset)", async () => {
    const r = await run(ban, { origin: "https://evil.example" });
    expect(r.res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
  it("GET → 405", async () => {
    const r = await run(null, { method: "GET" });
    expect(r.status).toBe(405);
  });
  it("no Authorization → 401 auth, nothing called", async () => {
    const r = await run(ban, { auth: null });
    expect([r.status, r.json]).toEqual([401, { code: "auth" }]);
    expect(r.calls).toEqual([]);
  });
  it("a body over 2 KB → 413", async () => {
    const r = await run(null, { raw: JSON.stringify({ ...ban, note: "א".repeat(MAX_BODY_BYTES) }) });
    expect(r.status).toBe(413);
    expect(r.calls).toEqual([]);
  });
  it("malformed JSON, an unknown action, a bad uuid, a user on cleanup → 400, never 404", async () => {
    for (const [body, raw] of [[null, "{nope"], [{ action: "nuke", user_id: USER }], [{ action: "ban", user_id: "x' or 1=1" }],
      [{ action: "delete" }], [{ action: "cleanup_orphans", user_id: USER }], [null, "[]"]]) {
      const r = await run(body, raw ? { raw } : {});
      expect(r.status, JSON.stringify(body ?? raw)).toBe(400);
      expect(r.calls).toEqual([]);
    }
  });
  it("Auth refuses the token (deleted / banned caller) → 401, begin never runs", async () => {
    const r = await run(ban, {}, { getUser: () => ({ data: { user: null }, error: { message: "User not found" } }) });
    expect(r.status).toBe(401);
    expect(r.calls.map((c) => c[0])).toEqual(["getUser"]);
  });
  it("passes the bearer token itself to getUser and the header to the user client", async () => {
    const r = await run(ban);
    expect(r.calls[0]).toEqual(["getUser", "header.payload.sig"]);
    expect(r.userClient).toHaveBeenCalledWith("Bearer header.payload.sig");
  });
});

describe("begin errors map to status and code — never 404", () => {
  const cases = [
    [{ code: "42501", message: "mfa required" }, 403, { code: "mfa" }],
    [{ code: "42501", message: "admin only" }, 403, { code: "forbidden" }],
    [{ code: "22023", message: "האימייל שהוקלד לא תואם" }, 422, { code: "invalid", message: "האימייל שהוקלד לא תואם" }],
    [{ code: "P0002", message: "not found" }, 422, { code: "not_found" }],
    [{ code: "PGRST202", message: "Could not find the function" }, 503, { code: "not_migrated" }],
    [{ code: "PGRST303", message: "JWT expired" }, 401, { code: "auth" }],
    [{ code: "XX000", message: "boom" }, 500, { code: "failed", message: "הפעולה לא הושלמה" }],
  ];
  for (const [err, status, body] of cases) {
    it(`${err.code} ${err.message} → ${status}`, async () => {
      const r = await run(ban, {}, { begin: () => ({ data: null, error: err }) });
      expect([r.status, r.json]).toEqual([status, body]);
      expect(r.calls.some((c) => c[0] === "updateUserById" || c[0] === "svc.rpc")).toBe(false);
    });
  }
  it("beginErrorResponse never answers 404 for any code", () => {
    for (const code of ["42501", "22023", "P0002", "PGRST202", "42883", "PGRST301", "", "404", "PGRST116"]) {
      expect(beginErrorResponse({ code, message: "x" })[0]).not.toBe(404);
    }
  });
  it("begin gets the action, user, typed email and note", async () => {
    const r = await run({ ...ban, note: "בקשת לקוח" });
    expect(r.calls.find((c) => c[0] === "user.rpc")).toEqual(["user.rpc", "admin_user_action_begin",
      { p_action: "ban", p_user: USER, p_confirm_email: "host@x.test", p_note: "בקשת לקוח" }]);
  });
});

describe("the service-role action", () => {
  it("ban: updateUserById with a hundred-year ban, then finish ok", async () => {
    const r = await run(ban);
    expect(r.calls.find((c) => c[0] === "updateUserById")).toEqual(["updateUserById", USER, { ban_duration: BAN_FOREVER }]);
    expect(BAN_FOREVER).toBe("876000h");
    expect(r.calls.find((c) => c[1] === "admin_user_action_finish")[2]).toEqual({ p_audit_id: 7, p_ok: true, p_detail: { files_removed: 0, error: null } });
    expect([r.status, r.json]).toEqual([200, { ok: true, action: "ban", files_removed: 0 }]);
  });
  it("unban: ban_duration none", async () => {
    const r = await run({ ...ban, action: "unban" });
    expect(r.calls.find((c) => c[0] === "updateUserById")[2]).toEqual({ ban_duration: "none" });
    expect(r.status).toBe(200);
  });
  it("delete: files in batches of ≤ 1000 per bucket, ALL before deleteUser", async () => {
    const rows = [
      ...Array.from({ length: 2500 }, (_, i) => ({ bucket_id: "event-site", name: `e1/${i}.jpg` })),
      ...Array.from({ length: 3 }, (_, i) => ({ bucket_id: "vendor-files", name: `e1/v/${i}.pdf` })),
    ];
    const r = await run({ ...ban, action: "delete" }, {}, { paths: () => ({ data: rows, error: null }) });
    const order = r.calls.filter((c) => c[0] === "remove" || c[0] === "deleteUser");
    expect(order).toEqual([["remove", "event-site", 1000], ["remove", "event-site", 1000], ["remove", "event-site", 500],
      ["remove", "vendor-files", 3], ["deleteUser", USER]]);
    expect(r.calls.find((c) => c[1] === "admin_storage_paths_for_user")[2]).toEqual({ p_user: USER });
    expect([r.status, r.json]).toEqual([200, { ok: true, action: "delete", files_removed: 2503 }]);
  });
  it("delete: a removal failure stops — no deleteUser, finish ok=false, 500", async () => {
    const rows = [{ bucket_id: "event-site", name: "e1/a.jpg" }, { bucket_id: "vendor-files", name: "e1/v/b.pdf" }];
    const r = await run({ ...ban, action: "delete" }, {}, {
      paths: () => ({ data: rows, error: null }),
      remove: (bucket) => bucket === "vendor-files" ? { data: null, error: { message: "storage down" } } : { data: [], error: null },
    });
    expect(r.calls.some((c) => c[0] === "deleteUser")).toBe(false);
    const fin = r.calls.find((c) => c[1] === "admin_user_action_finish")[2];
    expect(fin.p_ok).toBe(false);
    expect(fin.p_detail.files_removed).toBe(1);
    expect(fin.p_detail.error).toMatch(/storage down/);
    expect(r.status).toBe(500);
    expect(r.json).toMatchObject({ code: "failed", files_removed: 1 });
  });
  it("delete: a missing bucket counts as empty", async () => {
    const r = await run({ ...ban, action: "delete" }, {}, {
      paths: () => ({ data: [{ bucket_id: "event-album", name: "e1/x.jpg" }], error: null }),
      remove: () => ({ data: null, error: { message: "Bucket not found", statusCode: "404" } }),
    });
    expect(r.calls.some((c) => c[0] === "deleteUser")).toBe(true);
    expect(r.status).toBe(200);
  });
  it("delete: the path lookup failing stops before anything is removed", async () => {
    const r = await run({ ...ban, action: "delete" }, {}, { paths: () => ({ data: null, error: { message: "permission denied" } }) });
    expect(r.calls.some((c) => c[0] === "remove" || c[0] === "deleteUser")).toBe(false);
    expect(r.status).toBe(500);
  });
  it("delete: Auth refusing the delete → .failed, 500", async () => {
    const r = await run({ ...ban, action: "delete" }, {}, { deleteUser: () => ({ data: null, error: { message: "db error" } }) });
    expect(r.calls.find((c) => c[1] === "admin_user_action_finish")[2].p_ok).toBe(false);
    expect(r.status).toBe(500);
  });
  it("cleanup_orphans removes the orphan paths and never calls deleteUser or updateUserById", async () => {
    const r = await run({ action: "cleanup_orphans" }, {}, {
      orphans: () => ({ data: [{ bucket_id: "event-site", name: "x/1.jpg" }, { bucket_id: "event-site", name: "x/2.jpg" }], error: null }),
    });
    expect(r.calls.some((c) => c[0] === "deleteUser" || c[0] === "updateUserById")).toBe(false);
    expect(r.calls.find((c) => c[0] === "user.rpc")[2]).toEqual({ p_action: "cleanup_orphans", p_user: null, p_confirm_email: null, p_note: null });
    expect([r.status, r.json]).toEqual([200, { ok: true, action: "cleanup_orphans", files_removed: 2 }]);
  });
  it("a finish failure still returns the action's result, with audit_incomplete, and logs it", async () => {
    const r = await run(ban, {}, { finish: () => ({ data: null, error: { message: "finish down" } }) });
    expect([r.status, r.json]).toEqual([200, { ok: true, action: "ban", files_removed: 0, audit_incomplete: true }]);
    expect(r.log.error).toHaveBeenCalled();
  });
  it("no response anywhere is a 404", async () => {
    const statuses = [];
    for (const body of [ban, { ...ban, action: "delete" }, { action: "cleanup_orphans" }, { action: "x" }]) {
      statuses.push((await run(body)).status);
      statuses.push((await run(body, {}, { begin: () => ({ data: null, error: { code: "P0002", message: "not found" } }) })).status);
    }
    expect(statuses).not.toContain(404);
  });
});

describe("batchesByBucket", () => {
  it("drops malformed rows and keeps buckets apart", () => {
    expect(batchesByBucket([{ bucket_id: "a", name: "1" }, null, { bucket_id: "b", name: "2" }, { bucket_id: "a" }, { bucket_id: "a", name: "3" }], 1000))
      .toEqual([{ bucket: "a", names: ["1", "3"] }, { bucket: "b", names: ["2"] }]);
  });
});

describe("the Deno wrapper", () => {
  const src = readFileSync(new URL("../functions/admin-user-action/index.ts", import.meta.url), "utf8");
  it("uses the pinned supabase-js and the shared handler, CORS from ADMIN_ORIGINS", () => {
    expect(src).toMatch(/esm\.sh\/@supabase\/supabase-js@2\.117\.2/);
    expect(src).toMatch(/from "\.\.\/_shared\/adminUserAction\.js"/);
    expect(src).toMatch(/ADMIN_ORIGINS/);
    expect(src).not.toMatch(/APP_ORIGINS/);
  });
  it("with no ADMIN_ORIGINS secret it falls back to the panel's own origins (14.12)", () => {
    expect(src).toMatch(/Deno\.env\.get\("ADMIN_ORIGINS"\) \|\| DEFAULT_ADMIN_ORIGINS/);
    const m = src.match(/DEFAULT_ADMIN_ORIGINS =\s*"([^"]+)"/);
    expect(m && m[1].split(",")).toEqual([
      "https://unica-plan-admin.netlify.app", "https://admin.plan.unica-events.co.il", "https://plan.unica-events.co.il",
    ]);
  });
  it("config.toml verifies the JWT for it", () => {
    const toml = readFileSync(new URL("../config.toml", import.meta.url), "utf8");
    expect(toml).toMatch(/\[functions\.admin-user-action\]\s*\nverify_jwt = true/);
  });
});

describe("confirm_email / change_email (195.7b)", () => {
  const base = { user_id: USER, confirm_email: "host@x.test" };
  it("confirm_email: begin under the admin's JWT, then Auth marks the address confirmed, then finish", async () => {
    const r = await run({ action: "confirm_email", ...base });
    expect(r.status).toBe(200);
    const begin = r.calls.find((c) => c[0] === "user.rpc");
    expect(begin[2]).toEqual({ p_action: "confirm_email", p_user: USER, p_confirm_email: "host@x.test", p_note: null });
    expect(r.calls.map((c) => c[0])).toEqual(["getUser", "user.rpc", "updateUserById", "svc.rpc"]);
    expect(r.calls.find((c) => c[0] === "updateUserById")[2]).toEqual({ email_confirm: true });
  });
  it("change_email: the address Auth gets is begin's NORMALISED one, never the raw body", async () => {
    const r = await run({ action: "change_email", ...base, new_email: "  New@X.test " }, undefined, {
      begin: () => ({ data: { audit_id: 9, email: "host@x.test", new_email: "new@x.test" }, error: null }),
    });
    expect(r.status).toBe(200);
    expect(r.calls.find((c) => c[0] === "user.rpc")[2].p_new_email).toBe("  New@X.test ");
    expect(r.calls.find((c) => c[0] === "updateUserById")[2]).toEqual({ email: "new@x.test", email_confirm: true });
    expect(r.calls.find((c) => c[0] === "svc.rpc")[2]).toMatchObject({ p_audit_id: 9, p_ok: true });
  });
  it("change_email without a new address is refused before anything runs", async () => {
    const r = await run({ action: "change_email", ...base });
    expect(r.status).toBe(400);
    expect(r.calls).toEqual([]);
  });
  it("change_email: a refusal in SQL (address taken) is 422 with the server's Hebrew, and Auth is never called", async () => {
    const r = await run({ action: "change_email", ...base, new_email: "taken@x.test" }, undefined, {
      begin: () => ({ data: null, error: { code: "22023", message: "כבר יש חשבון עם המייל הזה" } }),
    });
    expect(r.status).toBe(422);
    expect(r.json).toEqual({ code: "invalid", message: "כבר יש חשבון עם המייל הזה" });
    expect(r.calls.some((c) => c[0] === "updateUserById")).toBe(false);
  });
  it("change_email: Auth refusing writes .failed and answers 500", async () => {
    const r = await run({ action: "change_email", ...base, new_email: "n@x.test" }, undefined, {
      begin: () => ({ data: { audit_id: 9, new_email: "n@x.test" }, error: null }),
      updateUser: () => ({ data: null, error: { message: "email exists" } }),
    });
    expect(r.status).toBe(500);
    expect(r.calls.find((c) => c[0] === "svc.rpc")[2]).toMatchObject({ p_ok: false });
  });
  it("the other actions do not send p_new_email (a server on the old begin keeps working)", async () => {
    const r = await run({ action: "ban", ...base, new_email: "x@y.z" });
    expect(Object.keys(r.calls.find((c) => c[0] === "user.rpc")[2])).not.toContain("p_new_email");
  });
});
