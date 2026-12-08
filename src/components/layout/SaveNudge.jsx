import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { markDraftCarry } from "../../utils/draftCarry.js";
import { shouldNudgeSave } from "../../utils/saveNudge.js";
import styles from "./SaveNudge.module.css";

/* 178 (owner, 8.12): trying the whole product without an account stays open —
 * it costs nothing, everything is kept in the visitor's own browser, and AI
 * and sharing already need an account. The weak spot is not too much access:
 * it is that the work can vanish with a cleared browser or a new phone, and we
 * never learn who built it. So after REAL work, one quiet line offers to keep
 * it. It blocks nothing, and "לא עכשיו" hides it for this visit only. */

const KEY = "save_nudge_dismissed";
const dismissedThisVisit = () => {
  try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; }
};

export default function SaveNudge({ event }) {
  const location = useLocation();
  const [hidden, setHidden] = useState(dismissedThisVisit);
  if (hidden || !shouldNudgeSave(event)) return null;

  const dismiss = () => {
    try { sessionStorage.setItem(KEY, "1"); } catch { /* private mode: hidden until reload */ }
    setHidden(true);
  };

  return (
    <div className={styles.bar} role="region" aria-label="שמירת העבודה">
      <p className={styles.text}>
        מה שבניתם שמור רק בדפדפן הזה. <strong>שמרו אותו — חשבון חינם, 20 שניות.</strong>
      </p>
      <div className={styles.actions}>
        {/* Signing up from inside the draft carries it into the account
            (draftCarry.js), as the header's "הצטרפו" does. */}
        <Link to="/signup" state={{ from: location.pathname + location.search }}
              onClick={() => markDraftCarry()} className={styles.save}>
          פתחו חשבון חינם
        </Link>
        <button type="button" className={styles.later} onClick={dismiss}>לא עכשיו</button>
      </div>
    </div>
  );
}
