import { Link } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import styles from "./SessionLostBanner.module.css";

/**
 * The account's session ended without the host choosing it (owner 11.12):
 * an expired or revoked refresh token, a sign-out in another tab. Before,
 * the app slipped into signed-out mode with nothing on screen to say so, and
 * whatever the host did next was saved on this device only — the computer and
 * the phone ended up showing different events on the same account.
 */
export default function SessionLostBanner({ onDismiss }) {
  return (
    <div className={styles.banner} role="alert">
      <span className={styles.icon} aria-hidden="true"><Icon name="cloud" size={18} /></span>
      <div className={styles.body}>
        <b className={styles.title}>החיבור לחשבון נותק במכשיר הזה</b>
        <span className={styles.sub}>
          מה שתעשו עכשיו יישמר רק כאן, ולא יגיע למכשירים האחרים שלכם. התחברו שוב — והכל יסונכרן.
        </span>
      </div>
      <div className={styles.actions}>
        <Link to="/login" className={styles.login}>התחברו שוב</Link>
        <button type="button" className={styles.close} onClick={onDismiss} aria-label="הסתירו את ההודעה">✕</button>
      </div>
    </div>
  );
}
