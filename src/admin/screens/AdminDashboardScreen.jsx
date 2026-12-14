import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AttentionQueue from "../components/AttentionQueue.jsx";
import StatTile from "../components/StatTile.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import ModeLegend from "../components/ModeLegend.jsx";
import { useOverview, useAdminSession } from "../lib/adminSession.js";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { PurgeVerdict } from "./AdminHealthScreen.jsx";
import { buildAttentionItems } from "../lib/attention.js";
import { rpcErrorMessage } from "../lib/adminRpc.js";
import { daysPhrase, formatAgo, formatBytes, formatCount, formatDate, formatDateTime } from "../lib/adminFormat.js";
import { eventsPhrase } from "./adminLabels.js";
import s from "./adminScreen.module.css";
import styles from "./AdminDashboardScreen.module.css";

const HELP = {
  see: ["מה מחכה לכם — רק דברים שקורים באמת עכשיו", "כמה לקוחות, אירועים ורכישות יש, ומה חדש השבוע", "האירועים הקרובים ומי נרשם לאחרונה"],
  change: ["מכאן לא משנים כלום — כל שורה מובילה למסך שבו מטפלים בזה"],
  code: ["הכנסות בשקלים — יופיעו אחרי שספק התשלומים יחובר"],
};

const weekPhrase = (n) => (n === 1 ? "אחד חדש השבוע" : n > 1 ? `${formatCount(n)} חדשים השבוע` : "אין חדשים השבוע");

/**
 * סקירה (spec §4.1) — the home screen, from admin_overview() alone, polled
 * once a minute by the layout. Order is the order of the question the owner
 * asks: does anything need me (the queue) → how big is it (four tiles) →
 * what is coming (next events, newest signups) → the quiet system facts.
 * No ₪ figure: there is no price column to sum, and none may be invented.
 */
export default function AdminDashboardScreen() {
  const q = useOverview() ?? { loading: true };
  const d = q.data;
  // admin_health (spec night2 §2.4): the purge verdict, orphans and the notice
  // for the queue and the footer. A server without it (notMigrated) or a
  // failed read is simply no health — the rows are skipped, never guessed.
  const hq = useAdminQuery("admin_health", {}, { pollMs: 120_000 });
  const health = hq.data && typeof hq.data === "object" ? hq.data : null;
  const me = useAdminSession();
  const head = (
    <AdminPageHeader title="סקירה" modes="view" explainer="מה קורה במערכת עכשיו, ומה מחכה לכם."
      updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
  );

  if (q.loading) return <>{head}<p className={s.loading} role="status">טוענים…</p></>;
  if (!d) {
    return (
      <>
        {head}
        {q.error?.kind === "notMigrated" ? <NotMigrated /> : (
          <div className={s.errorBox} role="alert">
            <p className={s.errorText}>{rpcErrorMessage(q.error)}</p>
            <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>
          </div>
        )}
        <div className={styles.legendBox}><ModeLegend /></div>
      </>
    );
  }

  const items = buildAttentionItems(d, { health, whoami: me });
  const ai = d.queue ?? {};
  return (
    <>
      {head}
      {q.error && <p className={styles.stale} role="status">הרענון האחרון לא הצליח — מוצגים הנתונים מהטעינה הקודמת ({formatAgo(q.updatedAt)}).</p>}
      <div className={styles.grid}>
        <div className={styles.queue}><AttentionQueue items={items} /></div>

        <div className={styles.tiles}>
          <StatTile label="לקוחות" value={d.users?.total} context={weekPhrase(d.users?.week ?? 0)} to="/admin/customers" />
          <StatTile label="אירועים" value={d.events?.total} context={weekPhrase(d.events?.week_new ?? 0)} to="/admin/events" />
          <StatTile label="אירועים בחודש הקרוב" value={d.events?.next30}
            context={d.events?.this_week ? `${formatCount(d.events.this_week)} מהם השבוע` : "אין השבוע"} to="/admin/events?when=30d" />
          <StatTile label="רכישות החודש" value={d.purchases?.month} context="התשלומים עוד לא מחוברים" to="/admin/purchases" />
        </div>

        <section className={s.section} aria-labelledby="upcoming-h">
          <div className={s.sectionHead}>
            <h2 id="upcoming-h" className={s.sectionTitle}>אירועים קרובים</h2>
            <Link to="/admin/events?sort=date" className={s.sectionMore}>לכל האירועים</Link>
          </div>
          {d.upcoming?.length ? (
            <ul className={s.list}>
              {d.upcoming.map((e) => (
                <li key={e.id}>
                  <Link to={`/admin/events/${e.id}`} className={s.rowLink}>
                    <span className={s.rowMain}>{e.name || "אירוע בלי שם"}</span>
                    <span className={s.rowMeta}>{formatDate(e.date)} · {daysPhrase(e.days)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className={s.muted}>אין אירועים עם תאריך קדימה.</p>}
        </section>

        <section className={s.section} aria-labelledby="recent-h">
          <div className={s.sectionHead}>
            <h2 id="recent-h" className={s.sectionTitle}>נרשמו לאחרונה</h2>
            <Link to="/admin/customers" className={s.sectionMore}>לכל הלקוחות</Link>
          </div>
          {d.recent_users?.length ? (
            <ul className={s.list}>
              {d.recent_users.map((u) => (
                <li key={u.id}>
                  <Link to={`/admin/customers/${u.id}`} className={s.rowLink}>
                    <bdi dir="ltr" className={s.rowMain}>{u.email}</bdi>
                    <span className={s.rowMeta}>{formatAgo(u.created_at)} · {eventsPhrase(u.events)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className={s.muted}>עוד אין לקוחות.</p>}
        </section>
      </div>

      <ul className={styles.facts} aria-label="מצב המערכת">
        <li>זיהויי AI היום: {formatCount(ai.ai_today)} מתוך {formatCount(ai.ai_cap)}</li>
        <li>קבצים שהועלו: {d.storage ? <>{formatCount(d.storage.objects)} קבצים · <bdi dir="ltr">{formatBytes(d.storage.bytes)}</bdi></> : "לא ידוע"}</li>
        {/* Never "הצליח" from cron's status — cron only queued the request.
            With admin_health: the verdict from the function's own heartbeat.
            Without it: the run time alone, no status word at all. */}
        <li data-testid="purge-footer">הניקוי הלילי של תמונות: {health
          ? <><PurgeVerdict health={health} /> · <Link to="/admin/health" className={s.lineLink}>מצב המערכת</Link></>
          : d.photo_purge?.last_run_at
            ? <>רץ לאחרונה <bdi dir="ltr">{formatDateTime(d.photo_purge.last_run_at)}</bdi></>
            : "לא ידוע"}</li>
      </ul>
      <div className={styles.legendBox}><ModeLegend /></div>
    </>
  );
}
