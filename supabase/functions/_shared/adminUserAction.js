/**
 * admin-user-action — block, unblock or delete a customer, or remove orphaned
 * files (WORKPLAN 176, spec night2 §4.1, decision D1).
 *
 * Plain JavaScript on purpose, like cors.js and purgePaths.js: the Deno
 * function (../admin-user-action/index.ts) is a thin wrapper that builds the
 * real clients, and supabase/tests/adminUserAction.test.js drives this file
 * with fake ones.
 *
 * THE FLOW — three steps, two audit rows, the admin always the actor:
 *   1. The caller's JWT is checked against Auth (`getUser`): a deleted or
 *      banned admin fails here, not only a bad signature.
 *   2. `admin_user_action_begin` runs UNDER THAT JWT. admin_assert('write')
 *      (and aal2 once he has a verified factor) gates it in SQL, the guards
 *      refuse self / admin targets / a wrong email / a paid purchase, and the
 *      audit row with the `before` snapshot is written. The service-role key
 *      never decides who may do this.
 *   3. The service role acts (Auth admin API, Storage API), then
 *      `admin_user_action_finish` writes `.done` or `.failed`.
 *
 * DELETE IS FILES BEFORE ROWS. Every object under the user's events is removed
 * first; if any removal fails, the account is NOT deleted and finish records
 * `.failed`. A retry is safe (removing an already-removed key is not an
 * error). The reverse order would leave public photos reachable by URL with
 * nothing left that knows they exist.
 *
 * STATUS CODES. 404 is never sent: an undeployed function answers 404, and the
 * panel tells "not deployed yet" from everything else by exactly that
 * (src/admin/lib/adminFunctions.js). A missing customer is 422 not_found.
 *
 * CONFIRM / CHANGE EMAIL (WORKPLAN 195.7b, 22.12). confirm_email marks the
 * address confirmed for a customer whose confirmation mail never arrived;
 * change_email replaces the address — ADMIN ONLY, the owner's decision
 * ("רק אני"): the customer has no way to do it. The new address is the one
 * begin NORMALISED and checked (format, not taken by another account), never
 * the raw body. Both are confirmed on the spot: the owner has spoken to the
 * customer, which is the confirmation.
 *
 * @typedef {{ userClient: (authHeader: string) => any, serviceClient: () => any,
 *             env: { ADMIN_ORIGINS?: string }, log?: { error: Function } }} Deps
 */
import { corsHeaders } from "./cors.js";

export const ADMIN_ACTIONS = ["ban", "unban", "delete", "cleanup_orphans", "confirm_email", "change_email"];
/** GoTrue's ban is a duration; a hundred years is "until unblocked". */
export const BAN_FOREVER = "876000h";
export const MAX_BODY_BYTES = 2048;
/** Storage's remove() takes up to 1000 keys per call. */
export const REMOVE_BATCH = 1000;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FAILED_MESSAGE = "הפעולה לא הושלמה";

/** True when the ADMIN_ORIGINS secret names at least one origin. */
export function adminOriginsConfigured(value) {
  return String(value ?? "").split(",").some((o) => o.trim() !== "");
}

/** The response for a refused begin. Never 404 (see above). */
export function beginErrorResponse(error) {
  const code = String(error?.code ?? "");
  const message = String(error?.message ?? "");
  if (code === "42501") {
    return /mfa required/i.test(message) ? [403, { code: "mfa" }] : [403, { code: "forbidden" }];
  }
  if (code === "22023") return [422, { code: "invalid", message }];
  if (code === "P0002") return [422, { code: "not_found" }];
  if (code === "PGRST202" || code === "42883") return [503, { code: "not_migrated" }];
  if (code === "PGRST301" || code === "PGRST302" || code === "PGRST303") return [401, { code: "auth" }];
  return [500, { code: "failed", message: FAILED_MESSAGE }];
}

/** Group {bucket_id, name} rows into per-bucket batches of at most `size`. */
export function batchesByBucket(rows, size = REMOVE_BATCH) {
  const byBucket = new Map();
  for (const r of rows ?? []) {
    if (!r || typeof r.bucket_id !== "string" || typeof r.name !== "string") continue;
    if (!byBucket.has(r.bucket_id)) byBucket.set(r.bucket_id, []);
    byBucket.get(r.bucket_id).push(r.name);
  }
  const out = [];
  for (const [bucket, names] of byBucket) {
    for (let i = 0; i < names.length; i += size) out.push({ bucket, names: names.slice(i, i + size) });
  }
  return out;
}

const isBucketMissing = (err) => /bucket not found/i.test(String(err?.message ?? "")) ||
  (String(err?.statusCode ?? err?.status ?? "") === "404" && /bucket/i.test(String(err?.error ?? err?.message ?? "")));

/**
 * Remove every row's object, batch by batch. Stops at the first failure.
 * A bucket that does not exist counts as empty.
 * @returns {Promise<{removed: number, error: string|null}>}
 */
export async function removeAll(svc, rows) {
  let removed = 0;
  for (const { bucket, names } of batchesByBucket(rows)) {
    const { error } = await svc.storage.from(bucket).remove(names);
    if (error) {
      if (isBucketMissing(error)) continue;
      return { removed, error: `remove ${bucket}: ${String(error.message ?? error)}` };
    }
    removed += names.length;
  }
  return { removed, error: null };
}

/**
 * @param {Request} req
 * @param {Deps} deps
 * @returns {Promise<Response>}
 */
export async function handleAdminUserAction(req, deps) {
  const log = deps.log ?? console;
  const origin = req.headers.get("Origin");
  // ADMIN_ORIGINS NOT SET AT ALL is a deploy slip, not a policy. Without this
  // branch no origin is echoed, the browser withholds the answer, and the
  // panel can only say "no connection" (review 14.12). So: echo the caller's
  // origin and answer 503 not_configured to EVERY request, before the body,
  // the JWT or anything else is looked at — nothing can run, and nothing but
  // that code is readable. A SET but mistyped list still answers without the
  // header; qa/adminCorsLive.mjs checks the deployed origins for that.
  if (!adminOriginsConfigured(deps.env?.ADMIN_ORIGINS)) {
    const open = corsHeaders(origin, origin ?? "");
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: open });
    log.error("admin-user-action: the ADMIN_ORIGINS secret is not set");
    return new Response(JSON.stringify({ code: "not_configured" }), {
      status: 503, headers: { ...open, "Content-Type": "application/json" },
    });
  }
  const cors = corsHeaders(origin, deps.env?.ADMIN_ORIGINS);
  const reply = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { code: "method" });

  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = (authHeader.match(/^Bearer\s+(\S+)$/i) || [])[1];
  if (!jwt) return reply(401, { code: "auth" });

  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (declared > MAX_BODY_BYTES) return reply(413, { code: "too_large" });
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return reply(413, { code: "too_large" });
  let body;
  try { body = JSON.parse(text); } catch { return reply(400, { code: "bad_request" }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, { code: "bad_request" });

  const action = body.action;
  if (!ADMIN_ACTIONS.includes(action)) return reply(400, { code: "bad_request" });
  const userId = body.user_id ?? null;
  if (action === "cleanup_orphans") {
    if (userId !== null) return reply(400, { code: "bad_request" });
  } else if (typeof userId !== "string" || !UUID_RE.test(userId)) {
    return reply(400, { code: "bad_request" });
  }
  const confirmEmail = typeof body.confirm_email === "string" ? body.confirm_email.slice(0, 320) : null;
  const note = typeof body.note === "string" ? body.note.slice(0, 500) : null;
  const newEmail = typeof body.new_email === "string" ? body.new_email.slice(0, 320) : null;
  if (action === "change_email" && !newEmail) return reply(400, { code: "bad_request" });

  // 1. Who is calling — checked against Auth, not only the signature.
  const userClient = deps.userClient(authHeader);
  let caller;
  try {
    const { data, error } = await userClient.auth.getUser(jwt);
    caller = error ? null : data?.user ?? null;
  } catch {
    caller = null;
  }
  if (!caller) return reply(401, { code: "auth" });

  // 2. Authorize, guard and audit — in SQL, under the caller's JWT.
  // p_new_email only when it is used: a server still on the four-argument
  // begin (before 20261222100200) keeps answering the other actions.
  const { data: begun, error: beginErr } = await userClient.rpc("admin_user_action_begin", {
    p_action: action, p_user: userId, p_confirm_email: confirmEmail, p_note: note,
    ...(action === "change_email" ? { p_new_email: newEmail } : {}),
  });
  if (beginErr) {
    const [status, out] = beginErrorResponse(beginErr);
    if (status >= 500) log.error("admin-user-action begin failed", beginErr.code, beginErr.message);
    return reply(status, out);
  }
  const auditId = begun?.audit_id;
  if (!auditId) {
    log.error("admin-user-action begin returned no audit id");
    return reply(500, { code: "failed", message: FAILED_MESSAGE });
  }

  // 3. Act, as the service role.
  const svc = deps.serviceClient();
  let filesRemoved = 0;
  let actError = null;
  try {
    if (action === "ban" || action === "unban") {
      const { error } = await svc.auth.admin.updateUserById(userId, { ban_duration: action === "ban" ? BAN_FOREVER : "none" });
      if (error) actError = `auth: ${String(error.message ?? error)}`;
    } else if (action === "confirm_email") {
      const { error } = await svc.auth.admin.updateUserById(userId, { email_confirm: true });
      if (error) actError = `auth: ${String(error.message ?? error)}`;
    } else if (action === "change_email") {
      const to = typeof begun?.new_email === "string" ? begun.new_email : "";
      if (!to.includes("@")) {
        actError = "begin returned no new address";
      } else {
        const { error } = await svc.auth.admin.updateUserById(userId, { email: to, email_confirm: true });
        if (error) actError = `auth: ${String(error.message ?? error)}`;
      }
    } else if (action === "delete") {
      const { data: rows, error: pathErr } = await svc.rpc("admin_storage_paths_for_user", { p_user: userId });
      if (pathErr) {
        actError = `paths: ${String(pathErr.message ?? pathErr)}`;
      } else {
        const r = await removeAll(svc, rows);
        filesRemoved = r.removed;
        if (r.error) {
          actError = r.error;      // files before rows: the account stays
        } else {
          const { error } = await svc.auth.admin.deleteUser(userId);
          if (error) actError = `auth: ${String(error.message ?? error)}`;
        }
      }
    } else {
      const { data: rows, error: pathErr } = await svc.rpc("admin_orphan_storage_paths");
      if (pathErr) {
        actError = `paths: ${String(pathErr.message ?? pathErr)}`;
      } else {
        const r = await removeAll(svc, rows);
        filesRemoved = r.removed;
        actError = r.error;
      }
    }
  } catch (e) {
    actError = String(e?.message ?? e);
  }

  // 4. The second audit row. A failure here does not undo what was done.
  let auditIncomplete = false;
  try {
    const { error } = await svc.rpc("admin_user_action_finish", {
      p_audit_id: auditId, p_ok: actError === null,
      p_detail: { files_removed: filesRemoved, error: actError ? actError.slice(0, 300) : null },
    });
    if (error) throw error;
  } catch (e) {
    auditIncomplete = true;
    log.error("admin-user-action finish failed", auditId, String(e?.message ?? e));
  }

  if (actError) {
    log.error("admin-user-action failed", action, auditId, actError);
    return reply(500, { code: "failed", message: FAILED_MESSAGE, files_removed: filesRemoved,
      ...(auditIncomplete ? { audit_incomplete: true } : {}) });
  }
  return reply(200, { ok: true, action, files_removed: filesRemoved,
    ...(auditIncomplete ? { audit_incomplete: true } : {}) });
}

