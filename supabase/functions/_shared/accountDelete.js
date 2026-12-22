/**
 * account-delete — a customer deletes their own account (WORKPLAN 195.7b).
 *
 * The client cannot delete an Auth user; the service role can. So:
 *   1. The caller's JWT is checked against Auth (getUser).
 *   2. account_delete_begin runs UNDER THAT JWT: the typed word ("מחיקה"),
 *      not an admin, no active PAID purchase, not already running — and the
 *      audit row with the snapshot, the customer as the actor.
 *   3. As the service role, the admin delete's own order: every file under
 *      the account's events first (admin_storage_paths_for_user → Storage),
 *      then the Auth user (profiles, events and everything under them go by
 *      cascade). A file that will not go → the account is NOT deleted.
 *   4. admin_user_action_finish writes .done / .failed and, once the account
 *      is really gone, removes the rows with no foreign key (feedback, notes).
 *
 * The user id is ALWAYS the caller's own — there is no user_id in the body to
 * point at anybody else.
 *
 * STATUS CODES (never 404 — "not deployed" is told by exactly that):
 *   200 {ok, files_removed} · 400 bad_request · 401 auth · 413 too_large ·
 *   422 invalid (the server's Hebrew) · 503 not_migrated · 500 failed
 */
import { corsHeaders } from "./cors.js";
import { beginErrorResponse, removeAll } from "./adminUserAction.js";
import { DEFAULT_APP_ORIGINS } from "./problemReport.js";

export const MAX_DELETE_BODY = 512;
const FAILED = "המחיקה לא הושלמה. החשבון לא נמחק — נסו שוב, ואם זה חוזר כתבו לנו.";

/**
 * @param {Request} req
 * @param {{ userClient: (h: string) => any, serviceClient: () => any,
 *           env?: { APP_ORIGINS?: string }, log?: Console }} deps
 */
export async function handleAccountDelete(req, deps) {
  const log = deps.log ?? console;
  const cors = corsHeaders(req.headers.get("Origin"), deps.env?.APP_ORIGINS || DEFAULT_APP_ORIGINS);
  const reply = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { code: "method" });

  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = (authHeader.match(/^Bearer\s+(\S+)$/i) || [])[1];
  if (!jwt) return reply(401, { code: "auth" });
  if (Number(req.headers.get("Content-Length") ?? "0") > MAX_DELETE_BODY) return reply(413, { code: "too_large" });
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_DELETE_BODY) return reply(413, { code: "too_large" });
  let body;
  try { body = JSON.parse(raw); } catch { return reply(400, { code: "bad_request" }); }
  if (!body || typeof body !== "object" || typeof body.confirm !== "string") return reply(400, { code: "bad_request" });

  const userClient = deps.userClient(authHeader);
  let user = null;
  try {
    const { data, error } = await userClient.auth.getUser(jwt);
    user = error ? null : data?.user ?? null;
  } catch { user = null; }
  if (!user?.id) return reply(401, { code: "auth" });

  const { data: begun, error: beginErr } = await userClient.rpc("account_delete_begin", { p_confirm: body.confirm.slice(0, 40) });
  if (beginErr) {
    const [status, out] = beginErrorResponse(beginErr);
    // 42501 here is "sign in first", not "forbidden".
    if (status === 403) return reply(401, { code: "auth" });
    if (status >= 500) log.error("account-delete begin failed", beginErr.code, beginErr.message);
    return reply(status, status >= 500 && out.code === "failed" ? { code: "failed", message: FAILED } : out);
  }
  const auditId = begun?.audit_id;
  if (!auditId) {
    log.error("account-delete: begin returned no audit id");
    return reply(500, { code: "failed", message: FAILED });
  }

  const svc = deps.serviceClient();
  let filesRemoved = 0;
  let actError = null;
  try {
    const { data: rows, error: pathErr } = await svc.rpc("admin_storage_paths_for_user", { p_user: user.id });
    if (pathErr) {
      actError = `paths: ${String(pathErr.message ?? pathErr)}`;
    } else {
      const r = await removeAll(svc, rows);
      filesRemoved = r.removed;
      if (r.error) {
        actError = r.error;
      } else {
        const { error } = await svc.auth.admin.deleteUser(user.id);
        if (error) actError = `auth: ${String(error.message ?? error)}`;
      }
    }
  } catch (e) {
    actError = String(e?.message ?? e);
  }

  try {
    const { error } = await svc.rpc("admin_user_action_finish", {
      p_audit_id: auditId, p_ok: actError === null,
      p_detail: { files_removed: filesRemoved, error: actError ? actError.slice(0, 300) : null },
    });
    if (error) throw error;
  } catch (e) {
    log.error("account-delete finish failed", auditId, String(e?.message ?? e));
  }

  if (actError) {
    log.error("account-delete failed", auditId, actError);
    return reply(500, { code: "failed", message: FAILED });
  }
  return reply(200, { ok: true, files_removed: filesRemoved });
}
