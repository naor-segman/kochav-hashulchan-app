import { useState } from "react";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { browserLabel, errorKindLabel } from "../lib/queueLabels.js";
import { formatCount, formatDateTime } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import styles from "./AdminQueue.module.css";

const DEFAULTS = { show: "new" };
const CHIPS = { param: "show", label: "אילו שגיאות", options: [{ value: "new", label: "חדשות" }, { value: "all", label: "הכל" }] };
const HELP = {
  see: ["שגיאות שקרו ללקוחות באתר, מקובצות: אותה שגיאה באותו מקום היא שורה אחת", "כמה פעמים, לכמה משתמשים, באיזה דפדפן, ומתי בפעם האחרונה"],
  change: ["סימון קבוצה שלמה כנקראה (אפשר לבטל מיד)"],
  code: ["תיקון השגיאה עצמה — בקוד"],
};
const times = (n) => (Number(n) === 1 ? "פעם אחת" : `${formatCount(n)} פעמים`);
const people = (n) => (Number(n) === 0 ? "בלי משתמש מחובר" : Number(n) === 1 ? "משתמש אחד" : `${formatCount(n)} משתמשים`);

/**
 * שגיאות (spec §4.10) — admin_error_groups: grouped by fingerprint (kind +
 * the message's first line + the route with ids replaced), so a crash that
 * every phone reported is one row with a count, not three hundred.
 * "חדשות" = groups with at least one unread report, however old.
 */
export default function AdminErrorsScreen() {
  const [params, set, filtered] = useListParams(DEFAULTS);
  const list = useAdminList("admin_error_groups", { p_seen: params.show === "all" ? null : false });
  const card = (g) => <ErrorGroup g={g} onChanged={list.reload} />;
  return (
    <>
      <AdminPageHeader title="שגיאות" modes={["view", "control"]}
        explainer="שגיאות שקרו ללקוחות, מקובצות. מסמנים קבוצה כנקראה אחרי שהבנתם אותה."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      <AdminTable list={list} params={params} setParams={set} filtered={filtered} onClearFilters={() => set({ show: "new" })}
        chips={CHIPS} columns={[]} renderCard={card} layout="cards" caption="שגיאות"
        emptyText="אין שגיאות חדשות — הכל נקרא." filteredEmptyText="עוד לא דווחו שגיאות." />
    </>
  );
}

function ErrorGroup({ g, onChanged }) {
  const showUndo = useUndo();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const unseen = Number(g.unseen) || 0;
  async function mark(seen) {
    setBusy(true); setErr(null);
    try {
      const res = await rpc("admin_mark_errors", { p_fingerprint: g.fingerprint, p_seen: seen });
      setBusy(false);
      onChanged();
      if (res?.audit_id) {
        showUndo({ message: seen ? `${times(res.count)} סומנו כנקראו` : "הקבוצה סומנה כלא נקראה", ms: UNDO_MS.tier0,
          undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: onChanged });
      }
    } catch (e) {
      setBusy(false);
      setErr(rpcErrorMessage(e));
    }
  }
  return (
    <div className={styles.item} data-testid="error-group">
      <span className={s.cardLine1}>
        <span className={styles.message} dir="auto">{g.message || "שגיאה בלי הודעה"}</span>
        {unseen > 0 && <span className={`${s.tag} ${s.tagRed}`}>{unseen === 1 ? "חדשה" : `${formatCount(unseen)} חדשות`}</span>}
      </span>
      <span className={s.cardLine2}>
        {errorKindLabel(g.kind)} · {times(g.count)} · {people(g.users)} · <bdi dir="ltr">{browserLabel(g.sample_agent)}</bdi>
      </span>
      <span className={s.cardLine2}>
        ראשונה <bdi dir="ltr">{formatDateTime(g.first_at)}</bdi> · אחרונה <bdi dir="ltr">{formatDateTime(g.last_at)}</bdi>
        {g.route_norm ? <> · בדף <bdi dir="ltr">{g.route_norm}</bdi></> : null}
      </span>
      <details className={styles.details}>
        <summary className={styles.summary}>פרטים טכניים</summary>
        {g.sample_stack && <pre className={styles.stack} dir="ltr">{g.sample_stack}</pre>}
        {(g.routes ?? []).length > 0 && (
          <ul className={styles.routes}>{g.routes.map((r) => <li key={r}><bdi dir="ltr">{r || "/"}</bdi></li>)}</ul>
        )}
      </details>
      <div className={styles.actions}>
        {unseen > 0
          ? <button type="button" className={s.btn} onClick={() => mark(true)} disabled={busy}>{busy ? "מסמנים…" : "סמנו את כל הקבוצה כנקראה"}</button>
          : <button type="button" className={s.btn} onClick={() => mark(false)} disabled={busy}>{busy ? "מסמנים…" : "סמנו כלא נקראה"}</button>}
        {err && <span className={styles.bad} role="alert">{err}</span>}
      </div>
    </div>
  );
}
