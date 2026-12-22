import { useState } from "react";
import { Link } from "react-router-dom";
import InlineConfirm from "./InlineConfirm.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { formatCount, formatDateTime } from "../lib/adminFormat.js";
import s from "../screens/adminScreen.module.css";
import styles from "./EventHistory.module.css";

/* 195.7a — "נמחק לו משהו": the event's earlier versions and the customer's
 * deleted events, with a restore (owner 22.12). Both go through admin_* RPCs
 * (admin_assert, admin_log); the list is metadata only — no payload, no guest
 * names — so reading it is not logged. A restore keeps the current state first
 * ("לפני שחזור של צוות התמיכה"), so it can be undone from the same list. */

const REASON = {
  auto: "שמירה אוטומטית",
  deletion: "לפני מחיקה",
  big_change: "לפני מחיקה גדולה",
  before_restore: "לפני שחזור",
};
const reasonWords = (v) => `${REASON[v.reason] ?? "גרסה"}${v.reason === "before_restore" ? (v.actor === "admin" ? " (מנהל)" : " (הלקוח)") : ""}`;
const countsWords = (v) => `${formatCount(v.guest_rows ?? 0)} רשומות · ${formatCount(v.table_count ?? 0)} שולחנות`;

/** The event screen's "גרסאות קודמות". `onChanged` reloads the event above. */
export function EventVersionsSection({ eventId, onChanged }) {
  const q = useAdminQuery("admin_event_versions", { p_event: eventId }, { pollMs: 0 });
  const [confirming, setConfirming] = useState(null);
  const [done, setDone] = useState("");
  const list = q.data?.versions ?? [];
  return (
    <section className={s.section} aria-labelledby="versions-h" data-testid="admin-versions">
      <h2 id="versions-h" className={s.sectionTitle}>גרסאות קודמות ({formatCount(list.length)})</h2>
      {q.data?.deleted_at && (
        <p className={styles.binNote} role="status">
          הלקוח מחק את האירוע ב־<bdi dir="ltr">{formatDateTime(q.data.deleted_at)}</bdi>. הוא בסל עד <bdi dir="ltr">{formatDateTime(q.data.purge_at)}</bdi> — אפשר להחזיר אותו מדף הלקוח.
        </p>
      )}
      <p className={s.muted}>עותק נשמר אוטומטית כל כמה שעות של עבודה ולפני כל מחיקה, 30 יום אחורה. שחזור שומר קודם את המצב של עכשיו.</p>
      {done && <p className={styles.ok} role="status">{done}</p>}
      {q.loading && <p className={s.loading} role="status">טוענים…</p>}
      {q.error && !q.loading && (
        <div className={s.errorBox} role="alert">
          <p className={s.errorText}>{q.error.kind === "notMigrated" ? "ההיסטוריה תעבוד אחרי עדכון השרת." : rpcErrorMessage(q.error)}</p>
          {q.error.kind !== "notMigrated" && <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>}
        </div>
      )}
      {!q.loading && !q.error && list.length === 0 && <p className={s.muted}>עוד אין גרסאות קודמות לאירוע הזה.</p>}
      {list.length > 0 && (
        <ul className={s.list} data-testid="admin-version-list">
          {list.map((v) => (
            <li key={v.id} className={styles.row}>
              {confirming === v.id ? (
                <InlineConfirm title={`לשחזר את האירוע לגרסה מ־${formatDateTime(v.created_at)}?`}
                  before="המצב של עכשיו" after={countsWords(v)}
                  note noteLabel="למה (לא חובה, נשמר ביומן)" confirmLabel="שחזור"
                  onCancel={() => setConfirming(null)}
                  onConfirm={(note) => rpc("admin_restore_event_version", { p_version: v.id, p_note: note })}
                  onDone={() => {
                    setConfirming(null);
                    setDone(`האירוע שוחזר לגרסה מ־${formatDateTime(v.created_at)}. הלקוח יראה אותה כשיפתח את האירוע.`);
                    q.reload();
                    onChanged?.();
                  }} />
              ) : (
                <>
                  <span className={s.stack}>
                    <span className={s.rowMain}><bdi dir="ltr">{formatDateTime(v.created_at)}</bdi></span>
                    <span className={s.muted}>{reasonWords(v)} · {countsWords(v)}</span>
                  </span>
                  <button type="button" className={s.btn} disabled={!!q.data?.deleted_at || confirming !== null}
                    onClick={() => { setDone(""); setConfirming(v.id); }}>שחזור לגרסה הזו</button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The customer screen's "אירועים שנמחקו". `deleted` is admin_deleted_events' answer. */
export function DeletedEventsSection({ deleted, onChanged }) {
  const [confirming, setConfirming] = useState(null);
  const [done, setDone] = useState("");
  const list = deleted ?? [];
  if (list.length === 0 && !done) return null;
  return (
    <section className={s.section} aria-labelledby="bin-h" data-testid="admin-deleted-events">
      <h2 id="bin-h" className={s.sectionTitle}>אירועים שנמחקו ({formatCount(list.length)})</h2>
      <p className={s.muted}>אירוע שהלקוח מחק נשמר 30 יום ואז נמחק לצמיתות עם הקבצים שלו. החזרה מחזירה גם את הקישורים לאורחים ואת החבילה.</p>
      {done && <p className={styles.ok} role="status">{done}</p>}
      <ul className={s.list}>
        {list.map((e) => (
          <li key={e.id} className={styles.row}>
            {confirming === e.id ? (
              <InlineConfirm title={`להחזיר את "${e.name || "אירוע בלי שם"}" לרשימת האירועים של הלקוח?`}
                note noteLabel="למה (לא חובה, נשמר ביומן)" confirmLabel="החזרה"
                onCancel={() => setConfirming(null)}
                onConfirm={(note) => rpc("admin_restore_deleted_event", { p_event: e.id, p_note: note })}
                onDone={() => { setConfirming(null); setDone(`"${e.name || "האירוע"}" חזר לרשימת האירועים של הלקוח.`); onChanged?.(); }} />
            ) : (
              <>
                <span className={s.stack}>
                  <Link to={`/admin/events/${e.id}`} className={`${s.rowMain} ${styles.name}`}>{e.name || "אירוע בלי שם"}</Link>
                  <span className={s.muted}>
                    נמחק <bdi dir="ltr">{formatDateTime(e.deleted_at)}</bdi> · {formatCount(e.guest_count ?? 0)} אורחים
                    {e.restorable ? <> · בסל עד <bdi dir="ltr">{formatDateTime(e.purge_at)}</bdi></> : " · ממתין למחיקה סופית"}
                  </span>
                </span>
                {e.restorable && (
                  <button type="button" className={s.btn} disabled={confirming !== null}
                    onClick={() => { setDone(""); setConfirming(e.id); }}>החזרה</button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
