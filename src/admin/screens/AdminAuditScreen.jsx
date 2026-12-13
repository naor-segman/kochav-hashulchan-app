import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { auditLabel, auditChange, auditTargetLink } from "../lib/auditLabels.js";
import { formatDateTime } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import styles from "./AdminQueue.module.css";

const DEFAULTS = { fam: "all", target: "" };
/* Action families (spec §4.13) → the prefixes admin_list_audit filters on. */
const FAMILIES = {
  all: null,
  packages: "package.",
  caps: "caps.",
  ai: "ai_bonus.,event_flag.",
  admins: "role.",
  data: "guests.view",
  queues: "errors.,feedback.",
  customers: "note.,user.",
};
const CHIPS = { param: "fam", label: "סוג פעולה", options: [
  { value: "all", label: "הכל" }, { value: "packages", label: "חבילות" }, { value: "caps", label: "מגבלות" },
  { value: "ai", label: "AI ומתגים" }, { value: "admins", label: "מנהלים" }, { value: "data", label: "צפייה בנתונים" },
  { value: "queues", label: "פניות ושגיאות" }, { value: "customers", label: "הערות ומיילים" },
] };
const HELP = {
  see: ["כל פעולה של מנהל: מי, מתי, על מה, מה היה ומה נהיה", "גם צפייה ברשימת אורחים נרשמת כאן"],
  change: ["כלום — היומן אי אפשר לערוך או למחוק, בכוונה"],
  code: ["פעולות שנעשו ישירות במסד הנתונים, לא דרך הפאנל, לא מופיעות כאן"],
};

/** "event:<uuid>" → { type, id }; anything else → null. */
function parseTarget(t) {
  const m = /^(event|user|settings|error_group|feedback):(.+)$/.exec(String(t ?? ""));
  return m ? { type: m[1], id: m[2] } : null;
}

/**
 * יומן פעולות (spec §4.13) — admin_list_audit. Append-only on the server
 * (no policy, no grant): what is here is what happened.
 */
export default function AdminAuditScreen() {
  const [params, set, filtered] = useListParams(DEFAULTS);
  const target = parseTarget(params.target);
  const list = useAdminList("admin_list_audit", {
    p_action_prefix: FAMILIES[params.fam] ?? null,
    p_target_type: target?.type ?? null, p_target_id: target?.id ?? null,
  });
  const card = (r) => {
    const to = auditTargetLink(r);
    const change = auditChange(r);
    return (
      <div className={styles.item} data-testid="audit-row">
        <span className={s.cardLine1}>
          <span className={s.cardTitle}>{auditLabel(r.action)}</span>
          <bdi dir="ltr" className={s.muted}>{formatDateTime(r.at)}</bdi>
        </span>
        {change && <span className={styles.body}>{change}</span>}
        <span className={s.cardLine2}>
          <bdi dir="ltr">{r.actor_email || "מנהל"}</bdi>
          {r.note ? ` · ${r.note}` : ""}
        </span>
        {/* Its own line, a full row for a finger: it is the row's one action,
            and 77×18 inside the meta line (review 13.12). */}
        {to ? <Link to={to} className={`${styles.link} ${s.lineLink}`}>למה שהשתנה</Link> : null}
      </div>
    );
  };
  return (
    <>
      <AdminPageHeader title="יומן פעולות" modes="view"
        explainer="כל פעולה של מנהל: מי, מתי, מה היה ומה נהיה. אי אפשר לערוך או למחוק."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      {target && (
        <p className={styles.bulk} role="status">
          מוצגות רק הפעולות על {target.type === "event" ? "אירוע אחד" : target.type === "user" ? "לקוח אחד" : "פריט אחד"}.
          <button type="button" className={s.btn} onClick={() => set({ target: "" })}>כל היומן</button>
        </p>
      )}
      <AdminTable list={list} params={params} setParams={set} filtered={filtered} onClearFilters={() => set({ fam: "all", target: "" })}
        chips={CHIPS} columns={[]} renderCard={card} layout="cards" caption="יומן פעולות"
        emptyText="עוד לא נעשו פעולות מנהל." filteredEmptyText="אין פעולות בסינון הזה." />
    </>
  );
}
