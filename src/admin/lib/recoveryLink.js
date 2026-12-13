import { authLinkParams, linkFailed } from "../../lib/authRedirect.js";

/* The admin's password-reset link (176, review 13.12) — what the address the
   page was OPENED with says. authRedirect.js records it before the Supabase
   client reads and wipes an emailed link's fragment. */

export const ADMIN_RESET_PATH = "/admin/reset-password";

/** The link's parts, from /admin/reset-password or (a link sent before that
 *  screen existed) /admin/login. */
export function readRecoveryLink() {
  const p = { ...authLinkParams("/admin/login"), ...authLinkParams(ADMIN_RESET_PATH) };
  const recovery = p.type === "recovery";
  return {
    tokenHash: recovery ? (p.token_hash || "") : "",
    spent: linkFailed(p),
    fromRecoveryLink: recovery && !!p.access_token,
  };
}

/** True when /admin/login was opened from a recovery link (either shape, or a
 *  spent one): the login screen forwards it to the reset screen instead of
 *  treating the recovery session as a sign-in. */
export function openedWithRecoveryLink() {
  const p = authLinkParams("/admin/login");
  return p.type === "recovery" || linkFailed(p);
}
