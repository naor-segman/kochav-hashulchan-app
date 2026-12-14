import { useCallback, useEffect, useMemo, useState } from "react";
import { COMPANY } from "../data/company.js";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase.js";
import Logo from "../components/brand/Logo.jsx";
import { resolveAdminAccess } from "./lib/adminAccess.js";
import { AdminSessionContext } from "./lib/adminSession.js";
import { useIdleSignOut } from "./lib/useIdleSignOut.js";
import { CUSTOMER_ORIGIN } from "./lib/adminUrls.js";
import MfaChallenge from "./components/MfaChallenge.jsx";
import styles from "./AdminGuard.module.css";

// ── AdminGuard ────────────────────────────────────────────────────────────────
//
// Mounted ONCE around the whole panel (spec §6.3) — it used to wrap every
// route and re-ran its two queries on every navigation.
//
// admin_whoami() decides, with the profiles.role read as the fallback while
// the migration waits for the owner (adminAccess.js). Every outcome has its
// own screen (spec §4.17):
//
//   loading     "בודק הרשאות…"
//   signedOut   → /admin/login (where they were going is kept in state.from)
//   notAdmin    "החשבון x אינו חשבון מנהל." — sign out and in with another
//               account, or go to the customer site. NEVER a silent redirect
//               to `/`: on the admin's own site `/` is the panel again, and a
//               customer who typed /admin deserves to know why.
//   failed      "לא הצלחנו לבדוק הרשאות. נסו שוב." + retry. No sign-out: the
//               session may be fine and the network not.
//   mfa         the code from the authenticator app (MfaChallenge, spec night2
//               §5.2) — an aal1 session on an account with a verified factor;
//               a right code re-runs the check

//   config      production: "המערכת לא זמינה כרגע"; dev: the variable names
//
// Signed in as an admin, it also signs out after 8 hours without any
// interaction (useIdleSignOut).
// ─────────────────────────────────────────────────────────────────────────────

export default function AdminGuard() {
  const [access, setAccess] = useState({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    resolveAdminAccess(supabase).then((r) => { if (!cancelled) setAccess(r); });
    return () => { cancelled = true; };
  }, [attempt]);

  useEffect(() => {
    if (!supabase) return undefined;
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") setAccess({ state: "signedOut" });
    });
    return () => data?.subscription?.unsubscribe();
  }, []);

  const signOut = useCallback(async (notice) => {
    // This device only (owner, 12.12) — never every device's session.
    try { if (supabase) await supabase.auth.signOut({ scope: "local" }); } catch { /* the navigate still runs */ }
    navigate("/admin/login", { replace: true, state: notice ? { notice } : null });
  }, [navigate]);

  useIdleSignOut(() => signOut("נותקתם אחרי 8 שעות בלי פעילות. התחברו שוב."), { enabled: access.state === "allowed" });

  const session = useMemo(() => ({
    userId: access.userId ?? null, email: access.email ?? null, role: access.role ?? null,
    migrated: access.migrated !== false, signOut: () => signOut(),
    aal: access.aal ?? null, mfaEnrolled: access.mfaEnrolled ?? null,
    // Re-read whoami without the "בודק הרשאות…" card (after an MFA enrol or removal).
    refresh: async () => { const r = await resolveAdminAccess(supabase); setAccess(r); return r; },
  }), [access, signOut]);

  switch (access.state) {
    case "allowed":
      return <AdminSessionContext.Provider value={session}><Outlet /></AdminSessionContext.Provider>;
    case "signedOut":
      return <Navigate to="/admin/login" replace state={{ from: location.pathname + location.search }} />;
    case "loading":
      return (
        <Card>
          <p className={styles.status} role="status"><span className={styles.dot} aria-hidden="true" />בודק הרשאות…</p>
        </Card>
      );
    case "notAdmin":
      return (
        <Card title="אין הרשאת ניהול">
          <p className={styles.text}>
            החשבון <bdi dir="ltr" className={styles.email}>{access.email || "הזה"}</bdi> אינו חשבון מנהל.
          </p>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={() => signOut()}>יציאה והתחברות עם חשבון אחר</button>
            <a className={styles.link} href={CUSTOMER_ORIGIN}>לאתר של {COMPANY.name}</a>
          </div>
        </Card>
      );
    case "mfa":
      return (
        <Card title="כניסה בשני שלבים">
          <MfaChallenge onSignOut={() => signOut()}
            onDone={() => { setAccess({ state: "loading" }); setAttempt((n) => n + 1); }} />
        </Card>
      );
    case "config":
      return (
        <Card title="המערכת לא זמינה כרגע">
          <p className={styles.text}>נסו שוב מאוחר יותר.</p>
          {import.meta.env.DEV && (
            <p className={styles.dev} dir="ltr">dev: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are missing.</p>
          )}
        </Card>
      );
    default:
      return (
        <Card title="לא הצלחנו לבדוק הרשאות">
          <p className={styles.text}>לא הצלחנו לבדוק הרשאות. נסו שוב.</p>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={() => { setAccess({ state: "loading" }); setAttempt((n) => n + 1); }}>נסו שוב</button>
          </div>
        </Card>
      );
  }
}

function Card({ title, children }) {
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <Logo tone="light" className={styles.logo} decorative />
          <span className={styles.brandSub}>{COMPANY.name} · ניהול</span>
        </div>
        {title && <h1 className={styles.title}>{title}</h1>}
        {children}
      </div>
    </main>
  );
}
