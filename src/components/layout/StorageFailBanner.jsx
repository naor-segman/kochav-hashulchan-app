import { useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import { storageWriteFailing, subscribeStorageWrite } from "../../utils/storage.js";
import styles from "./SessionLostBanner.module.css";

/**
 * Nothing is being saved on this device (audit CD-03, 11.12): the browser's
 * storage is full or blocked. It used to be a four-second toast at most —
 * and nothing at all when storage was blocked — after which every edit showed
 * its "✓" while nothing was kept. Stays until a write succeeds again.
 */
export default function StorageFailBanner({ signedIn = false }) {
  const failing = useSyncExternalStore(subscribeStorageWrite, storageWriteFailing, () => false);
  if (!failing) return null;
  return (
    <div className={styles.banner} role="alert">
      <span className={styles.icon} aria-hidden="true"><Icon name="alert" size={18} /></span>
      <div className={styles.body}>
        <b className={styles.title}>השינויים לא נשמרים במכשיר הזה</b>
        <span className={styles.sub}>
          {signedIn
            ? "האחסון בדפדפן מלא או חסום. מה שמגיע לענן נשמר שם — אבל אל תסגרו את הדף עד שתראו שהכל סונכרן, ומומלץ לייצא את רשימת האורחים לאקסל."
            : "האחסון בדפדפן מלא או חסום, ומה שתשנו עכשיו יאבד כשתסגרו את הדף. התחברו לחשבון כדי לשמור בענן, או ייצאו את רשימת האורחים לאקסל."}
        </span>
      </div>
      {!signedIn && (
        <div className={styles.actions}>
          <Link to="/signup" className={styles.login}>שמירה בחשבון</Link>
        </div>
      )}
    </div>
  );
}
