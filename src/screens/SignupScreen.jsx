import { useState, useEffect, useRef, useCallback } from "react";
import Icon from "../components/ui/Icon.jsx";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { track, EVENTS } from "../lib/analytics.js";
import { useAuth } from "../hooks/useAuth.js";
import { useMediaQuery } from "../hooks/useMediaQuery.js";
import { supabase, isSupabaseConfigured } from "../lib/supabase.js";
import { COMPANY, LEGAL_DOCS } from "../data/company.js";
import styles from "./LoginScreen.module.css"; // shares layout styles
import Logo from "../components/brand/Logo.jsx";
import SupportLine from "../components/support/SupportLine.jsx";
import AuthAside from "../components/auth/AuthAside.jsx";
import { authErrorMessage, isAuthInputError } from "../utils/authErrors.js";
import { peekDraftCarry, markSignupDraftHere } from "../utils/draftCarry.js";

/* How often the "check your email" screen looks for the confirmation, and for
 * how long (192 ACC-03). A sign-in attempt each time: Supabase answers
 * "email_not_confirmed" until the link is clicked — on this device or any
 * other. Its sign-in limit is 30 per 5 minutes per address of the network;
 * every 20 s is 15, and only while this tab is on screen. */
export const CONFIRM_POLL_MS = 20_000;
export const CONFIRM_POLL_FOR_MS = 15 * 60_000;
/* After the first quarter of an hour it does not stop: the screen says it
 * will sign in by itself, and a host who confirms on the phone an hour later
 * and comes back to this tab must see that happen (192 r3). It stopped at 15
 * minutes and took its focus and visibility listeners with it, so nothing
 * ever happened. Now it slows to every 2 minutes, and coming back to the tab
 * (focus, visible again) checks at once. Still only while the tab is on
 * screen; it stops for good only when signed in, when the address turns out
 * to be registered, or when Supabase says "too many". */
export const CONFIRM_POLL_SLOW_MS = 2 * 60_000;

/** A phone: a touch screen the width of one. */
export const PHONE_QUERY = "(pointer: coarse) and (max-width: 767px)";

const isUnconfirmed = (err) =>
  err?.code === "email_not_confirmed" || /email not confirmed/i.test(String(err?.message || ""));

export default function SignupScreen() {
  const { user, loading, signUp, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Signup used to land on the dashboard unconditionally. That is wrong when
  // the reason somebody is here is that they pressed "share" three screens
  // deep: the account exists to make THAT link work, and `useEvents` has
  // already carried the guest draft over, so the honest place to return to is
  // the page that sent them. LoginScreen has honoured this for a while.
  const from = location.state?.from || "/app";
  // A package picked on /pricing (192 MP-12) — said back, with what happens now.
  const pkg = location.state?.pkg;

  const [email,    setEmail]    = useState("");
  const [password, setPassword] = useState("");
  const [confirm,  setConfirm]  = useState("");
  const [error,    setError]    = useState("");
  // Which fields the error is about: "password" | "confirm" | "all" | "".
  const [invalid,  setInvalid]  = useState("");
  const [showPw,   setShowPw]   = useState(false);
  const [agree,    setAgree]    = useState(false);
  const consentRef = useRef(null);
  const [busy,        setBusy]        = useState(false);
  const [done,        setDone]        = useState(false); // email confirmation sent
  const [resentDone,  setResentDone]  = useState(false);
  const [resentBusy,  setResentBusy]  = useState(false);
  const [resentError, setResentError] = useState("");
  // The address already had an account (192 MP-02): with email confirmation
  // on, Supabase answers a signup for a registered address exactly like a new
  // one — and sends nothing. The page said "בדקו את האימייל שלכם" for an email
  // that never came.
  const [exists,      setExists]      = useState(false);
  const [checkBusy,   setCheckBusy]   = useState(false);
  const [checkNote,   setCheckNote]   = useState("");
  // What was typed, kept in memory only for the wait — the sign-in attempts
  // below. Never stored.
  const credsRef = useRef(null);
  const checkingRef = useRef(false);
  // Signing up ON a phone: "you can also confirm from the phone" would be
  // telling them to do it where they already are (192 r3).
  const onPhone = useMediaQuery(PHONE_QUERY);
  // Read by checkConfirmed through a ref, so a rotation does not restart the wait.
  const onPhoneRef = useRef(onPhone);
  useEffect(() => { onPhoneRef.current = onPhone; });

  useEffect(() => {
    if (!loading && user) navigate(from, { replace: true });
  }, [loading, user, navigate, from]);

  // The form that had the focus is replaced by "check your email"; the focus
  // goes to its heading instead of falling to <body> (AX6).
  const doneHeadingRef = useRef(null);
  useEffect(() => { if (done) doneHeadingRef.current?.focus(); }, [done, exists]);

  // Fields are readOnly and the button aria-disabled while busy — NOT
  // `disabled`, which drops the keyboard focus to <body> on submit (AX6).
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setInvalid("");

    if (password !== confirm) {
      setError("הסיסמאות אינן תואמות.");
      setInvalid("confirm");
      return;
    }
    if (password.length < 6) {
      setError("הסיסמה חייבת להכיל לפחות 6 תווים.");
      setInvalid("password");
      return;
    }
    // Checklist 103: agreeing to the terms is an act, not a side effect of
    // pressing "הרשמה" — and the version agreed to is recorded with the user.
    if (!agree) {
      setError("כדי להירשם צריך לאשר את תנאי השימוש ומדיניות הפרטיות.");
      // The box itself is the thing to fix: marked invalid, tied to the
      // message, and focused (it stayed on the confirm field — review 5.10).
      setInvalid("consent");
      consentRef.current?.focus();
      return;
    }

    setBusy(true);
    try {
      // Started from inside a draft ("הצטרפו" in the app): the account says
      // so, so the device the link is opened on can tell the host where the
      // event they built is (192 ACC-03).
      const draftHere = peekDraftCarry();
      const { needsConfirmation } = await signUp(email.trim(), password, {
        terms_version: LEGAL_DOCS.version,
        terms_accepted_at: new Date().toISOString(),
        ...(draftHere ? { draft_on_signup_device: true } : {}),
      });
      // Step 1 of the funnel. Fired on success only — a failed attempt is a
      // different question, and counting it here would inflate the top of the
      // funnel with people who never got in.
      track(EVENTS.SIGNED_UP, { needs_confirmation: needsConfirmation });
      if (needsConfirmation) {
        if (draftHere) markSignupDraftHere(email);
        credsRef.current = { email: email.trim(), password };
        setDone(true);
      } else {
        navigate(from, { replace: true });
      }
    } catch (err) {
      setError(authErrorMessage(err, "signUp"));
      setInvalid(isAuthInputError(err) ? "all" : "");
    } finally {
      setBusy(false);
    }
  };

  /* ── The wait (192 MP-02, ACC-03) ───────────────────────────────────────
     The screen used to wait for nothing: the host confirmed on the phone, and
     this computer went on saying "בדקו את האימייל" — while the phone, with no
     event in the account, invited them to build it again. Two events, two
     names. Now this screen signs in by itself the moment the address is
     confirmed (the draft built here then joins the account and uploads),
     and the first attempt, right away, also tells a registered address from a
     new one: a new one answers "not confirmed yet"; a registered one answers
     "wrong password" — or, with the right one, simply signs in. */
  const checkConfirmed = useCallback(async (manual) => {
    const creds = credsRef.current;
    if (!creds || checkingRef.current) return "busy";
    checkingRef.current = true;
    if (manual) { setCheckBusy(true); setCheckNote(""); }
    try {
      await signIn(creds.email, creds.password);
      return "in";                       // `user` arrives; the effect above navigates
    } catch (err) {
      if (isUnconfirmed(err)) {
        if (manual) setCheckNote(onPhoneRef.current
          ? "עוד לא אושר. לחצו על הקישור שבאימייל, והמסך הזה ייכנס לבד."
          : "עוד לא אושר. לחצו על הקישור שבאימייל — אפשר גם מהטלפון — והמסך הזה ייכנס לבד.");
        return "waiting";
      }
      if (isAuthInputError(err)) { credsRef.current = null; setExists(true); return "exists"; }
      if (manual) setCheckNote(authErrorMessage(err, "signIn"));
      return err?.status === 429 ? "stop" : "waiting";
    } finally {
      checkingRef.current = false;
      if (manual) setCheckBusy(false);
    }
  }, [signIn]);

  useEffect(() => {
    if (!done) return undefined;
    let stopped = false;
    const slowFrom = Date.now() + CONFIRM_POLL_FOR_MS;
    let timer = setInterval(() => tick(), CONFIRM_POLL_MS);
    let slow = false;
    const tick = async () => {
      if (stopped || document.visibilityState === "hidden") return;
      const r = await checkConfirmed(false);
      if (r === "in" || r === "exists" || r === "stop") { stop(); return; }
      if (!slow && !stopped && Date.now() > slowFrom) {
        slow = true;
        clearInterval(timer);
        timer = setInterval(() => tick(), CONFIRM_POLL_SLOW_MS);
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    const stop = () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    tick();
    return stop;
  }, [done, checkConfirmed]);

  if (loading) return null;

  const handleResend = async () => {
    if (!supabase || resentBusy) return;
    setResentError("");
    setResentBusy(true);
    try {
      const { error: err } = await supabase.auth.resend({ type: "signup", email: email.trim() });
      if (err) throw err;
      setResentDone(true);
    } catch (err) {
      setResentError(authErrorMessage(err, "resend"));
    } finally {
      setResentBusy(false);
    }
  };

  if (done && exists) {
    return (
      <main id="main" tabIndex={-1} className={styles.page}>
        <div className={styles.formSide}>
          <div className={styles.card}>
            <div className={styles.brand}>
              <Logo className={styles.brandLogo} title={COMPANY.name} />
            </div>
            <h1 className={styles.title} tabIndex={-1} ref={doneHeadingRef}>כבר יש חשבון עם הכתובת הזו</h1>
            <p className={styles.confirmBody}>
              הכתובת <strong dir="ltr">{email}</strong> כבר רשומה, ולכן לא נשלח אליה אימייל.
              היכנסו עם הסיסמה של החשבון — ואם היא לא זכורה לכם, נשלח קישור לבחירת סיסמה חדשה.
            </p>
            <Link to="/login" state={{ email: email.trim(), from }} className={styles.submitBtn} style={{ textAlign: "center", textDecoration: "none" }}>
              כניסה לחשבון
            </Link>
            <Link to="/login" state={{ email: email.trim(), forgot: true, from }} className={styles.switchLink} style={{ textAlign: "center" }}>
              שכחתם סיסמה?
            </Link>
            <SupportLine className={styles.help} />
          </div>
        </div>
        <AuthAside />
      </main>
    );
  }

  if (done) {
    return (
      <main id="main" tabIndex={-1} className={styles.page}>
        <div className={styles.formSide}>
          <div className={styles.card}>
            <div className={styles.brand}>
              <Logo className={styles.brandLogo} title={COMPANY.name} />
            </div>
            <h1 className={styles.title} tabIndex={-1} ref={doneHeadingRef}>בדקו את האימייל שלכם</h1>
            <p className={styles.confirmBody}>
              שלחנו קישור אישור לכתובת <strong>{email}</strong>.
              לחצו על הקישור לאישור החשבון.
            </p>
            <p className={styles.waitNote} role="status">
              {onPhone ? "" : "אפשר לאשר גם מהטלפון: "}המסך הזה ייכנס לחשבון לבד ברגע שהאישור יגיע
              {peekDraftCarry() ? ", והאירוע שבניתם כאן יעבור אליו." : "."}
            </p>
            {checkNote && <p className={styles.waitNote} role="alert">{checkNote}</p>}
            <button
              type="button"
              className={styles.resendBtn}
              onClick={() => checkConfirmed(true)}
              aria-disabled={checkBusy || undefined}
            >
              {checkBusy ? "בודקים…" : "כבר אישרתי — כניסה"}
            </button>
            {resentDone ? (
              <p className={styles.confirmSuccess} role="status">✓ הקישור נשלח שוב — בדקו את תיבת הדואר</p>
            ) : (
              <div className={styles.resendWrap}>
                <p className={styles.resendNote}>לא קיבלתם אימייל?</p>
                {resentError && <p id="resend-error" role="alert" className={styles.resendError}>{resentError}</p>}
                <button
                  type="button"
                  className={styles.resendBtn}
                  onClick={handleResend}
                  disabled={!isSupabaseConfigured}
                  aria-disabled={resentBusy || undefined}
                  aria-describedby={resentError ? "resend-error" : undefined}
                >
                  {resentBusy ? "שולחים…" : "שלחו שוב"}
                </button>
              </div>
            )}
            <Link to="/login" className={styles.backLink}>→ חזרה לכניסה</Link>
            <SupportLine className={styles.help} />
          </div>
        </div>
        <AuthAside />
      </main>
    );
  }

  return (
    <main id="main" tabIndex={-1} className={styles.page}>
      <div className={styles.formSide}>
        {/* The only way back to the marketing site — the card itself has no nav
            and no footer, and the wordmark inside it is not a link. */}
        <div className={styles.homeRow}>
          <Link to="/" className={styles.homeLink}>→ חזרה לדף הבית</Link>
        </div>

        <div className={styles.card}>

          <div className={styles.brand}>
            <Logo className={styles.brandLogo} title={COMPANY.name} />
          </div>

          <h1 className={styles.title}>הרשמה</h1>
          <p className={styles.lead}>חשבון חינם — והאירוע נשמר בענן, נפתח מכל מכשיר, ואפשר לשלוח לאורחים את הקישור.</p>

          {pkg?.name && (
            <p className={styles.noticeInfo} role="note">
              בחרתם ״{pkg.name}״{pkg.count ? ` — עד ${pkg.count} רשומות` : ""}{pkg.amount ? `, ${pkg.amount}` : ""}.
              {" "}רכישת החבילות עוד לא פתוחה: בינתיים פותחים חשבון חינם ומתחילים לבנות, והחבילה נרכשת בתוך האירוע כשהרכישה תיפתח.
            </p>
          )}

          {!isSupabaseConfigured && (
            <div className={styles.noticeWarn}>
              הרשמה לחשבון לא זמינה כרגע. אפשר להמשיך בלי חשבון — הכל נשמר בדפדפן הזה.
            </div>
          )}

          <form onSubmit={handleSubmit} className={styles.form} noValidate>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="signup-email">אימייל</label>
              <input
                id="signup-email"
                className={styles.input}
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="your@email.com"
                dir="ltr"
                autoComplete="email"
                disabled={!isSupabaseConfigured}
                readOnly={busy}
                aria-invalid={invalid === "all" || undefined}
                aria-describedby={error ? "signup-error" : undefined}
                required
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="signup-pw">סיסמה</label>
              <div className={styles.passwordWrap}>
                <input
                  id="signup-pw"
                  className={styles.input}
                  type={showPw ? "text" : "password"}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="לפחות 6 תווים"
                  dir="ltr"
                  autoComplete="new-password"
                  disabled={!isSupabaseConfigured}
                  readOnly={busy}
                  aria-invalid={invalid === "all" || invalid === "password" || undefined}
                  aria-describedby={error ? "signup-error" : undefined}
                  required
                />
                <button
                  type="button"
                  className={styles.eyeBtn}
                  onClick={() => setShowPw(v => !v)}
                  aria-label={showPw ? "הסתירו סיסמה" : "הציגו סיסמה"}
                >
                  {showPw ? <Icon name="eyeOff" size={18} /> : <Icon name="eye" size={18} />}
                </button>
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="signup-confirm">אימות סיסמה</label>
              <input
                id="signup-confirm"
                className={styles.input}
                type="password"
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                placeholder="הזינו שוב את הסיסמה"
                dir="ltr"
                autoComplete="new-password"
                disabled={!isSupabaseConfigured}
                readOnly={busy}
                aria-invalid={invalid === "all" || invalid === "confirm" || undefined}
                aria-describedby={error ? "signup-error" : undefined}
                required
              />
            </div>

            <label className={styles.consent}>
              <input
                type="checkbox"
                ref={consentRef}
                className={styles.consentBox}
                aria-invalid={invalid === "consent" || undefined}
                aria-describedby={invalid === "consent" ? "signup-error" : undefined}
                checked={agree}
                onChange={e => setAgree(e.target.checked)}
                disabled={!isSupabaseConfigured || busy}
              />
              <span>
                אני מעל גיל 18, וקראתי ואני מסכים/ה ל
                <Link to="/terms" target="_blank" rel="noopener" className={styles.consentLink}>תנאי השימוש</Link>
                {" "}ול
                <Link to="/privacy" target="_blank" rel="noopener" className={styles.consentLink}>מדיניות הפרטיות</Link>
              </span>
            </label>

            {error && <p id="signup-error" role="alert" className={styles.errorMsg}>{error}</p>}

            <button
              type="submit"
              className={styles.submitBtn}
              disabled={!isSupabaseConfigured || !email || !password || !confirm}
              aria-disabled={busy || undefined}
            >
              {busy ? "יוצרים חשבון…" : "הרשמה"}
            </button>
          </form>

          <p className={styles.or}>או</p>

          {/* "והכל יסונכרן לענן" was not what happens from here: a draft made
              without an account joins it on "צרפו לחשבון" (decision 33d), not by
              itself. "עובר איתכם" is true either way. */}
          <div className={styles.guestBlock}>
            <Link to="/app" className={styles.guestBtn}>המשיכו בלי חשבון ←</Link>
            <p className={styles.guestNote}>רק רוצים לנסות? פותחים חשבון כשתרצו — ומה שבניתם עובר איתכם.</p>
          </div>

          <p className={styles.switchLine}>
            כבר יש לכם חשבון?{" "}
            <Link to="/login" className={styles.switchLink}>כניסה</Link>
          </p>

          <SupportLine className={styles.help} />

        </div>
      </div>
      <AuthAside />
    </main>
  );
}
