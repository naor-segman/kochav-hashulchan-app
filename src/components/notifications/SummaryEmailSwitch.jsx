import { useState } from "react";
import styles from "./DailyPushSettings.module.css";
import { setSummaryEmail } from "../../utils/summaryEmail.js";

/* ── "גם במייל" — the evening summary by email too (WORKPLAN 166) ──────────
 * 💬 Owner 14.12: "כן, עם אופציה לבחירה אם הם רוצים גם למייל."
 *
 * Per account (push is per device). Rendered by DailyPushSettings only while
 * the server can send email (summary_email_available). The switch shows what
 * the SERVER stored: it flips only when set_summary_email answers.
 * ─────────────────────────────────────────────────────────────────────────── */

export default function SummaryEmailSwitch({ initialOn = false, email = "", label = "גם במייל" }) {
  const [on, setOn] = useState(!!initialOn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggle = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      setOn(await setSummaryEmail(!on));
    } catch {
      setError("לא הצלחנו לשמור את הבחירה. נסו שוב בעוד רגע.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.mail} data-state={on ? "mail-on" : "mail-off"}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby={email ? "summary-mail-to" : undefined}
        className={styles.switch}
        onClick={toggle}
        aria-busy={busy || undefined}
      >
        <span className={styles.switchText}>{label}</span>
        <span className={styles.track} aria-hidden="true"><span className={styles.thumb} /></span>
      </button>
      {email && (
        <p id="summary-mail-to" className={styles.mailTo}>
          {on ? "הסיכום מגיע אל" : "הסיכום יגיע אל"} <span dir="ltr" className={styles.address}>{email}</span>
        </p>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
  );
}
