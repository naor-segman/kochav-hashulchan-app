import { Link } from "react-router-dom";
import { formatCount } from "../lib/adminFormat.js";
import styles from "./StatTile.module.css";

/* One number on the overview (spec §4.1 block 2). The number is the
   server's; null (not loaded, or the server did not say) is a dash, never a
   zero. Links to the list it summarises. */
export default function StatTile({ label, value, context, to }) {
  const body = (
    <>
      <span className={styles.label}>{label}</span>
      <span className={styles.value}>{formatCount(value)}</span>
      {context ? <span className={styles.context}>{context}</span> : null}
    </>
  );
  return to
    ? <Link to={to} className={`${styles.tile} ${styles.link}`}>{body}</Link>
    : <div className={styles.tile}>{body}</div>;
}
