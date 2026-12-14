import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import ModeTag from "../components/ModeTag.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpcErrorMessage } from "../lib/adminRpc.js";
import { invokeAdminAction } from "../lib/adminFunctions.js";
import { userActionError } from "../lib/userActionCopy.js";
import { purgeHealth, purgeHttpRows, bucketLabel, mb } from "../lib/health.js";
import { israelWhen } from "../lib/noticeForm.js";
import { QUICK_LINKS, FUNCTION_LOGS_URL } from "../lib/adminUrls.js";
import { formatCount } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminHealthScreen.module.css";

const HELP = {
  see: ["האם הניקוי הלילי של התמונות רץ והצליח — לפי מה שהפונקציה עצמה רשמה, לא לפי התזמון",
    "כמה מקום תופסים הקבצים ומסד הנתונים", "חשבונות שלא אישרו מייל, והאם מוצגת הודעה ללקוחות", "קישורים ישירים לשירותים — כשמשהו לא עובד"],
  change: ["ניקוי קבצים שלא שייכים לאף אירוע (אישור אחד, לא ניתן לבטל)"],
  code: ["תזמון הניקוי הלילי והמפתח שלו — בהגדרות השרת"],
};

const VERDICT_CLASS = { ok: styles.ok, failed: styles.failed, stale: styles.stale, unknown: styles.unknown };

/** "09:05" (Israel), and the date when it is not today. */
function When({ iso, withDate = false }) {
  const w = israelWhen(iso);
  if (!w) return "—";
  return withDate ? <><bdi dir="ltr">{w.date}</bdi> <bdi dir="ltr">{w.time}</bdi></> : <bdi dir="ltr">{w.time}</bdi>;
}

/** The verdict line, in the words of spec night2 §2.3 — exported for the dashboard's footer. */
export function PurgeVerdict({ health, now }) {
  const p = purgeHealth(health, now);
  if (p.verdict === "ok") {
    return (
      <span data-verdict="ok">
        רץ הלילה ב־<When iso={p.at} /> והצליח — {p.files === 0 ? "לא היה מה למחוק" : p.files === 1 ? "נמחק קובץ אחד" : p.files === null ? "הקבצים נמחקו" : `נמחקו ${formatCount(p.files)} קבצים`}
      </span>
    );
  }
  if (p.verdict === "failed") return <span data-verdict="failed">נכשל ב־<When iso={p.at} withDate /> — התמונות לא נמחקות בזמן. כדאי לבדוק</span>;
  if (p.verdict === "stale") return <span data-verdict="stale">לא רץ יותר מיממה</span>;
  return <span data-verdict="unknown">אין עדיין מידע אמין — יופיע אחרי הריצה הבאה</span>;
}

/**
 * מצב המערכת (spec night2 §2.3, D15) — admin_health(), polled while the tab
 * is visible. One place to look when something seems wrong: the nightly purge
 * (judged from the function's heartbeat, never from cron's "succeeded"),
 * storage, the database, accounts, the notice, and the services' own pages.
 */
export default function AdminHealthScreen() {
  const q = useAdminQuery("admin_health", {}, { pollMs: 120_000 });
  const d = q.data;
  return (
    <>
      <AdminPageHeader title="מצב המערכת" modes={["view", "control"]}
        explainer="האם הכל רץ כמו שצריך — ולאן להיכנס כשמשהו לא עובד."
        updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
      {q.loading && <p className={s.loading} role="status">טוענים…</p>}
      {!q.loading && !d && (q.error?.kind === "notMigrated" ? <NotMigrated /> : (
        <div className={s.errorBox} role="alert">
          <p className={s.errorText}>{rpcErrorMessage(q.error)}</p>
          <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>
        </div>
      ))}
      <div className={styles.grid}>
        {d && <Purge health={d} />}
        {d && <Storage health={d} onChanged={q.reload} />}
        {d && (
          <section className={s.section} aria-labelledby="db-h">
            <h2 id="db-h" className={s.sectionTitle}>מסד הנתונים</h2>
            <p className={styles.big}>{d.db_bytes != null ? <><bdi dir="ltr">{mb(d.db_bytes)} MB</bdi></> : "לא ידוע"}</p>
          </section>
        )}
        {d && (
          <section className={s.section} aria-labelledby="acc-h">
            <h2 id="acc-h" className={s.sectionTitle}>חשבונות</h2>
            <ul className={styles.facts}>
              <li data-testid="unconfirmed">{accountsLine(d.accounts?.unconfirmed_48h)}</li>
              <li>הכניסה האחרונה של לקוח: {d.accounts?.last_customer_sign_in ? <When iso={d.accounts.last_customer_sign_in} withDate /> : "עוד לא נכנס אף לקוח"}</li>
            </ul>
          </section>
        )}
        {d && (
          <section className={s.section} aria-labelledby="nt-h">
            <div className={s.sectionHead}>
              <h2 id="nt-h" className={s.sectionTitle}>הודעה ללקוחות</h2>
              <Link to="/admin/notice" className={s.sectionMore}>למסך ההודעה</Link>
            </div>
            <p className={styles.line} data-testid="health-notice">
              {d.notice?.active_now
                ? <>מוצגת עכשיו{d.notice.ends_at ? <> (עד <When iso={d.notice.ends_at} withDate />)</> : null}</>
                : "אין הודעה פעילה"}
            </p>
          </section>
        )}
        <QuickLinks />
      </div>
    </>
  );
}

function accountsLine(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "חשבונות שלא אישרו מייל: לא ידוע";
  if (n === 0) return "כל החשבונות אישרו את המייל (או נרשמו בפחות מ־48 שעות)";
  if (n === 1) return "חשבון אחד לא אישר את המייל יותר מ־48 שעות";
  return `${formatCount(n)} חשבונות לא אישרו את המייל יותר מ־48 שעות`;
}

function Purge({ health }) {
  const p = purgeHealth(health);
  const rows = purgeHttpRows(health);
  return (
    <section className={`${s.section} ${styles.wide}`} aria-labelledby="pg-h">
      <h2 id="pg-h" className={s.sectionTitle}>ניקוי התמונות הלילי</h2>
      <p className={`${styles.verdict} ${VERDICT_CLASS[p.verdict]}`} data-testid="purge-verdict" data-verdict={p.verdict}>
        <PurgeVerdict health={health} />
      </p>
      {p.verdict === "failed" && (
        <a className={s.lineLink} href={FUNCTION_LOGS_URL} target="_blank" rel="noopener noreferrer">יומן הפונקציה בשרת (Supabase)</a>
      )}
      {rows.length > 0 ? (
        <table className={styles.table}>
          <caption className={styles.caption}>התשובות האחרונות שהשרת עוד שומר</caption>
          <thead><tr><th scope="col">מתי</th><th scope="col">תוצאה</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.at}>
                <td><When iso={r.at} withDate /></td>
                <td>{r.ok ? "הצליח" : <>נכשל (<bdi dir="ltr">{r.code ?? "—"}</bdi>)</>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className={s.muted}>השרת שומר את התשובות רק כמה שעות — אין כרגע תשובות להציג.</p>}
    </section>
  );
}

function Storage({ health, onChanged }) {
  const [step, setStep] = useState("closed");
  const [msg, setMsg] = useState("");
  const o = health.orphans ?? {};
  const n = Number(o.objects) || 0;
  const buckets = Array.isArray(health.storage) ? health.storage : null;
  return (
    <section className={s.section} aria-labelledby="st-h">
      <div className={styles.headRow}>
        <h2 id="st-h" className={s.sectionTitle}>אחסון קבצים</h2>
        {n > 0 && <ModeTag mode="control" />}
      </div>
      {buckets ? (
        <ul className={styles.facts}>
          {buckets.map((b) => (
            <li key={b.bucket}>{bucketLabel(b.bucket)}: {formatCount(b.objects ?? 0)} קבצים · <bdi dir="ltr">{mb(b.bytes)} MB</bdi></li>
          ))}
        </ul>
      ) : <p className={s.muted}>לא ידוע</p>}
      <p className={styles.line} data-testid="orphans">
        {n === 0 ? "אין קבצים בתיקיות שלא שייכות לאף אירוע." : <>{formatCount(n)} קבצים (<bdi dir="ltr">{mb(o.bytes)} MB</bdi>) בתיקיות שלא שייכות לאף אירוע</>}
      </p>
      {msg && step === "closed" && <p className={c.ok} role="status">{msg}</p>}
      {n > 0 && step === "closed" && (
        <button type="button" className={s.btn} onClick={() => { setMsg(""); setStep("confirm"); }}>ניקוי הקבצים האלה</button>
      )}
      {n > 0 && step === "confirm" && (
        <InlineConfirm title={`יימחקו ${formatCount(n)} קבצים שאינם שייכים לאף אירוע. לא ניתן לבטל.`}
          confirmLabel="ניקוי" errorMessage={userActionError}
          onCancel={() => setStep("closed")}
          onConfirm={async () => {
            try { return await invokeAdminAction("cleanup_orphans", {}); } catch (e) { onChanged(); throw e; }
          }}
          onDone={(res) => {
            setStep("closed");
            const f = Number(res?.files_removed) || 0;
            setMsg(f === 1 ? "נמחק קובץ אחד." : `נמחקו ${formatCount(f)} קבצים.`);
            onChanged();
          }} />
      )}
    </section>
  );
}

function QuickLinks() {
  return (
    <section className={`${s.section} ${styles.wide}`} aria-labelledby="ql-h">
      <h2 id="ql-h" className={s.sectionTitle}>קישורים מהירים — כשמשהו לא עובד</h2>
      <ul className={styles.links}>
        {QUICK_LINKS.map((l) => (
          <li key={l.key}>
            <a href={l.url} target="_blank" rel="noopener noreferrer" className={styles.link}>
              <span className={styles.linkLabel}>{l.label}</span>
              {l.service && <span className={styles.linkService}>({l.service})</span>}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
