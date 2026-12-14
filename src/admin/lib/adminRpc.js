import { supabase } from "../../lib/supabase.js";

/**
 * The one way the new admin screens reach the server (WORKPLAN 176, spec §6.2).
 *
 *   const data = await rpc("admin_overview");
 *
 * Every admin read and write is an `admin_*` SECURITY DEFINER function
 * (supabase/migrations/20261213000100_admin_panel.sql). This turns whatever
 * comes back into either the data or ONE AdminRpcError with a `kind` a screen
 * can switch on — so no screen parses PostgREST codes or SQLSTATEs itself.
 *
 *   kind          when                                              the screen shows
 *   notMigrated   PGRST202 / 42883 — the function is not on the     the calm "מחכה לעדכון" box
 *                 server yet (the migration waits for the owner)
 *   forbidden     42501 — not an admin                              "אין הרשאה"
 *   mfa           42501 'mfa required' — a verified factor and an   the MFA message (spec D15)
 *                 aal1 session
 *   conflict      the function answered {conflict: true} — a        "השתנה בלשונית אחרת — טענו מחדש"
 *                 stale write, an undo that came too late
 *   invalid       22023 — out of bounds; message is the server's    the message, as is
 *                 own Hebrew
 *   notFound      P0002 — the customer or event is gone             "לא נמצא"
 *   auth          PGRST301/302/303, HTTP 401 — the session lapsed   "התחברו שוב"
 *   network       no answer (offline, the 15 s deadline, DNS)       "אין חיבור — נסו שוב"
 *   notDeployed   an edge function answered 404 with none of our    "תעבוד אחרי הפעלת הפונקציה"
 *                 codes — it is not deployed yet (adminFunctions.js,
 *                 spec night2 §0.2); never from rpc() itself
 *   other         anything else; code and message kept              "משהו השתבש"
 *
 * notFound and auth are two more than the spec's list: a detail screen needs
 * the first, and the guard must tell a lapsed session from "not an admin".
 */

export const RPC_KINDS = ["notMigrated", "notDeployed", "forbidden", "mfa", "conflict", "invalid", "notFound", "auth", "network", "other"];

export class AdminRpcError extends Error {
  constructor(kind, { code = null, message = "", details = null, data = null, fn = null } = {}) {
    super(message || kind);
    this.name = "AdminRpcError";
    this.kind = kind;
    this.code = code;
    this.details = details;
    this.data = data;
    this.fn = fn;
  }
}

const NETWORK_RE = /failed to fetch|networkerror|load failed|network request failed|fetch failed|aborted|abort|timeout|timed out|ECONNREFUSED|ENOTFOUND/i;

/** The kind for a PostgREST error object ({code, message, details, hint}) and HTTP status. */
export function classifyRpcError(error, status) {
  const code = error?.code ? String(error.code) : "";
  const message = String(error?.message ?? "");
  if (code === "PGRST202" || code === "42883") return "notMigrated";
  if (code === "42501") return /mfa required/i.test(message) ? "mfa" : "forbidden";
  if (code === "22023") return "invalid";
  if (code === "P0002") return "notFound";
  if (code === "PGRST301" || code === "PGRST302" || code === "PGRST303" || status === 401) return "auth";
  if (!code && (status === 0 || status === undefined || NETWORK_RE.test(message) || error?.name === "AbortError" || error?.name === "TimeoutError")) return "network";
  return "other";
}

/**
 * Call `public.<name>(args)`. Resolves with the function's data; rejects with
 * an AdminRpcError. `client` is for tests and the harness; screens omit it.
 */
export async function rpc(name, args = {}, { client = supabase } = {}) {
  if (!client) {
    throw new AdminRpcError("other", { code: "not_configured", message: "the admin client is not configured", fn: name });
  }
  let res;
  try {
    res = await client.rpc(name, args);
  } catch (e) {
    throw new AdminRpcError(classifyRpcError(e, 0) === "network" ? "network" : "other",
      { message: String(e?.message ?? e), fn: name });
  }
  const { data, error, status } = res ?? {};
  if (error) {
    throw new AdminRpcError(classifyRpcError(error, status), {
      code: error.code ?? null, message: error.message ?? "", details: error.details ?? null, fn: name,
    });
  }
  if (data && typeof data === "object" && !Array.isArray(data) && data.conflict === true) {
    throw new AdminRpcError("conflict", { code: "conflict", message: data.reason || "conflict", data, fn: name });
  }
  return data;
}

/** One Hebrew sentence per kind, in the plural address the panel uses. */
export function rpcErrorMessage(err) {
  const kind = err instanceof AdminRpcError ? err.kind : "other";
  switch (kind) {
    case "notMigrated": return "החלק הזה יעבוד אחרי עדכון השרת (מחכה לאישור שלכם).";
    case "notDeployed": return "הפעולה הזאת תעבוד אחרי הפעלת הפונקציה בשרת (מחכה לאישור שלכם).";
    case "forbidden":   return "לחשבון הזה אין הרשאת ניהול.";
    case "mfa":         return "החשבון מוגן בשני שלבים — צריך להקליד את הקוד מאפליקציית האימות.";
    case "conflict":    return "הערכים השתנו בלשונית אחרת — טענו מחדש.";
    case "invalid":     return err.message || "הערך לא תקין.";
    case "notFound":    return "לא נמצא — ייתכן שנמחק.";
    case "auth":        return "החיבור פג — התחברו שוב.";
    case "network":     return "אין חיבור לשרת כרגע. נסו שוב.";
    default:            return "משהו השתבש. נסו שוב.";
  }
}
