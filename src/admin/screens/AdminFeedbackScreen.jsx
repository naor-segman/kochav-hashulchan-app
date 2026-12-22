import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { feedbackKindLabel, looksLikeEmail, replyHref, browserLabel } from "../lib/queueLabels.js";
import { REPORT_STATUSES, reportStatusLabel, mailLine } from "../lib/reportStatus.js";
import { formatCount, formatDateTime } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminQueue.module.css";

const DEFAULTS = { show: "active" };
const CHIPS = { param: "show", label: "אילו פניות", options: [
  { value: "active", label: "פתוחות" }, { value: "open", label: "לא טופלו" }, { value: "in_progress", label: "בטיפול" },
  { value: "done", label: "טופלו" }, { value: "all", label: "הכל" },
] };
const HELP = {
  see: ["כל דיווח על תקלה ופנייה מהאתר: מה כתבו, מאיזה אירוע, מסך ומכשיר", "האם יצא מייל אליכם ואל הלקוח"],
  change: ["מצב לכל פנייה: לא טופלה · בטיפול · טופלה", "תשובה במייל — נפתחת אצלכם בתוכנת המייל"],
  code: ["שינוי הטופס עצמו באתר"],
};
const TAG = { open: s.tagRed, in_progress: s.tagWarn, done: s.tagOk };

/**
 * תקלות ופניות (WORKPLAN 195.7b; was "משוב מלקוחות", spec §4.11) —
 * admin_list_reports / admin_set_report_status.
 *
 * 💬 Owner 22.12: "לסמן אם התקלה טופלה, אם התקלה בטיפול, או התקלה עוד לא
 * טופלה… לוודא שטיפלתי בכל התקלות ולא פספסתי". "פתוחות" (the default) is
 * every report not yet done, however old — not the newest page.
 */
export default function AdminFeedbackScreen() {
  const [params, set, filtered] = useListParams(DEFAULTS);
  const list = useAdminList("admin_list_reports", { p_status: params.show || "active" });
  const [bulk, setBulk] = useState({ busy: false, err: null });
  const openIds = list.rows.filter((r) => r.status !== "done").map((r) => r.id);
  const sum = list.summary;

  async function markAll() {
    setBulk({ busy: true, err: null });
    try {
      await rpc("admin_set_report_status", { p_ids: openIds, p_status: "done", p_note: null });
      setBulk({ busy: false, err: null });
      list.reload();
    } catch (e) {
      setBulk({ busy: false, err: rpcErrorMessage(e) });
    }
  }

  return (
    <>
      <AdminPageHeader title="תקלות ופניות" modes={["view", "control"]}
        explainer="כל מה שלקוחות דיווחו או כתבו. מסמנים בטיפול כשהתחלתם, וטופלה כשסיימתם — כך שום דבר לא נשכח."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      <p className={styles.summaryLine} data-testid="report-summary">
        {sum ? <>לא טופלו: {formatCount(sum.open ?? 0)} · בטיפול: {formatCount(sum.in_progress ?? 0)} · טופלו: {formatCount(sum.done ?? 0)}</> : "\u00a0"}
        {" · "}<Link to="/admin/guide#support" className={styles.link}>איך מטפלים בפנייה</Link>
      </p>
      {openIds.length > 1 && (
        <div className={styles.bulk}>
          <button type="button" className={s.btn} onClick={markAll} disabled={bulk.busy}>
            {bulk.busy ? "מסמנים…" : `סמנו את ${formatCount(openIds.length)} המוצגות כטופלו`}
          </button>
          {bulk.err && <span className={styles.bad} role="alert">{bulk.err}</span>}
        </div>
      )}
      <AdminTable list={list} params={params} setParams={set} filtered={filtered} onClearFilters={() => set({ show: "active" })}
        chips={CHIPS} columns={[]} renderCard={(f) => <ReportItem f={f} onChanged={list.reload} />} layout="cards" caption="תקלות ופניות"
        emptyText="אין פניות פתוחות — הכל טופל." filteredEmptyText="אין פניות כאן." />
    </>
  );
}

function ReportItem({ f, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const to = looksLikeEmail(f.user_email) ? f.user_email : looksLikeEmail(f.contact) ? f.contact : null;
  const mail = mailLine(f.mail);
  async function setStatus(status) {
    if (status === f.status) return;
    setBusy(true); setErr(null);
    try {
      await rpc("admin_set_report_status", { p_ids: [f.id], p_status: status, p_note: null });
      setBusy(false);
      onChanged();
    } catch (e) {
      setBusy(false);
      setErr(rpcErrorMessage(e));
    }
  }
  return (
    <div className={styles.item} data-testid="feedback-item">
      <span className={s.cardLine1}>
        <span className={s.cardTitle}>{feedbackKindLabel(f.kind)}</span>
        <span className={`${s.tag} ${TAG[f.status] ?? ""}`} data-testid="report-status">{reportStatusLabel(f.status)}</span>
      </span>
      <p className={styles.body} dir="auto">{f.message || "—"}</p>
      <span className={s.cardLine2}>
        <bdi dir="ltr">{formatDateTime(f.created_at)}</bdi>
        {f.route ? <> · מהדף <bdi dir="ltr">{f.route}</bdi></> : null}
        {f.device || f.user_agent ? <> · <bdi dir="ltr">{f.device || browserLabel(f.user_agent)}</bdi></> : null}
      </span>
      {(f.event_id || f.user_id || f.contact) && (
        <span className={s.cardLine2}>
          {f.event_id && <>אירוע: <Link to={`/admin/events/${f.event_id}`} className={`${styles.link} ${s.lineLink}`}>{f.event_name || "האירוע"}</Link></>}
          {f.event_in_bin && <> <span className={`${s.tag} ${s.tagWarn}`} data-testid="report-event-bin">בסל המחזור</span></>}
          {f.event_id && f.user_id && " · "}
          {f.user_id && <Link to={`/admin/customers/${f.user_id}`} className={`${styles.link} ${s.lineLink}`}><bdi dir="ltr">{f.user_email || "הלקוח"}</bdi></Link>}
          {f.contact ? <> · טלפון / קשר: <bdi dir="ltr">{f.contact}</bdi></> : null}
        </span>
      )}
      {mail && <span className={s.cardLine2} data-testid="report-mail">{mail}</span>}
      <div className={styles.actions}>
        <div className={c.segment} role="group" aria-label="מצב הפנייה">
          {REPORT_STATUSES.map((st) => (
            <button key={st} type="button" className={c.segBtn} aria-pressed={f.status === st}
              onClick={() => setStatus(st)} disabled={busy}>{reportStatusLabel(st)}</button>
          ))}
        </div>
        {to && <a className={styles.linkBtn} href={replyHref(to)}>השיבו במייל</a>}
        {err && <span className={styles.bad} role="alert">{err}</span>}
      </div>
    </div>
  );
}
