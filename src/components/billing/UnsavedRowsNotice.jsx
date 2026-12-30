import { useEffect, useState } from "react";
import { readUnsavedRows, clearUnsavedRows, UNSAVED_ROWS_EVENT } from "../../utils/unsavedRows.js";
import styles from "./RecordsNotice.module.css";

/**
 * "לא נשמרו — אין מקום בחבילה" (review of 30.12 #5). Rows this device let go
 * of when the cloud refused a save for records — two managers adding at
 * once near 100% — kept on this device with their names, so nothing is lost
 * silently. Stays until the host closes it; it is on this device only.
 */
export default function UnsavedRowsNotice({ ev }) {
  const id = ev?.id;
  const [rows, setRows] = useState(() => readUnsavedRows(id));
  useEffect(() => {
    const read = () => setRows(readUnsavedRows(id));
    read();
    const on = (e) => { if (!e?.detail?.eventId || e.detail.eventId === id) read(); };
    window.addEventListener(UNSAVED_ROWS_EVENT, on);
    return () => window.removeEventListener(UNSAVED_ROWS_EVENT, on);
  }, [id]);
  if (!id || !rows.length) return null;

  return (
    <section className={`${styles.notice} ${styles.high}`} aria-labelledby="unsaved-rows-title" data-unsaved-rows={rows.length}>
      <h2 className={styles.title} id="unsaved-rows-title">לא נשמרו — אין מקום בחבילה</h2>
      <p className={styles.body}>
        {rows.length === 1 ? "הרשומה הזו נוספה" : `${rows.length} הרשומות האלה נוספו`} כאן בזמן שהרשימה התמלאה גם ממכשיר אחר,
        ולכן לא נשמרו. הן שמורות במכשיר הזה — אחרי הגדלת החבילה, הוסיפו אותן שוב.
      </p>
      <ul className={styles.unsavedList}>
        {rows.map((g) => (
          <li key={g.id}>{(typeof g.name === "string" && g.name.trim()) || "אורח ללא שם"}{g.phone ? <> · <bdi dir="ltr">{g.phone}</bdi></> : null}</li>
        ))}
      </ul>
      <div className={styles.actions}>
        <button type="button" className={styles.wa} onClick={() => { clearUnsavedRows(id); setRows([]); }}>
          הבנתי, אפשר להסתיר
        </button>
      </div>
    </section>
  );
}
