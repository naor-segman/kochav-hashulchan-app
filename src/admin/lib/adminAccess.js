import { rpc } from "./adminRpc.js";

/**
 * Who is signed in, and may they use the panel? (spec §4.17 / §6.3)
 *
 *   { state: "allowed",  userId, email, role, migrated, aal, mfaEnrolled }
 *                         aal / mfaEnrolled from admin_whoami (null on the
 *                         profiles.role fallback — unknown, never "off")
 *   { state: "signedOut" }                 → the login screen
 *   { state: "notAdmin", email }           → "החשבון x אינו חשבון מנהל" — never a redirect to /
 *   { state: "mfa", email }                → a verified second factor and an aal1 session (D15)
 *   { state: "failed",  email, error }     → "לא הצלחנו לבדוק הרשאות" + retry, no sign-out
 *   { state: "config" }                    → no server address in this build
 *
 * admin_whoami() first. When it is not on the server yet (notMigrated — the
 * migration waits for the owner), fall back to today's read of
 * profiles.role, so the panel works on the database as it is tonight.
 */
export async function resolveAdminAccess(client) {
  if (!client) return { state: "config" };
  let session;
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return { state: "failed", error };
    session = data?.session ?? null;
  } catch (error) {
    return { state: "failed", error };
  }
  if (!session?.user) return { state: "signedOut" };
  const userId = session.user.id;
  const email = session.user.email ?? null;

  try {
    const me = await rpc("admin_whoami", {}, { client });
    if (me?.role !== "admin") return { state: "notAdmin", email };
    return { state: "allowed", userId, email: me.email ?? email, role: me.role, migrated: true,
      aal: me.aal ?? null, mfaEnrolled: typeof me.mfa_enrolled === "boolean" ? me.mfa_enrolled : null };
  } catch (e) {
    if (e.kind === "forbidden") return { state: "notAdmin", email };
    if (e.kind === "mfa") return { state: "mfa", email };
    if (e.kind === "auth") return { state: "signedOut" };
    if (e.kind !== "notMigrated") return { state: "failed", email, error: e };
  }

  // Fallback: the server does not have admin_whoami yet.
  try {
    const { data, error } = await client.from("profiles").select("role").eq("id", userId).maybeSingle();
    if (error) return { state: "failed", email, error };
    // No profile row is "not an admin", not a failure (סב18).
    if (data?.role !== "admin") return { state: "notAdmin", email };
    return { state: "allowed", userId, email, role: "admin", migrated: false };
  } catch (error) {
    return { state: "failed", email, error };
  }
}
