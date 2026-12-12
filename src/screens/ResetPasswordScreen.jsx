import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase.js";
import { authLinkParams, linkFailed } from "../lib/authRedirect.js";
import styles from "./LoginScreen.module.css";
import Logo from "../components/brand/Logo.jsx";
import SupportLine from "../components/support/SupportLine.jsx";
import AuthAside from "../components/auth/AuthAside.jsx";
import Icon from "../components/ui/Icon.jsx";
import { COMPANY } from "../data/company.js";
import { authErrorMessage, isAuthInputError } from "../utils/authErrors.js";

/* The link in the reset email (131, owner 3.10).
 *
 * It used to be Supabase's own /verify link: a ONE-TIME GET that spends the
 * token the moment anything opens it. Mail scanners do exactly that (Outlook's
 * link check fetches every link before the person sees it), and so does a
 * second reset request, which voids the first. The owner clicked a fresh link
 * and got "הקישור אינו תקף".
 *
 * The email now links HERE with `?token_hash=…&type=recovery`
 * (supabase/email-templates/reset-password.html), and nothing is spent on
 * arrival: the form shows at once and the token is verified only when the
 * person presses "עדכנו סיסמה". A scanner reads a page; it does not fill in
 * two password fields and submit them.
 *
 * And when a link IS spent or expired, the page says so plainly and sends a new
 * one from right here — not "go back to the login screen and start over".
 */
function readLink() {
  // The address as it was OPENED (192 ACC-13): supabase-js reads an old
  // link's fragment while the client is created and wipes it, before this
  // lazy screen renders — the page then found nothing, said "הקישור הזה כבר
  // לא פעיל", and the recovery session it had just been given sat unused.
  const p = authLinkParams("/reset-password");
  const recovery = p.type === "recovery";
  return {
    tokenHash: recovery ? (p.token_hash || "") : "",
    // Supabase's own link, when it failed, lands with #error_code=otp_expired.
    spent: linkFailed(p),
    // An old link that Supabase verified on the way here: its token is in it.
    fromRecoveryLink: recovery && !!p.access_token,
  };
}

export default function ResetPasswordScreen() {
  const navigate = useNavigate();
  const [link] = useState(readLink);
  const [ready,    setReady]    = useState(!!link.tokenHash);  // a form to show
  const [checking, setChecking] = useState(!!supabase && !link.tokenHash); // no cloud → nothing to verify
  const [verified, setVerified] = useState(false);  // the token_hash has been spent — by us
  const [expired,  setExpired]  = useState(false);
  const [email,    setEmail]    = useState("");
  const [sendBusy, setSendBusy] = useState(false);
  const [sent,     setSent]     = useState(false);
  const [sendError, setSendError] = useState("");
  const [pw,   setPw]   = useState("");
  const [pw2,  setPw2]  = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy,  setBusy]  = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState(""); // "pw" | "pw2" | "all" | ""
  const [done,  setDone]  = useState(false);

  // Only a RECOVERY session may change a password without knowing the old one.
  //
  // This used to accept any session at all: `getSession()` returning anything
  // set `ready`, and `SIGNED_IN` counted too. On a browser that was already
  // logged in — the shared family laptop, the venue tablet, exactly the devices
  // this product is built around — anyone could open /reset-password, type a
  // new password twice and take the account over with no email and no
  // re-authentication. AccountScreen deliberately re-authenticates with
  // signInWithPassword before allowing a change; this path removed that.
  //
  // Supabase delivers the recovery link's session through PASSWORD_RECOVERY.
  // It can fire before this effect subscribes, so the URL fragment is checked
  // too — `type=recovery` is what the emailed link carries.
  useEffect(() => {
    // The new link verifies on submit — nothing to wait for, nothing to spend.
    if (!supabase || link.tokenHash) return undefined;
    const fromRecoveryLink = link.fromRecoveryLink;

    let live = true;
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setReady(true);
    });
    // The link's token counts only if the client ACCEPTED it — initialize()
    // returns the result of reading the address. A made-up fragment on a
    // signed-in browser is refused there, and the session it already had is
    // not a recovery session.
    (async () => {
      const init = fromRecoveryLink ? await supabase.auth.initialize() : null;
      const { data: { session } } = await supabase.auth.getSession();
      if (!live) return;
      if (session && fromRecoveryLink && !init?.error) setReady(true);
      setChecking(false);
    })().catch(() => { if (live) setChecking(false); });
    return () => { live = false; data.subscription.unsubscribe(); };
  }, [link]);

  // Fields readOnly and the button aria-disabled while busy — not `disabled`,
  // which drops the keyboard focus to <body> on submit (AX6).
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (pw.length < 6) { setError("הסיסמה חייבת להכיל לפחות 6 תווים."); setInvalid("pw"); return; }
    if (pw !== pw2)    { setError("הסיסמאות אינן תואמות."); setInvalid("pw2"); return; }
    setBusy(true); setError(""); setInvalid("");
    try {
      // Spend the link only now, on the person's own submit. Once spent it is
      // not spent again: a server-side refusal of the password (too weak)
      // leaves the recovery session in place for the next try.
      if (link.tokenHash && !verified) {
        const { error: vErr } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: "recovery" });
        if (vErr) { setExpired(true); return; }
        setVerified(true);
      }
      const { error: err } = await supabase.auth.updateUser({ password: pw });
      if (err) throw err;
      setDone(true);
      setTimeout(() => navigate("/app", { replace: true }), 1400);
    } catch (err) {
      setError(authErrorMessage(err, "updatePassword"));
      setInvalid(isAuthInputError(err) ? "all" : "");
    } finally {
      setBusy(false);
    }
  };

  const sendNew = async (e) => {
    e.preventDefault();
    if (sendBusy || !email.trim()) return;
    setSendBusy(true); setSendError("");
    try {
      const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin + "/reset-password",
      });
      if (err) throw err;
      setSent(true);
    } catch (err) {
      setSendError(authErrorMessage(err, "resetEmail"));
    } finally {
      setSendBusy(false);
    }
  };

  const showExpired = expired || link.spent || (!checking && !ready);

  return (
    <main id="main" tabIndex={-1} className={styles.page}>
      <div className={styles.formSide}>
        {/* The way back to the site, as on /login and /signup (review 5.10). */}
        <div className={styles.homeRow}>
          <Link to="/" className={styles.homeLink}>→ חזרה לדף הבית</Link>
        </div>
        <div className={styles.card}>
          <div className={styles.brand}>
            <Logo className={styles.brandLogo} title={COMPANY.name} />
          </div>
          <h1 className={styles.title}>בחירת סיסמה חדשה</h1>
          <p className={styles.lead}>עוד רגע אתם בפנים — בוחרים סיסמה, וממשיכים מאיפה שהפסקתם.</p>

          {done ? (
            <p className={styles.forgotSuccess} role="status">הסיסמה עודכנה בהצלחה ✓ מעבירים אתכם…</p>
          ) : checking ? (
            <p className={styles.forgotSuccess}>מאמתים את הקישור…</p>
          ) : showExpired ? (
            sent ? (
              <p className={styles.forgotSuccess} role="status">
                שלחנו קישור חדש ל-<span dir="ltr">{email.trim()}</span>. פתחו את המייל האחרון שהגיע — הקודמים כבר לא פעילים.
              </p>
            ) : (
              <>
                <div className={styles.noticeWarn} role="status">
                  הקישור הזה כבר לא פעיל — כל בקשת איפוס חדשה מבטלת את הקודמת, וקישור תקף לשעה. שלחו לעצמכם קישור חדש:
                </div>
                <form onSubmit={sendNew} className={styles.form} noValidate>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="rp-email">כתובת האימייל</label>
                    <input
                      id="rp-email"
                      className={styles.input}
                      type="email"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      dir="ltr"
                      autoComplete="email"
                      readOnly={sendBusy}
                      aria-describedby={sendError ? "rp-send-error" : undefined}
                      required
                    />
                  </div>
                  {sendError && <p id="rp-send-error" role="alert" className={styles.errorMsg}>{sendError}</p>}
                  <button type="submit" className={styles.submitBtn} disabled={!email.trim()} aria-disabled={sendBusy || undefined}>
                    {sendBusy ? "שולחים…" : "שלחו לי קישור חדש"}
                  </button>
                </form>
                <Link to="/login" className={styles.switchLink} style={{ textAlign: "center" }}>חזרה לכניסה</Link>
              </>
            )
          ) : (
            <form onSubmit={submit} className={styles.form} noValidate>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="rp-pw">סיסמה חדשה</label>
                <div className={styles.passwordWrap}>
                  <input
                    id="rp-pw"
                    className={styles.input}
                    type={showPw ? "text" : "password"}
                    value={pw}
                    onChange={e => setPw(e.target.value)}
                    placeholder="לפחות 6 תווים"
                    dir="ltr"
                    autoComplete="new-password"
                    readOnly={busy}
                    aria-invalid={invalid === "all" || invalid === "pw" || undefined}
                    aria-describedby={error ? "rp-error" : undefined}
                    required
                  />
                  <button
                    type="button"
                    className={styles.eyeBtn}
                    onClick={() => setShowPw(v => !v)}
                    aria-label={showPw ? "הסתירו סיסמה" : "הציגו סיסמה"}
                  >
                    <Icon name={showPw ? "eyeOff" : "eye"} size={18} />
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="rp-pw2">אימות סיסמה</label>
                <input
                  id="rp-pw2"
                  className={styles.input}
                  type={showPw ? "text" : "password"}
                  value={pw2}
                  onChange={e => setPw2(e.target.value)}
                  placeholder="הזינו שוב את הסיסמה"
                  dir="ltr"
                  autoComplete="new-password"
                  readOnly={busy}
                  aria-invalid={invalid === "all" || invalid === "pw2" || undefined}
                  aria-describedby={error ? "rp-error" : undefined}
                  required
                />
              </div>

              {error && <p id="rp-error" role="alert" className={styles.errorMsg}>{error}</p>}

              <button
                type="submit"
                className={styles.submitBtn}
                disabled={!pw || !pw2}
                aria-disabled={busy || undefined}
              >
                {busy ? "מעדכנים…" : "עדכנו סיסמה"}
              </button>
            </form>
          )}
          <SupportLine className={styles.help} />
        </div>
      </div>
      <AuthAside />
    </main>
  );
}
