import { Link, useLocation } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import { markDraftCarry } from "../../utils/draftCarry.js";
import base from "../../styles/screenBase.module.css";
import styles from "./AccountNeeded.module.css";

/**
 * A screen whose feature lives in the cloud, opened on an event that has no
 * account behind it (guest mode).
 *
 * The RSVP answers and the shared table told such a host "האירוע עדיין לא
 * סונכרן לענן" — jargon, at the bottom of the screen, with nothing to press,
 * and worded as if waiting would fix it. The shared table even showed "הקישור
 * פעיל" and a green switch above it, for a link that opens nothing (192 DP-07,
 * DP-08). This says plainly what is needed and offers it, the same two ways
 * the share gate does — and like the gate, signing up carries the event.
 *
 * @param {string} title  what needs an account, as a sentence
 * @param {string} text   why — what happens on the other end
 * @param {string} [tour] the data-tour key the screen's tour points at
 */
export default function AccountNeeded({ title, text, tour }) {
  const location = useLocation();
  const from = location.pathname + location.search;
  return (
    <div data-tour={tour} className={[base.card, styles.card].join(" ")}>
      {/* The mark beside the title, not on a line of its own above it: 52px
          that kept the sign-up below the fold of a phone (192 r3). */}
      <div className={styles.head}>
        <div className={styles.mark} aria-hidden="true"><Icon name="cloud" size={20} /></div>
        <h2 className={styles.title}>{title}</h2>
      </div>
      <p className={styles.text}>{text}</p>
      <p className={styles.text}>כל מה שבניתם עד עכשיו עובר איתכם לחשבון.</p>
      <div className={styles.actions}>
        <Link to="/signup" state={{ from }} onClick={() => markDraftCarry()} className={styles.primary}>
          פתחו חשבון חינם <Icon name="arrowLeft" size={15} />
        </Link>
        <Link to="/login" state={{ from }} onClick={() => markDraftCarry()} className={styles.secondary}>
          כבר יש לי חשבון
        </Link>
      </div>
    </div>
  );
}
