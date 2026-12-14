import { useEffect, useState } from "react";
import { COMPANY } from "../../data/company.js";
import { useNavigate, useLocation } from "react-router-dom";
import { supabase, isSupabaseConfigured } from "../../lib/supabase.js";
import Logo from "../../components/brand/Logo.jsx";
import Icon from "../../components/ui/Icon.jsx";
import { markAdminActive } from "../lib/useIdleSignOut.js";
import { ADMIN_RESET_PATH, openedWithRecoveryLink } from "../lib/recoveryLink.js";
import { needsChallenge } from "../lib/adminMfa.js";
import MfaChallenge from "../components/MfaChallenge.jsx";
import styles from "./AdminLoginScreen.module.css";

// Raw auth error strings → Hebrew, plural address (spec §0.7).
function friendlyAuthError(message) {
  if (!message) return "משהו השתבש. נסו שוב.";
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials") || m.includes("invalid email or password")) return "האימייל או הסיסמה לא נכונים.";
  if (m.includes("email not confirmed")) return "צריך לאשר את כתובת האימייל לפני הכניסה.";
  if (m.includes("too many requests") || m.includes("rate limit")) return "יותר מדי ניסיונות. חכו כמה דקות ונסו שוב.";
  if (m.includes("network") || m.includes("fetch")) return "אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.";
  return "הכניסה לא הצליחה. נסו שוב.";
}

/**
 * The panel's door (spec §4.17): a square card, the wordmark, "כניסה למנהלי
 * המערכת בלבד". Whether the account is an admin is the guard's question, not
 * this screen's — a successful sign-in goes to where the guard sent us from.
 */
export default function AdminLoginScreen() {
  const location = useLocation();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState(location.state?.error || "");
  const [notice, setNotice] = useState(location.state?.notice || "");
  const [emailError, setEmailError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  // The password was right and the account has a verified second factor:
  // the code comes next, in this same card (spec night2 §5.2 a).
  const [challenge, setChallenge] = useState(false);
  const [from] = useState(() => (typeof location.state?.from === "string" && location.state.from.startsWith("/admin/") && !location.state.from.startsWith("/admin/login") ? location.state.from : "/admin/dashboard"));

  // Read ONCE, at mount (RG10a): location.state lives in the history entry and
  // survived a reload — a message came back on every refresh, long after its
  // cause was gone, and the session redirect below stayed off for the life of
  // the tab. It is cleared right after it is read; this mount keeps what it read.
  const [cameWithError] = useState(() => !!location.state?.error);
  // Back from the reset screen ("חזרה לכניסה"): the address this page was
  // opened with may still be that recovery link — do not forward to it again.
  const [backFromReset] = useState(() => !!location.state?.fromReset);
  useEffect(() => {
    if (location.state?.error || location.state?.notice) {
      navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [location, navigate]);

  // Already signed in → the panel (the guard decides the rest). Not when the
  // guard just sent us here with an error: the two used to bounce between each
  // other (96 profile requests in 6 seconds, סב18).
  //
  // Opened from a password-reset link (one sent here before the reset screen
  // existed): the recovery session is NOT a sign-in to forward — it went
  // straight to the dashboard and the password was never set (review 13.12).
  // It goes to the screen that sets one.
  useEffect(() => {
    // The query and fragment go along: the Supabase client reads the
    // address only once its lock is taken — after this effect — and a bare
    // navigate dropped the #access_token it had not read yet (seen in the
    // browser harness: the reset screen came up "expired").
    if (!backFromReset && openedWithRecoveryLink()) {
      navigate({ pathname: ADMIN_RESET_PATH, search: window.location.search, hash: window.location.hash }, { replace: true });
      return;
    }
    if (!supabase || cameWithError || backFromReset) return;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) navigate(from, { replace: true });
    });
  }, [navigate, cameWithError, backFromReset, from]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(""); setNotice(""); setEmailError("");
    if (!supabase) { setError("המערכת לא זמינה כרגע."); return; }
    if (!email.trim()) { setEmailError("הקלידו את האימייל."); return; }
    setLoading(true);
    const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setLoading(false);
    if (authError) { setError(friendlyAuthError(authError.message)); return; }
    markAdminActive();
    if (await needsChallenge(supabase)) { setChallenge(true); return; }
    navigate(from, { replace: true });
  };

  const leaveChallenge = async () => {
    try { await supabase.auth.signOut({ scope: "local" }); } catch { /* the form comes back anyway */ }
    setChallenge(false); setPassword("");
  };

  const forgot = async () => {
    setError(""); setNotice(""); setEmailError("");
    if (!supabase) { setError("המערכת לא זמינה כרגע."); return; }
    if (!email.trim()) { setEmailError("הקלידו את האימייל, ואז לחצו שוב על „שכחתם את הסיסמה?”."); return; }
    // To the screen that sets the new password — not to /admin/login, where
    // the link only signed in (review 13.12).
    const { error: e2 } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}${ADMIN_RESET_PATH}` });
    if (e2) { setError(friendlyAuthError(e2.message)); return; }
    setResetSent(true);
  };

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.header}>
          <Logo tone="light" className={styles.logo} decorative />
          <p className={styles.product}>{COMPANY.name} · ניהול</p>
          <h1 className={styles.title}>כניסה למנהלי המערכת בלבד</h1>
        </div>

        {!isSupabaseConfigured && (
          <div className={styles.setupBanner} role="status">
            <strong>המערכת לא זמינה כרגע.</strong>
            {import.meta.env.DEV && <span className={styles.dev} dir="ltr">dev: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY</span>}
          </div>
        )}
        {notice && <p className={styles.notice} role="status">{notice}</p>}

        {challenge && <MfaChallenge onDone={() => navigate(from, { replace: true })} onSignOut={leaveChallenge} />}

        {!challenge && <>
        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="admin-email">אימייל</label>
            <input id="admin-email" className={styles.input} type="email" value={email}
              onChange={(e) => setEmail(e.target.value)} required autoComplete="username" dir="ltr"
              aria-invalid={emailError ? true : undefined} aria-describedby={emailError ? "admin-email-err" : undefined} />
            {emailError && <p id="admin-email-err" className={styles.fieldError}>{emailError}</p>}
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="admin-password">סיסמה</label>
            <div className={styles.pwRow}>
              <input id="admin-password" className={styles.input} type={show ? "text" : "password"} value={password}
                onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" dir="ltr"
                aria-invalid={error ? true : undefined} aria-describedby={error ? "admin-pw-err" : undefined} />
              <button type="button" className={styles.showBtn} onClick={() => setShow((v) => !v)} aria-pressed={show}
                aria-label={show ? "הסתרת הסיסמה" : "הצגת הסיסמה"}>
                <Icon name={show ? "eyeOff" : "eye"} size={18} />
              </button>
            </div>
            {error && <p id="admin-pw-err" className={styles.fieldError} role="alert">{error}</p>}
          </div>

          <button className={styles.btn} type="submit" disabled={loading || !isSupabaseConfigured}>
            {loading ? "נכנסים…" : "כניסה"}
          </button>
        </form>

        <div className={styles.footer}>
          <button type="button" className={styles.linkBtn} onClick={forgot} disabled={!isSupabaseConfigured}>שכחתם את הסיסמה?</button>
          {resetSent && <p className={styles.sent} role="status">אם יש חשבון עם המייל הזה, נשלח אליו קישור לאיפוס.</p>}
          {import.meta.env.DEV && (
            <p className={styles.devNote}>
              הקישור במייל יעבוד רק אחרי שכתובת הפאנל תתווסף לרשימת הכתובות המותרות בשרת (שלב של בעל המערכת).
            </p>
          )}
        </div>
        </>}
      </div>
    </main>
  );
}
