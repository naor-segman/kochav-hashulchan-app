import BotFace from "./BotFace.jsx";
import styles from "./BotButton.module.css";

/* The character as a floating button, bottom right — in the app (HelpBuddy)
 * and on the home and pricing pages (HelpChoose, owner 31.12: "להציף גם שם").
 * One drawing; where it floats and what a press opens are the caller's — a
 * wrapper positions it, so no two stylesheets set `position` on one element. */
export default function BotButton({ tag, ref, ...rest }) {
  return (
    <button type="button" ref={ref} className={styles.btn} {...rest}>
      <BotFace size={56} className={styles.face} />
      <span className={styles.tag} aria-hidden="true">{tag}</span>
    </button>
  );
}
