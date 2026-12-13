import styles from "./NotMigrated.module.css";

/* The calm box (spec ground rule 2). The new functions wait for the owner's
   yes before they reach the server; until then a screen that needs one says
   so in one sentence — never a blank page, never a red error. */
export default function NotMigrated({ title = "מחכה לעדכון השרת" }) {
  return (
    <div className={styles.box} role="status">
      <strong className={styles.title}>{title}</strong>
      <p className={styles.text}>החלק הזה יעבוד אחרי עדכון השרת (מחכה לאישור שלכם).</p>
    </div>
  );
}
