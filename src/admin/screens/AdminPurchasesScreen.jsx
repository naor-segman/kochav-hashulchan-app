import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import ModeTag from "../components/ModeTag.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { rpc } from "../lib/adminRpc.js";
import { getPlanLabel, getStatusLabel } from "../lib/planConfig.js";
import { formatCount, formatDate } from "../lib/adminFormat.js";
import { purchaseTarget } from "../lib/purchases.js";
import s from "./adminScreen.module.css";
import styles from "./AdminPurchasesScreen.module.css";

const DEFAULTS = { f: "all" };
const CHIPS = {
  param: "f", label: "סינון רכישות",
  options: [
    { value: "all", label: "הכל" },
    { value: "live", label: "פעילות" },
    { value: "manual", label: "ניתנו ידנית" },
    { value: "past_due", label: "תשלום נכשל" },
    { value: "ended", label: "הסתיימו" },
  ],
};
const HELP = {
  see: ["כל החבילות: שנקנו ושניתנו ידנית, לאיזה אירוע, ומה המצב שלהן", "התשלומים עוד לא מחוברים — היום כל החבילות ניתנו ידנית"],
  change: ["ביטול חבילה שניתנה ידנית (נרשם ביומן)", "פתיחת חבילה בתשלום — בדף הלקוח"],
  code: ["החזר כספי על רכישה בתשלום — דרך ספק הסליקה, אחרי שיחובר (41)", "המחירים ותוכן החבילות"],
};
const TAG = { active: s.tagOk, trialing: s.tagOk, past_due: s.tagRed, cancelled: "", expired: "" };

/**
 * רכישות (spec §4.6) — admin_list_purchases. The header line is the server's
 * live count by the entitlement rule (a refund or an orphan is not live).
 * Revoke exists only on a manual row; a paid row is refunded through the
 * payment provider, which is not connected (41).
 */
/** The purchase's customer — or "חשבון שנמחק": a deleted account leaves its
 *  purchases with user_id NULL (bookkeeping, spec night2 §2.1, D3). */
function Customer({ p, className }) {
  if (!p.user_id) return <span className={s.muted}>חשבון שנמחק</span>;
  return <Link to={`/admin/customers/${p.user_id}`} className={className}><bdi dir="ltr">{p.email || "לקוח"}</bdi></Link>;
}

export default function AdminPurchasesScreen() {
  const [params, set, filtered] = useListParams(DEFAULTS);
  const list = useAdminList("admin_list_purchases", { p_filter: params.f });
  const summary = list.summary;

  const columns = [
    { key: "customer", label: "לקוח", render: (p) => <Customer p={p} className={styles.link} /> },
    { key: "event", label: "אירוע", render: (p) => p.event_id
      ? <Link to={`/admin/events/${p.event_id}`} className={styles.link}>{purchaseTarget(p)}</Link> : purchaseTarget(p) },
    { key: "plan", label: "חבילה", render: (p) => getPlanLabel(p.plan) },
    { key: "source", label: "מקור", render: (p) => (p.is_manually_managed ? "ניתן ידנית" : "תשלום") },
    { key: "status", label: "מצב", render: (p) => <span className={`${s.tag} ${TAG[p.display_status] ?? ""}`}>{getStatusLabel(p.display_status)}</span> },
    { key: "created_at", label: "נוצר", render: (p) => <bdi dir="ltr">{formatDate(p.created_at)}</bdi> },
    { key: "expires_at", label: "תוקף", render: (p) => (p.expires_at ? <bdi dir="ltr">{formatDate(p.expires_at)}</bdi> : "ללא הגבלה") },
    { key: "act", label: "פעולה", render: (p) => <RowAction p={p} onDone={list.reload} /> },
  ];
  const card = (p) => (
    <>
      <span className={s.cardLine1}>
        <span className={s.cardTitle}>{purchaseTarget(p)}</span>
        <span className={`${s.tag} ${TAG[p.display_status] ?? ""}`}>{getStatusLabel(p.display_status)}</span>
      </span>
      <span className={s.cardLine2}>{getPlanLabel(p.plan)} · {p.is_manually_managed ? "ניתן ידנית" : "תשלום"} · נוצר <bdi dir="ltr">{formatDate(p.created_at)}</bdi></span>
      <span className={s.cardLine2}><Customer p={p} className={`${styles.link} ${s.lineLink}`} /></span>
      <RowAction p={p} onDone={list.reload} />
    </>
  );

  return (
    <>
      <AdminPageHeader title="רכישות" modes={["view", "control"]}
        explainer="כל החבילות — שנקנו ושניתנו ידנית. התשלומים עוד לא מחוברים (41)."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      {summary && (
        <p className={styles.summary} data-testid="purchases-summary">
          חבילות פעילות: {getPlanLabel("pro")} — {formatCount(summary.pro_live ?? 0)} · {getPlanLabel("enterprise")} — {formatCount(summary.enterprise_live ?? 0)}
        </p>
      )}
      <AdminTable list={list} params={params} setParams={set} filtered={filtered}
        onClearFilters={() => set({ f: "all" })} chips={CHIPS} columns={columns} renderCard={card}
        caption="רכישות" emptyText="עוד אין רכישות." filteredEmptyText="אין רכישות בסינון הזה." />
    </>
  );
}

/** Manual and live → "ביטול החבילה" (tier 1, a note). Paid → why there is no button. */
function RowAction({ p, onDone }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const live = p.display_status === "active" || p.display_status === "trialing";
  if (!p.is_manually_managed) {
    return <span className={styles.code}><ModeTag mode="code" label="החזר כספי — דורש קוד (41)" /></span>;
  }
  if (!live) return msg ? <span className={styles.ok} role="status">{msg}</span> : <span className={s.muted}>—</span>;
  if (!open) return <button type="button" className={`${s.btn} ${styles.revoke}`} onClick={() => setOpen(true)}>ביטול החבילה</button>;
  return (
    <InlineConfirm title={`לבטל את „${getPlanLabel(p.plan)}” של ${purchaseTarget(p)}?`}
      before={getPlanLabel(p.plan)} after="בלי החבילה" confirmLabel="ביטול החבילה"
      note noteLabel="למה (לא חובה, נשמר ביומן)"
      onCancel={() => setOpen(false)}
      onConfirm={(note) => rpc("admin_revoke_package", { p_subscription: p.id, p_note: note })}
      onDone={() => { setOpen(false); setMsg("החבילה בוטלה."); onDone(); }} />
  );
}
