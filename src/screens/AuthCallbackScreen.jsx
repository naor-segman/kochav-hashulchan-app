import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase.js";
import { authLinkParams, linkFailed } from "../lib/authRedirect.js";
import { peekDraftCarry, signupDraftHere, clearSignupDraftHere } from "../utils/draftCarry.js";
import { COMPANY } from "../data/company.js";
import styles from "./LoginScreen.module.css";
import Logo from "../components/brand/Logo.jsx";
import SupportLine from "../components/support/SupportLine.jsx";
import AuthAside from "../components/auth/AuthAside.jsx";

/* Where the signup-confirmation email lands (131, owner 3.10).
 *
 * The email used to carry Supabase's own /verify link — a one-time GET that a
 * mail scanner spends before the person ever clicks (the reset link failed for
 * the owner exactly that way). It now links here with
 * `?token_hash=…&type=email` (supabase/email-templates/confirm-signup.html),
 * and the token is spent only when the person presses the button. A scanner
 * reads the page; it does not press the button.
 *
 * A link from before the change (no token_hash) still works the old way:
 * Supabase has already verified it and left a session.
 */
const TYPES = new Set(["email", "signup"]);

function readLink() {
  // The address as it was OPENED: supabase-js reads and wipes the fragment of
  // an old link before this lazy screen renders (see lib/authRedirect.js).
  const p = authLinkParams("/auth/callback");
  const type = p.type || "";
  return {
    tokenHash: TYPES.has(type) ? (p.token_hash || "") : "",
    type,
    // Supabase's redirect for a spent or expired link: #error=access_denied&error_code=otp_expired…
    failed: linkFailed(p),
    // What an old link carries when Supabase verified it on the way here.
    accessToken: p.access_token || "",
  };
}

export default function AuthCallbackScreen() {
  const navigate = useNavigate();
  const [link] = useState(readLink);
  // "confirm" (waiting for the click) | "checking" | "ok" | "failed"
  const [state, setState] = useState(() =>
    link.tokenHash ? "confirm" : (!supabase || link.failed || !link.accessToken) ? "failed" : "checking");
  const [busy, setBusy] = useState(false);
  // Who is signed in here when the link failed. A signed-in person opening a
  // spent or bare link was told "פשוט היכנסו לחשבון" — while already in one
  // (verifier, 192 ACC-12). The link still failed; the way on is the account
  // this browser is in, named, so a link meant for another address does not
  // pass for this one.
  const [signedInAs, setSignedInAs] = useState("");
  useEffect(() => {
    if (state !== "failed" || !supabase) return undefined;
    let live = true;
    supabase.auth.getSession()
      .then(({ data }) => { if (live) setSignedInAs(data?.session?.user?.email || ""); })
      .catch(() => {});
    return () => { live = false; };
  }, [state]);

  // The old link: Supabase verified it on the way here and left a session.
  // No client, or a request that fails, is "failed" — it was neither, and the
  // page said "מאמתים…" forever (review 5.10, measured 10s and a reload).
  //
  // Only a session THIS link created counts (192 ACC-12). "Any session at all"
  // used to mean success, and supabase-js keeps an existing session when a
  // link fails — so a phone signed in to another account opened a spent link
  // (#error=…otp_expired) and read "האימייל אושר ✓", then landed in the OTHER
  // account. The link's own error is a failure; a link with no token of its
  // own confirmed nothing; and a token is a success only if the client
  // accepted it (initialize() reports the URL sign-in's own result).
  useEffect(() => {
    // The link's own error, or no token of its own: "failed" from the start.
    if (link.tokenHash || !supabase || link.failed || !link.accessToken) return undefined;
    let tid;
    let live = true;
    const fail = () => { if (live) setState("failed"); };
    (async () => {
      const init = await supabase.auth.initialize();
      if (init?.error) return fail();
      const { data } = await supabase.auth.getSession();
      if (!live) return;
      if (data?.session) {
        setState("ok");
        tid = setTimeout(() => navigate("/app", { replace: true }), 1200);
      } else {
        fail();
      }
    })().catch(fail);
    return () => { live = false; clearTimeout(tid); };
  }, [link, navigate]);

  const confirm = async () => {
    if (busy) return;
    // The button did nothing at all without a client (review 5.10).
    if (!supabase) { setState("failed"); return; }
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type });
      if (error) { setState("failed"); return; }
      // The signup was made from inside an event built without an account, on
      // ANOTHER device (192 ACC-03): this one has no such event, and an empty
      // account here invited the host to build it again — two events, two
      // names. Say where it is, and do not rush past it.
      //
      // A new tab of the SAME browser has no carry mark either (it is per
      // tab), and read "on the device you signed up from" about the computer
      // it was on (verifier). The per-browser mark tells the two apart.
      const user = data?.user || data?.session?.user;
      const meta = user?.user_metadata;
      if (meta?.draft_on_signup_device && !peekDraftCarry()) {
        const here = signupDraftHere(user?.email);
        clearSignupDraftHere();
        setState(here ? "otherTab" : "elsewhere");
        return;
      }
      setState("ok");
      setTimeout(() => navigate("/app", { replace: true }), 1200);
    } catch {
      setState("failed");
    } finally {
      setBusy(false);
    }
  };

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
          <h1 className={styles.title}>אישור כתובת האימייל</h1>

          {state === "confirm" && (
            <>
              <p className={styles.confirmBody}>עוד לחיצה אחת, והחשבון שלכם מוכן.</p>
              <button type="button" className={styles.submitBtn} onClick={confirm} aria-disabled={busy || undefined}>
                {busy ? "מאשרים…" : "אישור והמשך"}
              </button>
            </>
          )}
          {state === "checking" && <p className={styles.confirmBody} role="status">מאמתים…</p>}
          {state === "ok" && <p className={styles.forgotSuccess} role="status">האימייל אושר ✓ מעבירים אתכם…</p>}
          {state === "elsewhere" && (
            <>
              <p className={styles.forgotSuccess} role="status">האימייל אושר ✓ החשבון מוכן.</p>
              <p className={styles.confirmBody}>
                את האירוע שהתחלתם לבנות במכשיר שבו נרשמתם אין צורך לבנות מחדש:
                המסך שם ייכנס לחשבון לבד (או היכנסו שם), האירוע יעבור לחשבון — ויופיע גם כאן.
              </p>
              {/* A full load, not a route change: by the time this is pressed
                  the other device has usually uploaded the event, and a fresh
                  start reads the account from the cloud. */}
              <a href="/app" className={styles.submitBtn} style={{ textAlign: "center", textDecoration: "none" }}>
                לאירועים שלי ←
              </a>
            </>
          )}
          {state === "otherTab" && (
            <>
              <p className={styles.forgotSuccess} role="status">האימייל אושר ✓ החשבון מוכן.</p>
              <p className={styles.confirmBody}>
                האירוע שהתחלתם לבנות בדפדפן הזה עובר לחשבון: הלשונית שבה נרשמתם תיכנס לחשבון לבד
                כשתחזרו אליה — או לחצו כאן.
              </p>
              <a href="/app" className={styles.submitBtn} style={{ textAlign: "center", textDecoration: "none" }}>
                לאירועים שלי ←
              </a>
            </>
          )}
          {state === "failed" && !signedInAs && (
            <>
              <div className={styles.noticeWarn} role="status">
                הקישור הזה כבר לא פעיל. אם כבר אישרתם את האימייל — פשוט היכנסו לחשבון.
              </div>
              <Link to="/login" className={styles.submitBtn} style={{ textAlign: "center", textDecoration: "none" }}>
                לכניסה לחשבון
              </Link>
            </>
          )}
          {state === "failed" && signedInAs && (
            <>
              <div className={styles.noticeWarn} role="status">
                הקישור הזה כבר לא פעיל. בדפדפן הזה אתם מחוברים כ־<bdi dir="ltr">{signedInAs}</bdi>.
              </div>
              <a href="/app" className={styles.submitBtn} style={{ textAlign: "center", textDecoration: "none" }}>
                לאירועים שלי ←
              </a>
              <p className={styles.switchLine}>
                הקישור נשלח לכתובת אחרת? <Link to="/login" className={styles.switchLink}>כניסה לחשבון אחר</Link>
              </p>
            </>
          )}
          <SupportLine className={styles.help} />
        </div>
      </div>
      <AuthAside />
    </main>
  );
}
