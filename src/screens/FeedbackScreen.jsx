import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import styles from "./LegalScreen.module.css";
import Logo from "../components/brand/Logo.jsx";
import fb from "./FeedbackScreen.module.css";
import SectionMark from "../components/ui/SectionMark.jsx";
import Footer from "../components/layout/Footer.jsx";
import { COMPANY, supportEmail, supportMailto } from "../data/company.js";
import { submitFeedback, submitProblemReport, describeDevice } from "../utils/feedbackReport.js";
import { submitLead, isReachableContact } from "../utils/leadClient.js";
import { scrubRoute } from "../utils/errorReport.js";
import { useAuth } from "../hooks/useAuth.js";

/* Somewhere to say what went wrong.  Checklist 25.
 *
 * The error reporter catches crashes. It cannot catch the button nobody finds,
 * the wording that misleads, or the step that works and is still the wrong
 * step — none of those throw. The only way those reach the owner is if someone
 * types them, and the only way someone types them is if there is somewhere to
 * type. Before the pilot, that somewhere has to exist.
 *
 * This replaces the account screen's `mailto:` link, which depended on the
 * reader having a mail client, arrived with no context about which screen or
 * which browser, and — until the domain is bought — pointed at a mailbox that
 * does not exist. The mail route is still offered underneath, for anyone who
 * would rather write an email.
 *
 * 195.7b — SIGNED IN, it is the problem report: it goes to the report-problem
 * function (saved for the panel's "תקלות ופניות", emailed to support, and an
 * automatic "קיבלנו" to the account's own address), with the event and the
 * screen the app's "דווחו על תקלה" link handed over in the router state, and
 * the device. The reply goes to the account's email — there is no address
 * field to type someone else's into.
 *
 * 195 (owner's decisions 16 / 17, 30.12) — the page is "פנייה לתמיכה" (it was
 * "ספרו לנו"), reached from the top bar's "?" menu. SIGNED OUT with a way to
 * reach the sender, it is a LEAD (submit-lead → the panel's "לידים" and an
 * email to plan@), not support; signed out without one it stays anonymous
 * feedback, as before.
 */

const KINDS = [
  { id: "bug",   label: "משהו לא עובד" },
  { id: "idea",  label: "רעיון לשיפור" },
  { id: "other", label: "משהו אחר" },
];

const MAX = 4000;

export default function FeedbackScreen() {
  const { user } = useAuth();
  const { state, pathname } = useLocation();
  const [params] = useSearchParams();
  const fromApp = state && typeof state === "object" ? state : null;
  const [kind, setKind]       = useState("bug");
  const [mailed, setMailed]   = useState(false);
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult]   = useState(null);   // null | "ok" | reason string
  // Signed out: was it saved as a lead (a way back to the sender), or as
  // anonymous feedback with the contact kept as text?
  const [asLead, setAsLead]   = useState(false);

  const tooLong = message.length > MAX;
  const canSend = message.trim().length > 0 && !tooLong && !sending;

  async function onSubmit(e) {
    e.preventDefault();
    if (!canSend) return;
    setSending(true);
    let r, lead = false;
    if (user) {
      r = await submitProblemReport({ kind, message, contact, eventId: fromApp?.eventId, from: fromApp?.from });
    } else {
      // A contact that is neither an address nor a phone is not a lead — and
      // a lead the server will not take is not lost either: both are saved
      // as anonymous feedback, the contact kept as text (review of 30.12 #7).
      if (isReachableContact(contact)) {
        r = await submitLead({ source: "form", contact, message, context: { kind, route: scrubRoute(fromApp?.from || pathname) } });
        lead = r.ok;
      }
      if (!r || (!r.ok && r.reason === "invalid")) r = await submitFeedback({ kind, message, contact });
    }
    setAsLead(lead);
    setSending(false);
    setMailed(!!(r.ok && r.mailed));
    setResult(r.ok ? "ok" : r.reason);
  }

  function reset() {
    setMessage("");
    setContact("");
    setAsLead(false);
    setResult(null);
  }

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <Link to="/" className={styles.logo}>
          <Logo tone="dark" className={styles.logoArt} title={COMPANY.name} />
        </Link>
      </header>

      <main className={styles.main}>
        <div className={styles.titleRow}>
          <SectionMark name="help" size={26} tile />
          <h1 className={styles.title}>פנייה לתמיכה</h1>
        </div>

        <p className={fb.hint}>
          מצאתם משהו שלא עובד, או שיש לכם רעיון? כתבו כאן וזה מגיע ישירות אלינו.
          אנחנו קוראים כל הודעה.
        </p>

        {user && result !== "ok" && (
          <ul className={fb.context} aria-label="מה יצורף לדיווח">
            <li className={fb.contextHead}>{params.get("kind") === "bug" ? "דיווח על תקלה — יצורפו אליו:" : "יצורפו להודעה:"}</li>
            {fromApp?.eventName ? <li>האירוע: <bdi>{fromApp.eventName}</bdi></li> : null}
            <li>המכשיר: <bdi dir="ltr">{describeDevice()}</bdi></li>
            <li>נחזור אליכם למייל של החשבון: <bdi dir="ltr">{user.email}</bdi></li>
          </ul>
        )}

        {result === "ok" ? (
          <div className={fb.ok} role="status">
            <strong>קיבלנו. תודה.</strong>
            <br />
            {user
              ? (mailed
                ? <>שלחנו אישור למייל <bdi dir="ltr">{user.email}</bdi>. ניצור קשר בהקדם — ובמידת הצורך גם בטלפון.</>
                : "ניצור קשר בהקדם — במייל של החשבון, ובמידת הצורך גם בטלפון.")
              : asLead
                ? "נחזור אליכם בהקדם."
                : contact.trim()
                  ? "כדי שנוכל לחזור אליכם, השאירו בפעם הבאה מייל או מספר טלפון."
                  : "אם תרצו שנחזור אליכם, השאירו בפעם הבאה דרך ליצור קשר."}
            <br />
            <button type="button" className={fb.again} onClick={reset}>
              לכתוב עוד משהו
            </button>
          </div>
        ) : (
          <form className={fb.form} onSubmit={onSubmit}>
            <div className={fb.field}>
              <span className={fb.label} id="kindLabel">על מה מדובר?</span>
              <div className={fb.kinds} role="group" aria-labelledby="kindLabel">
                {KINDS.map(k => (
                  <button
                    key={k.id}
                    type="button"
                    className={[fb.kind, kind === k.id && fb.kindOn].filter(Boolean).join(" ")}
                    aria-pressed={kind === k.id}
                    onClick={() => setKind(k.id)}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={fb.field}>
              <label className={fb.label} htmlFor="fbMessage">מה קרה?</label>
              <span className={fb.hint}>
                ככל שתכתבו יותר פרטים — באיזה מסך הייתם, מה לחצתם ומה ציפיתם שיקרה — כך נוכל לתקן מהר יותר.
              </span>
              <textarea
                id="fbMessage"
                className={fb.textarea}
                value={message}
                onChange={e => setMessage(e.target.value)}
                required
              />
              {message.length > MAX - 400 && (
                <span className={fb.counter}>
                  {message.length.toLocaleString("he-IL")} מתוך {MAX.toLocaleString("he-IL")} תווים
                </span>
              )}
            </div>

            <div className={fb.field}>
              <label className={fb.label} htmlFor="fbContact">
                {user ? "טלפון לחזרה (לא חובה)" : "איך לחזור אליכם? (לא חובה)"}
              </label>
              <input
                id="fbContact"
                className={fb.input}
                value={contact}
                onChange={e => setContact(e.target.value)}
                placeholder={user ? "מספר טלפון" : "אימייל או טלפון"}
                type={user ? "tel" : "text"}
                inputMode={user ? "tel" : undefined}
                dir={user ? "ltr" : undefined}
                autoComplete="off"
              />
            </div>

            {result && result !== "ok" && (
              <div className={fb.bad} role="alert">
                {result === "invalid"
                  ? "לא הצלחנו לקרוא את פרטי הקשר. כתבו מייל או מספר טלפון, או כתבו לנו במייל — "
                  : result === "throttled"
                  ? (user
                    ? "שלחתם כמה דיווחים ברצף, ולא הצלחנו לשמור את האחרון. נסו שוב בעוד כמה דקות, או כתבו לנו במייל — "
                    : "התקבלו הרבה הודעות ברגע זה ולא הצלחנו לשמור את שלכם. נסו שוב בעוד כמה דקות — ")
                  : "לא הצלחנו לשלוח את ההודעה. אפשר לנסות שוב, או לכתוב לנו במייל — "}
                <a href={supportMailto("משוב")}>{supportEmail()}</a>
              </div>
            )}

            <div className={fb.actions}>
              <button type="submit" className={fb.submit} disabled={!canSend}>
                {sending ? "שולח…" : "שליחה"}
              </button>
              {tooLong && (
                <span className={fb.counter}>ההודעה ארוכה מדי — קצרו מעט</span>
              )}
            </div>
          </form>
        )}

        <p className={fb.privacy}>
          יחד עם ההודעה נשמרים המסך שממנו נשלחה וסוג הדפדפן{user ? ", והאירוע שממנו הגעתם" : ""}, כדי שנוכל לשחזר את התקלה.
          לא נשמרים פרטי אורחים, ואם השארתם דרך ליצור קשר — היא משמשת רק כדי לחזור אליכם.
        </p>
      </main>

      <Footer />
    </div>
  );
}
