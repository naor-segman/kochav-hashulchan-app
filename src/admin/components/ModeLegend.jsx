import ModeTag from "./ModeTag.jsx";
import styles from "./ModeLegend.module.css";

/* The key to the tags (spec §3): at the foot of the sidebar and the drawer,
   and once on the overview. `tone="dark"` on the nav ground. */
export default function ModeLegend({ tone = "light" }) {
  return (
    <dl className={`${styles.legend} ${tone === "dark" ? styles.dark : ""}`} aria-label="מקרא">
      <div className={styles.row}><dt><ModeTag mode="control" /></dt><dd>אפשר לשנות מכאן</dd></div>
      <div className={styles.row}><dt><ModeTag mode="view" /></dt><dd>רק לראות</dd></div>
      <div className={styles.row}><dt><ModeTag mode="code" /></dt><dd>שינוי דורש עבודה בקוד — חוזרים לצ'אט</dd></div>
    </dl>
  );
}
