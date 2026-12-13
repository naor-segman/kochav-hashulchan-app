import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { COMPANY } from "../../data/company.js";
import { supabase } from "../../lib/supabase.js";
import { authErrorMessage, isAuthInputError } from "../../utils/authErrors.js";
import Logo from "../../components/brand/Logo.jsx";
import Icon from "../../components/ui/Icon.jsx";
import { markAdminActive } from "../lib/useIdleSignOut.js";
import { readRecoveryLink } from "../lib/recoveryLink.js";
import styles from "./AdminLoginScreen.module.css";

/**
 * The link an admin's "שכחתם את הסיסמה?" email brings (spec §4.17).
 *
 * The login screen used to send the link to /admin/login. Nothing there set a
 * password: the recovery session simply signed the admin in and the screen
 * forwarded to the dashboard — a magic-link login with the password still
 * unknown (review 13.12). This screen is the missing step: two new-password
 * fields and `updateUser`.
 *
 * The link comes in one of two shapes, as on the customer site's
 * ResetPasswordScreen:
 *   ?token_hash=…&type=recovery   the project's own email template. Nothing is
 *                                 spent on arrival (a mail scanner opens links);
 *                                 the token is verified on the admin's submit.
 *   #access_token=…&type=recovery Supabase's default template: the client has
 *                                 already turned it into a RECOVERY session.
 *
 * Only a recovery session may set a password without the old one. A browser
 * that is merely signed in and opens this address gets no form — otherwise
 * anyone at an unlocked admin laptop could take the account over (the same
 * hole the customer screen closed).
 *
 * A link that reached /admin/login (sent before this screen existed) is read
 * too: the login screen forwards here instead of to the dashboard
 * (lib/recoveryLink.js).
 */
export default function AdminResetPasswordScreen() {
  const navigate = useNavigate();
  const [link] = useState(readRecoveryLink);
  const [ready, setReady] = useState(!!link.tokenHash);
  const [checking, setChecking] = useState(!!supabase && !link.tokenHash && !link.spent);
  const [verified, setVerified] = useState(false);
  const [expired, setExpired] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!supabase || link.tokenHash || link.spent) return undefined;
    let live = true;
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY" && live) setReady(true);
    });
    (async () => {
      // The fragment counts only if the client ACCEPTED it: initialize()
      // returns the result of reading the address.
      const init = link.fromRecoveryLink ? await supabase.auth.initialize() : null;
      const { data: { session } } = await supabase.auth.getSession();
      if (!live) return;
      if (session && link.fromRecoveryLink && !init?.error) setReady(true);
      setChecking(false);
    })().catch(() => { if (live) setChecking(false); });
    return () => { live = false; data?.subscription?.unsubscribe(); };
  }, [link]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (pw.length < 6) { setError("הסיסמה חייבת להכיל לפחות 6 תווים."); setInvalid("pw"); return; }
    if (pw !== pw2) { setError("הסיסמאות אינן תואמות."); setInvalid("pw2"); return; }
    setBusy(true); setError(""); setInvalid("");
    try {
      if (link.tokenHash && !verified) {
        const { error: vErr } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: "recovery" });
        if (vErr) { setExpired(true); return; }
        setVerified(true);
      }
      const { error: err } = await supabase.auth.updateUser({ password: pw });
      if (err) throw err;
      markAdminActive();
      setDone(true);
      setTimeout(() => navigate("/admin/dashboard", { replace: true }), 1200);
    } catch (err) {
      setError(authErrorMessage(err, "updatePassword"));
      setInvalid(isAuthInputError(err) ? "all" : "");
    } finally {
      setBusy(false);
    }
  };

  const showExpired = expired || link.spent || (!checking && !ready);

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.header}>
          <Logo tone="light" className={styles.logo} decorative />
          <p className={styles.product}>{COMPANY.name} · ניהול</p>
          <h1 className={styles.title}>בחירת סיסמה חדשה</h1>
        </div>

        {done ? (
          <p className={styles.sent} role="status">הסיסמה עודכנה. מעבירים אתכם לפאנל…</p>
        ) : checking ? (
          <p className={styles.notice} role="status">בודקים את הקישור…</p>
        ) : showExpired ? (
          <>
            <p className={styles.notice} role="status">
              הקישור הזה כבר לא פעיל. כל בקשת איפוס חדשה מבטלת את הקודמת, וקישור תקף לשעה.
              חזרו לכניסה, הקלידו את האימייל ולחצו שוב על „שכחתם את הסיסמה?”.
            </p>
            <Link to="/admin/login" replace state={{ fromReset: true }} className={styles.backLink}>חזרה לכניסה</Link>
          </>
        ) : (
          <form onSubmit={submit} className={styles.form} noValidate>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="admin-new-pw">סיסמה חדשה</label>
              <div className={styles.pwRow}>
                <input id="admin-new-pw" className={styles.input} type={show ? "text" : "password"} value={pw}
                  onChange={(e) => setPw(e.target.value)} autoComplete="new-password" dir="ltr" readOnly={busy} required
                  aria-invalid={invalid === "pw" || invalid === "all" || undefined} aria-describedby={error ? "admin-new-pw-err" : undefined} />
                <button type="button" className={styles.showBtn} onClick={() => setShow((v) => !v)} aria-pressed={show}
                  aria-label={show ? "הסתרת הסיסמה" : "הצגת הסיסמה"}>
                  <Icon name={show ? "eyeOff" : "eye"} size={18} />
                </button>
              </div>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="admin-new-pw2">הסיסמה שוב</label>
              <input id="admin-new-pw2" className={styles.input} type={show ? "text" : "password"} value={pw2}
                onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" dir="ltr" readOnly={busy} required
                aria-invalid={invalid === "pw2" || invalid === "all" || undefined} aria-describedby={error ? "admin-new-pw-err" : undefined} />
            </div>
            {error && <p id="admin-new-pw-err" className={styles.fieldError} role="alert">{error}</p>}
            <button className={styles.btn} type="submit" disabled={!pw || !pw2} aria-disabled={busy || undefined}>
              {busy ? "שומרים…" : "שמירת הסיסמה"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
