import { useState } from "react";
import InlineConfirm from "./InlineConfirm.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { formatDateTime } from "../lib/adminFormat.js";
import s from "../screens/adminScreen.module.css";
import styles from "./EventHistory.module.css";

/* 195.7c — "מי מנהל את האירוע": the owner, the second manager (at most one),
 * and an open invitation. The customer adds and removes the second manager
 * alone; from here the admin can only SEE it and REMOVE it (admin_assert,
 * admin_log) — for a partner who split, or an address added by mistake. */
export function EventManagersSection({ eventId }) {
  const q = useAdminQuery("admin_event_managers", { p_event: eventId }, { pollMs: 0 });
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState("");
  // The screen's clock, read once (render stays pure): is the invitation past its 14 days?
  const [openedAt] = useState(() => Date.now());
  const managers = q.data?.managers ?? [];
  const invite = q.data?.invite ?? null;
  const has = managers.length > 0 || !!invite;
  return (
    <section className={s.section} aria-labelledby="managers-h" data-testid="admin-managers">
      <h2 id="managers-h" className={s.sectionTitle}>מי מנהל את האירוע</h2>
      <p className={s.muted}>עד 2 מנהלים לאירוע: מי שיצר אותו, ועוד אחד שהוא הזמין לפי מייל. הלקוח מוסיף ומסיר לבד; מכאן אפשר רק להסיר.</p>
      {done && <p className={styles.ok} role="status">{done}</p>}
      {q.loading && <p className={s.loading} role="status">טוענים…</p>}
      {q.error && !q.loading && (
        <div className={s.errorBox} role="alert">
          <p className={s.errorText}>{q.error.kind === "notMigrated" ? "יעבוד אחרי עדכון השרת." : rpcErrorMessage(q.error)}</p>
          {q.error.kind !== "notMigrated" && <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>}
        </div>
      )}
      {q.data && (
        <ul className={s.list} data-testid="admin-manager-list">
          <li className={styles.row}>
            <span className={s.stack}>
              <span className={s.rowMain}><bdi dir="ltr">{q.data.owner?.email || "—"}</bdi></span>
              <span className={s.muted}>יצר/ה את האירוע</span>
            </span>
          </li>
          {managers.map((m) => (
            <li key={m.user_id} className={styles.row}>
              <span className={s.stack}>
                <span className={s.rowMain}><bdi dir="ltr">{m.email || "—"}</bdi></span>
                <span className={s.muted}>מנהל/ת נוסף/ת · מ־<bdi dir="ltr">{formatDateTime(m.since)}</bdi></span>
              </span>
            </li>
          ))}
          {invite && (
            <li className={styles.row}>
              <span className={s.stack}>
                <span className={s.rowMain}><bdi dir="ltr">{invite.email}</bdi></span>
                {/* Round 3: 14 days from the sending; past them it is not claimed until the customer renews it. */}
                {Date.parse(invite.expires_at) <= openedAt
                  ? <span className={s.muted} data-invite-expired>הוזמן/ה · פג תוקף ב־<bdi dir="ltr">{formatDateTime(invite.expires_at)}</bdi> — הלקוח יכול לחדש</span>
                  : <span className={s.muted}>הוזמן/ה · בתוקף עד <bdi dir="ltr">{formatDateTime(invite.expires_at)}</bdi></span>}
              </span>
            </li>
          )}
        </ul>
      )}
      {q.data && has && (
        confirming ? (
          <InlineConfirm title={managers.length ? `להסיר את ${managers[0].email} מניהול האירוע?` : `לבטל את ההזמנה ל־${invite?.email}?`}
            note noteLabel="למה (לא חובה, נשמר ביומן)" confirmLabel={managers.length ? "הסרה" : "ביטול ההזמנה"}
            onCancel={() => setConfirming(false)}
            onConfirm={(note) => rpc("admin_remove_event_manager", { p_event: eventId, p_note: note })}
            onDone={() => { setConfirming(false); setDone(managers.length ? "הוסר/ה מניהול האירוע. האירוע נעלם מהחשבון שלו/ה מיד." : "ההזמנה בוטלה."); q.reload(); }} />
        ) : (
          <button type="button" className={s.btn} onClick={() => { setDone(""); setConfirming(true); }}>
            {managers.length ? "הסרת המנהל/ת הנוסף/ת" : "ביטול ההזמנה"}
          </button>
        )
      )}
    </section>
  );
}
