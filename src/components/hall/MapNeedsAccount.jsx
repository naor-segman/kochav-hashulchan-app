import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import { markDraftCarry } from "../../utils/draftCarry.js";
import Icon from "../ui/Icon.jsx";
import base from "../../styles/screenBase.module.css";
import styles from "./HallDetect.module.css";

/**
 * Reading a venue map needs an account (192 T-03). The map is read by AI on
 * our server and every reading is counted against the event's cloud row
 * (WORKPLAN 164), so an event made without an account cannot be read at all.
 * A signed-out host who uploaded one was told "האירוע עוד לא נשמר בחשבון. חכו
 * רגע ונסו שוב." — a wait that can never end — and the image was written into
 * the event anyway. Said BEFORE the file picker now, with the way forward and
 * what still works without an account.
 *
 * Signing up from here carries the draft into the new account, as the share
 * gate does (utils/draftCarry.js). `onPhotoOnly` (195.3): keep the photo
 * alone, unread, to place the tables on by hand.
 */
export default function MapNeedsAccount({ onClose, onPhotoOnly }) {
  const ref = useRef(null);
  const location = useLocation();
  const from = location.pathname + location.search;

  useRestoreFocus();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  }, []);

  return (
    <dialog ref={ref} className={styles.gate} aria-labelledby="map-gate-title"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === ref.current) onClose(); }}>
      <div className={styles.gateHead}>
        <Icon name="cloud" size={22} />
        <h2 id="map-gate-title" className={styles.title}>כדי לקרוא את המפה צריך חשבון</h2>
        <button type="button" className={styles.close} onClick={onClose} aria-label="סגירה">✕</button>
      </div>
      <div className={styles.gateBody}>
        <p>את המפה קורא AI בשרת שלנו, וכל קריאה נרשמת לאירוע — ולכן היא עובדת רק לאירוע ששמור בחשבון. האירוע הזה נוצר בלי חשבון, והוא שמור רק בדפדפן הזה.</p>
        <p className={styles.gateStrong}>פותחים חשבון חינם, וכל מה שבניתם עובר איתכם.</p>
        {/* 195.3: the sketch tab is gone — the photo alone goes on the same
            hall map, from here. */}
        <p className={styles.gateAlt}>
          {onPhotoOnly
            ? "בינתיים אפשר לבנות את האולם בלחיצה, או להעלות רק את הצילום — הוא יופיע מתחת למפה, ותמקמו עליו את השולחנות ביד."
            : "בינתיים אפשר למקם את השולחנות על הצילום ביד — גוררים כל שולחן למקום שלו במפה."}
        </p>
        {onPhotoOnly && (
          <button type="button" className={[base.btnSm, base.btnGhost, styles.gatePhoto].join(" ")} onClick={onPhotoOnly}>
            להעלות רק את הצילום
          </button>
        )}
        <div className={styles.foot}>
          <Link to="/signup" state={{ from }} onClick={() => markDraftCarry()} className={base.btnPrimary}>
            פתחו חשבון חינם <Icon name="arrowLeft" size={15} />
          </Link>
          <Link to="/login" state={{ from }} onClick={() => markDraftCarry()} className={base.btnSecondary}>
            כבר יש לי חשבון
          </Link>
        </div>
      </div>
    </dialog>
  );
}
