import { supabase } from "../../lib/supabase.js";
import { AdminRpcError } from "./adminRpc.js";

/**
 * The panel's one way to call the `admin-user-action` edge function (WORKPLAN
 * 176, spec night2 §4.3): block, unblock, delete a customer, or remove the
 * orphaned files.
 *
 *   await invokeAdminAction("ban", { user_id, confirm_email, note });
 *
 * Resolves with the function's JSON ({ok, action, files_removed}) or rejects
 * with ONE AdminRpcError, the same kinds rpc() uses, so a screen needs no
 * second error vocabulary:
 *
 *   HTTP                          kind          why
 *   404 without one of our codes  notDeployed   the function is not deployed yet —
 *                                               it never answers 404 itself
 *   401                           auth          the session lapsed (or the platform's
 *                                               JWT check refused it)
 *   403 {code: 'mfa'}             mfa           a verified factor and an aal1 session
 *   403                           forbidden     not an admin
 *   422 {code: 'not_found'}       notFound      the customer is gone
 *   422                           invalid       the server's own Hebrew message
 *   503 {code: 'not_migrated'}    notMigrated   the function is deployed, the SQL is not
 *   503 {code: 'not_configured'}  notDeployed   deployed without the ADMIN_ORIGINS secret —
 *                                               set-up is not finished, same sentence
 *                                               (code kept: 'not_configured')
 *   500 and the rest              other         message kept ("הפעולה לא הושלמה")
 *   no answer                     network
 */
export const ADMIN_FUNCTION = "admin-user-action";
export const ADMIN_FUNCTION_ACTIONS = ["ban", "unban", "delete", "cleanup_orphans", "confirm_email", "change_email"];
const OUR_CODES = new Set(["auth", "method", "too_large", "bad_request", "forbidden", "mfa", "invalid", "not_found", "not_migrated", "not_configured", "failed"]);

/** The kind for an HTTP status and the function's JSON body (or null). */
export function classifyFunctionError(status, body) {
  const code = body && typeof body === "object" ? body.code : undefined;
  const ours = typeof code === "string" && OUR_CODES.has(code);
  if (status === 404) return ours ? "other" : "notDeployed";
  if (status === 401) return "auth";
  if (status === 403) return code === "mfa" ? "mfa" : "forbidden";
  if (status === 422) return code === "not_found" ? "notFound" : "invalid";
  if (status === 503 && code === "not_migrated") return "notMigrated";
  if (status === 503 && code === "not_configured") return "notDeployed";
  if (!status) return "network";
  return "other";
}

async function readBody(response) {
  if (!response || typeof response.clone !== "function") return null;
  try {
    return await response.clone().json();
  } catch {
    return null;
  }
}

export async function invokeAdminAction(action, args = {}, { client = supabase } = {}) {
  if (!ADMIN_FUNCTION_ACTIONS.includes(action)) {
    throw new AdminRpcError("other", { code: "bad_action", message: `unknown action ${action}`, fn: ADMIN_FUNCTION });
  }
  if (!client) {
    throw new AdminRpcError("other", { code: "not_configured", message: "the admin client is not configured", fn: ADMIN_FUNCTION });
  }
  const body = { action, ...args };
  let res;
  try {
    res = await client.functions.invoke(ADMIN_FUNCTION, { body });
  } catch (e) {
    throw new AdminRpcError("network", { message: String(e?.message ?? e), fn: ADMIN_FUNCTION });
  }
  const { data, error } = res ?? {};
  if (error) {
    if (error.name === "FunctionsFetchError") {
      throw new AdminRpcError("network", { code: "fetch", message: String(error.message ?? ""), fn: ADMIN_FUNCTION });
    }
    // FunctionsHttpError / FunctionsRelayError carry the Response in `context`
    // (functions-js 2.106.1); `res.response` is the same object.
    const response = error.context && typeof error.context.status === "number" ? error.context : res.response;
    const status = typeof response?.status === "number" ? response.status : 0;
    const json = await readBody(response);
    const kind = error.name === "FunctionsRelayError" ? "other" : classifyFunctionError(status, json);
    throw new AdminRpcError(kind, {
      code: json?.code ?? (status ? String(status) : null),
      message: typeof json?.message === "string" ? json.message : "",
      data: json, fn: ADMIN_FUNCTION,
    });
  }
  if (!data || data.ok !== true) {
    throw new AdminRpcError("other", { code: "unexpected", message: "", data: data ?? null, fn: ADMIN_FUNCTION });
  }
  return data;
}
