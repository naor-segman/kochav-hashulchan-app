import { Link } from "react-router-dom";
import Icon from "../../components/ui/Icon.jsx";
import styles from "./AttentionQueue.module.css";

/* "מחכה לכם (N)" (spec §4.1 block 1). Rows come from buildAttentionItems —
   real conditions only. The block never disappears: on a quiet day it says
   so, which is itself the answer to "does anything need me?". */
export default function AttentionQueue({ items, loading = false }) {
  const list = Array.isArray(items) ? items : [];
  return (
    <section className={styles.block} aria-labelledby="attention-title">
      <h2 id="attention-title" className={styles.title}>
        {loading ? "מחכה לכם" : `מחכה לכם (${list.length.toLocaleString("he-IL")})`}
      </h2>
      {loading ? (
        <p className={styles.muted} role="status">בודקים…</p>
      ) : list.length === 0 ? (
        <p className={styles.ok}>
          <span className={styles.okMark} aria-hidden="true"><Icon name="check" size={16} /></span>
          הכל בסדר — אין משהו שמחכה לכם.
        </p>
      ) : (
        <ul className={styles.list}>
          {list.map((it) => (
            <li key={it.id}>
              <Link to={it.to} className={styles.row} data-severity={it.severity}>
                <span className={`${styles.dot} ${it.severity === "red" ? styles.red : styles.warn}`} aria-hidden="true" />
                <span className={styles.text}>{it.text}</span>
                <span className={styles.go} aria-hidden="true"><Icon name="arrowLeft" size={16} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
