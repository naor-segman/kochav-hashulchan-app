import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { feedbackKindLabel, looksLikeEmail, replyHref } from "../lib/queueLabels.js";
import { formatCount, formatDateTime } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import styles from "./AdminQueue.module.css";

const DEFAULTS = { show: "new" };
const SEEN = { new: false, done: true, all: null };
const CHIPS = { param: "show", label: "אילו פניות", options: [
  { value: "new", label: "חדשות" }, { value: "done", label: "טופלו" }, { value: "all", label: "הכל" },
] };
const HELP = {
  see: ["מה לקוחות כתבו בטופס המשוב באתר: תקלה, רעיון או אחר", "מאיזה דף, מתי, ואיך לחזור אליהם"],
  change: ["סימון פנייה כטופלה או פתיחה מחדש (אפשר לבטל מיד)", "תשובה במייל — נפתחת אצלכם בתוכנת המייל"],
  code: ["שינוי הטופס עצמו באתר"],
};

/**
 * משוב מלקוחות (spec §4.11) — admin_list_feedback / admin_mark_feedback.
 * "חדשות" are every unhandled message on the server, however old — not the
 * newest 200 (WORKPLAN 58).
 */
export default function AdminFeedbackScreen() {
  const showUndo = useUndo();
  const [params, set, filtered] = useListParams(DEFAULTS);
  const list = useAdminList("admin_list_feedback", { p_seen: SEEN[params.show] ?? false });
  const [bulk, setBulk] = useState({ busy: false, err: null });
  const unseenIds = list.rows.filter((r) => !r.seen).map((r) => r.id);

  async function markAll() {
    setBulk({ busy: true, err: null });
    try {
      const res = await rpc("admin_mark_feedback", { p_ids: unseenIds, p_seen: true });
      setBulk({ busy: false, err: null });
      list.reload();
      if (res?.audit_id) showUndo({ message: `${formatCount(res.count)} פניות סומנו כטופלו`, ms: UNDO_MS.tier0, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: list.reload });
    } catch (e) {
      setBulk({ busy: false, err: rpcErrorMessage(e) });
    }
  }

  return (
    <>
      <AdminPageHeader title="משוב מלקוחות" modes={["view", "control"]}
        explainer="מה לקוחות כתבו בטופס המשוב. מסמנים כטופל אחרי שעניתם או החלטתם."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      {unseenIds.length > 1 && (
        <div className={styles.bulk}>
          <button type="button" className={s.btn} onClick={markAll} disabled={bulk.busy}>
            {bulk.busy ? "מסמנים…" : `סמנו את ${formatCount(unseenIds.length)} המוצגות כטופלו`}
          </button>
          {bulk.err && <span className={styles.bad} role="alert">{bulk.err}</span>}
        </div>
      )}
      <AdminTable list={list} params={params} setParams={set} filtered={filtered} onClearFilters={() => set({ show: "new" })}
        chips={CHIPS} columns={[]} renderCard={(f) => <FeedbackItem f={f} onChanged={list.reload} />} layout="cards" caption="משוב"
        emptyText="אין פניות חדשות — הכל טופל." filteredEmptyText="אין פניות כאן." />
    </>
  );
}

function FeedbackItem({ f, onChanged }) {
  const showUndo = useUndo();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const to = looksLikeEmail(f.contact) ? f.contact : looksLikeEmail(f.user_email) ? f.user_email : null;
  async function mark(seen) {
    setBusy(true); setErr(null);
    try {
      const res = await rpc("admin_mark_feedback", { p_ids: [f.id], p_seen: seen });
      setBusy(false);
      onChanged();
      if (res?.audit_id) showUndo({ message: seen ? "סומנה כטופלה" : "נפתחה מחדש", ms: UNDO_MS.tier0, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: onChanged });
    } catch (e) {
      setBusy(false);
      setErr(rpcErrorMessage(e));
    }
  }
  return (
    <div className={styles.item} data-testid="feedback-item">
      <span className={s.cardLine1}>
        <span className={s.cardTitle}>{feedbackKindLabel(f.kind)}</span>
        <span className={`${s.tag} ${f.seen ? "" : s.tagWarn}`}>{f.seen ? "טופלה" : "חדשה"}</span>
      </span>
      <p className={styles.body} dir="auto">{f.message || "—"}</p>
      <span className={s.cardLine2}>
        <bdi dir="ltr">{formatDateTime(f.created_at)}</bdi>
        {f.route ? <> · מהדף <bdi dir="ltr">{f.route}</bdi></> : null}
        {f.contact ? <> · ליצירת קשר: <bdi dir="ltr">{f.contact}</bdi></> : null}
      </span>
      {f.user_id && (
        <span className={s.cardLine2}>
          <Link to={`/admin/customers/${f.user_id}`} className={`${styles.link} ${s.lineLink}`}><bdi dir="ltr">{f.user_email || "הלקוח"}</bdi></Link>
        </span>
      )}
      <div className={styles.actions}>
        <button type="button" className={s.btn} onClick={() => mark(!f.seen)} disabled={busy}>
          {busy ? "שומר…" : f.seen ? "פתיחה מחדש" : "סימון כטופלה"}
        </button>
        {to && <a className={styles.linkBtn} href={replyHref(to)}>השיבו במייל</a>}
        {err && <span className={styles.bad} role="alert">{err}</span>}
      </div>
    </div>
  );
}
