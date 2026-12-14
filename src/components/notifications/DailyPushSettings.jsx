import { useEffect, useState } from "react";
import Icon from "../ui/Icon.jsx";
import styles from "./DailyPushSettings.module.css";
import SummaryEmailSwitch from "./SummaryEmailSwitch.jsx";
import { loadSummaryEmail } from "../../utils/summaryEmail.js";
import {
  pushSupport, subscribeDailySummary, unsubscribeDailySummary, resyncSubscription,
} from "../../utils/pushSubscription.js";

/* ── The evening summary on the host's phone (WORKPLAN 166) ─────────────────
 * 💬 Owner 13.12: "לטלפון של המשתמש או לאפליקציה, אני רוצה שהוא יקבל סיכום
 * יומי של מה שנעשה וכמה אישורי הגעה או כל מידע חשוב".
 *
 * Per DEVICE, not per account: a host turns it on on the phone they carry.
 * Each state says what to do next — on an iPhone in a Safari tab that means
 * adding the site to the home screen first, which is the only way Safari
 * delivers a notification at all. Nothing here is offered in a build without
 * the VAPID public key (pushSubscription.js).
 *
 * EMAIL (owner 14.12: "כן, עם אופציה לבחירה אם הם רוצים גם למייל"): per
 * account, "גם במייל" (SummaryEmailSwitch), offered only while the server can
 * send email. It stands on its own: on an iPhone in a Safari tab, in a browser
 * with no push, or in a build without the VAPID key, the email choice is still
 * there — the section then exists for it alone.
 * ─────────────────────────────────────────────────────────────────────────── */

const ERRORS = {
  denied: "ההתראות לא אושרו. כדי לקבל את הסיכום, אפשרו התראות לאתר בהגדרות הדפדפן ונסו שוב.",
  no_worker: "האפליקציה עוד נטענת בטלפון הזה. רעננו את הדף ונסו שוב.",
  default: "לא הצלחנו להפעיל את הסיכום כרגע. נסו שוב בעוד רגע.",
};

export default function DailyPushSettings({ userId, email, sectionClassName, labelClassName }) {
  const [support, setSupport] = useState(() => pushSupport());
  const [on, setOn] = useState(null);        // null: still checking
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mail, setMail] = useState(null);    // null: still asking the server; then { available, on }

  useEffect(() => {
    let cancelled = false;
    loadSummaryEmail().then((r) => { if (!cancelled) setMail(r); });
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (support !== "ok") return undefined;
    let cancelled = false;
    // "On" only when this browser's subscription belongs to the account
    // signed in now. One that another account turned on is never moved here
    // silently — only the button below moves a device (pushSubscription.js).
    resyncSubscription(undefined, undefined, userId).then((state) => {
      if (!cancelled) setOn(state === "on");
    });
    return () => { cancelled = true; };
  }, [support, userId]);

  const pushOffered = support !== "unconfigured";
  const mailOffered = mail?.available === true;
  if (!pushOffered && !mailOffered) return null;

  const turnOn = async () => {
    setBusy(true); setError("");
    try {
      await subscribeDailySummary(undefined, undefined, userId);
      setOn(true);
    } catch (e) {
      setError(ERRORS[e?.message] || ERRORS.default);
      if (e?.message === "denied") setSupport(pushSupport());
    } finally {
      setBusy(false);
    }
  };
  const turnOff = async () => {
    setBusy(true); setError("");
    try {
      await unsubscribeDailySummary();
      setOn(false);
    } catch {
      setError("לא הצלחנו לכבות כרגע. נסו שוב בעוד רגע.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={sectionClassName} aria-labelledby="daily-push-title" data-testid="daily-push">
      <h2 id="daily-push-title" className={labelClassName}>
        {!mailOffered ? "סיכום יומי לטלפון" : pushOffered ? "סיכום יומי לטלפון ולמייל" : "סיכום יומי במייל"}
      </h2>
      <p className={styles.lead}>
        כל ערב בשמונה נשלח {mailOffered ? "" : "לטלפון "}סיכום קצר: מי אישר הגעה, מי פתח את הקישור האישי ומה מחכה מחר.
        רק כשיש משהו חדש, ולא יותר מפעם ביום.
      </p>

      {support === "ios-install" && (
        <div className={styles.steps} data-state="ios-install">
          <p className={styles.stepsTitle}>באייפון, קודם מוסיפים את האתר למסך הבית:</p>
          <ol className={styles.stepList}>
            <li>בספארי, לוחצים על כפתור השיתוף (הריבוע עם החץ למעלה)</li>
            <li>בוחרים &quot;הוספה למסך הבית&quot;</li>
            <li>פותחים את האפליקציה מהמסך הבית, נכנסים לחשבון וחוזרים לכאן</li>
          </ol>
        </div>
      )}

      {support === "unsupported" && (
        <p className={styles.note} data-state="unsupported">
          הדפדפן הזה לא מקבל התראות. בטלפון אפשר לפתוח את האתר בכרום (אנדרואיד) או להוסיף אותו למסך הבית (אייפון).
        </p>
      )}

      {support === "denied" && (
        <p className={styles.note} data-state="denied">
          ההתראות חסומות לאתר הזה בהגדרות הדפדפן. כדי לקבל את הסיכום, אפשרו התראות לאתר ורעננו את הדף.
        </p>
      )}

      {support === "ok" && on === true && (
        <div className={styles.row} data-state="on">
          <p className={styles.on}><Icon name="check" size={14} /> הטלפון הזה מקבל את הסיכום היומי.</p>
          <button type="button" className={styles.secondary} onClick={turnOff} aria-disabled={busy || undefined} disabled={busy}>
            {busy ? "מכבים…" : "הפסיקו את הסיכום בטלפון הזה"}
          </button>
        </div>
      )}

      {support === "ok" && on === false && (
        <div className={styles.row} data-state="off">
          <button type="button" className={styles.primary} onClick={turnOn} aria-disabled={busy || undefined} disabled={busy}>
            {busy ? "מפעילים…" : "שלחו לי סיכום יומי"}
          </button>
        </div>
      )}

      {error && <p role="alert" className={styles.error}>{error}</p>}

      {mailOffered && (
        <SummaryEmailSwitch
          key={userId}
          initialOn={mail.on}
          email={email}
          label={pushOffered ? "גם במייל" : "שלחו לי את הסיכום במייל"}
        />
      )}

      <p className={styles.hint}>גם בלי התראות, הסיכום מחכה לכם בעמוד של כל אירוע.</p>
    </section>
  );
}
