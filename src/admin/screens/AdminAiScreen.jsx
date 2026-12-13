import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpcErrorMessage } from "../lib/adminRpc.js";
import { AI_KINDS, aiKindLabel, dailyRows, formatIls } from "../lib/aiCost.js";
import { formatCount, formatDate } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import styles from "./AdminAiScreen.module.css";

const DAYS = 14;
const HELP = {
  see: ["כמה זיהויי AI נעשו בכל יום, מכל סוג", "אילו אירועים ואילו חשבונות השתמשו הכי הרבה ב־30 הימים האחרונים", "כמה זה עלה בערך — הערכה בלבד"],
  change: ["כלום כאן. המגבלות — במסך „מגבלות שימוש”, ותוספת לאירוע — במסך האירוע"],
  code: ["המחיר לכל זיהוי בהערכה — קבוע בקוד; החשבון האמיתי אצל ספק ה־AI"],
};

/**
 * שימוש ב־AI (spec §4.12) — admin_ai_usage(14). A plain table, not a chart:
 * fourteen points per kind is too few for a chart to say more than the
 * numbers (dataviz rule). The ₪ column is labelled "הערכה" everywhere.
 */
export default function AdminAiScreen() {
  const q = useAdminQuery("admin_ai_usage", { p_days: DAYS }, { pollMs: 0 });
  const d = q.data;
  const rows = dailyRows(d?.daily);
  const kinds = [...new Set([...Object.keys(AI_KINDS), ...(d?.daily ?? []).map((x) => x.kind)])];
  const total = rows.reduce((n, r) => n + r.total, 0);
  const ils = rows.reduce((n, r) => n + r.ils, 0);
  return (
    <>
      <AdminPageHeader title="שימוש ב־AI" modes="view"
        explainer="כמה זיהויי AI נעשו, באילו אירועים ובאיזה חשבון — והערכה של העלות."
        updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
      {q.loading && <p className={s.loading} role="status">טוענים…</p>}
      {!q.loading && !d && (q.error?.kind === "notMigrated" ? <NotMigrated /> : (
        <div className={s.errorBox} role="alert">
          <p className={s.errorText}>{rpcErrorMessage(q.error)}</p>
          <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>
        </div>
      ))}
      {d && (
        <div className={styles.sections}>
          <section className={s.section} aria-labelledby="daily-h">
            <h2 id="daily-h" className={s.sectionTitle}>ב־{formatCount(DAYS)} הימים האחרונים</h2>
            <p className={s.muted} data-testid="ai-total">
              סך הכל {formatCount(total)} זיהויים · עלות משוערת {formatIls(ils)} (הערכה — החשבון האמיתי במסוף של ספק ה־AI)
            </p>
            {rows.length === 0 ? <p className={s.muted}>לא נעשו זיהויים בתקופה הזאת.</p> : (
              <div className={styles.scroll}>
                <table className={styles.table} data-testid="ai-daily">
                  <thead><tr>
                    <th scope="col">יום</th>
                    {kinds.map((k) => <th key={k} scope="col">{aiKindLabel(k)}</th>)}
                    <th scope="col">סך הכל</th>
                    <th scope="col">עלות (הערכה)</th>
                  </tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.day}>
                        <th scope="row"><bdi dir="ltr">{formatDate(r.day)}</bdi></th>
                        {kinds.map((k) => <td key={k} className={styles.num}>{formatCount(r.kinds[k] ?? 0)}</td>)}
                        <td className={styles.num}>{formatCount(r.total)}</td>
                        <td className={styles.num}><bdi dir="ltr">{formatIls(r.ils)}</bdi></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className={s.muted}>ימים בלי זיהויים לא מופיעים. הימים נספרים לפי השעון בישראל.</p>
          </section>

          <div className={styles.tops}>
            <section className={s.section} aria-labelledby="topev-h">
              <h2 id="topev-h" className={s.sectionTitle}>האירועים שהשתמשו הכי הרבה (30 יום)</h2>
              {(d.top_events ?? []).length === 0 ? <p className={s.muted}>אין עדיין.</p> : (
                <ol className={s.list}>
                  {d.top_events.map((e) => (
                    <li key={e.event_id}>
                      <Link to={`/admin/events/${e.event_id}`} className={s.rowLink}>
                        <span className={s.stack}><span className={s.rowMain}>{e.name || "אירוע בלי שם"}</span><bdi dir="ltr" className={`${s.muted} ${s.email}`}>{e.owner_email || ""}</bdi></span>
                        <span className={s.rowMeta}>{formatCount(e.calls)} זיהויים</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section className={s.section} aria-labelledby="topus-h">
              <h2 id="topus-h" className={s.sectionTitle}>החשבונות שהשתמשו הכי הרבה (30 יום)</h2>
              {(d.top_users ?? []).length === 0 ? <p className={s.muted}>אין עדיין.</p> : (
                <ol className={s.list}>
                  {d.top_users.map((u) => (
                    <li key={u.user_id}>
                      <Link to={`/admin/customers/${u.user_id}`} className={s.rowLink}>
                        <bdi dir="ltr" className={s.rowMain}>{u.email || "לקוח"}</bdi>
                        <span className={s.rowMeta}>{formatCount(u.calls)} זיהויים</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
