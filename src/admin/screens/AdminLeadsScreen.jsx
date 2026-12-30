import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { looksLikeEmail, replyHref } from "../lib/queueLabels.js";
import { LEAD_STATUSES, leadStatusLabel, leadSourceLabel, leadStageLabel, leadMailLine } from "../lib/leadStatus.js";
import { formatCount, formatDateTime } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminQueue.module.css";

const DEFAULTS = { show: "active", source: "all" };
const CHIPS = { param: "show", label: "אילו לידים", options: [
  { value: "active", label: "פתוחים" }, { value: "new", label: "חדשים" }, { value: "in_progress", label: "בטיפול" },
  { value: "closed", label: "נסגרו" }, { value: "irrelevant", label: "לא רלוונטיים" },
  { value: "do_not_contact", label: "ביקשו לא לפנות" }, { value: "all", label: "הכל" },
] };
const SELECTS = [{ param: "source", label: "מקור", options: [
  { value: "all", label: "כל המקורות" }, { value: "form", label: "טופס באתר" }, { value: "bot", label: "בוט החבילות" }, { value: "signup", label: "נרשמו ולא סיימו" },
] }];
const HELP = {
  see: ["פניות מהאתר בלי חשבון, שהשאירו מייל או טלפון", "מי שביקש מבוט החבילות שנחזור אליו (טלפון רק בהסכמה), עם השיחה",
    "מי שנרשם ולא סיים: בלי אירוע, בלי אורחים, או בלי רכישה — יום אחרי ההרשמה (עד 90 יום)"],
  change: ["מצב לכל ליד: חדש · בטיפול · נסגר · לא רלוונטי · ביקש/ה לא לפנות (מי שביקש — לא פונים אליו, והוא לא יחזור כ\"נרשם ולא סיים\")"],
  code: ["אחרי כמה ימים נרשם נחשב ליד — יום אחד (leads_stalled_days בהגדרות המערכת)"],
};
const TAG = { new: s.tagRed, in_progress: s.tagWarn, closed: s.tagOk, irrelevant: "", do_not_contact: "" };

/**
 * לידים (WORKPLAN 195, owner's decision 17, 30.12) — admin_list_leads /
 * admin_set_lead_status. Separate from "תקלות ופניות", which is support for
 * account holders: a lead is someone to sell to — a visitor who left a way
 * back, a chat that asked us to call, an account that stopped half-way.
 */
export default function AdminLeadsScreen() {
  const [params, set, filtered] = useListParams(DEFAULTS);
  const list = useAdminList("admin_list_leads", { p_status: params.show || "active", p_source: params.source || "all" });
  const sum = list.summary;

  return (
    <>
      <AdminPageHeader title="לידים" modes={["view", "control"]}
        explainer="מי שאפשר לחזור אליו: פנייה מהאתר בלי חשבון, בקשה מהבוט שנחזור, או מי שנרשם ולא סיים. מסמנים בטיפול כשחזרתם, ונסגר או לא רלוונטי כשסיימתם."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      <p className={styles.summaryLine} data-testid="lead-summary">
        {sum ? <>חדשים: {formatCount(sum.new ?? 0)} · בטיפול: {formatCount(sum.in_progress ?? 0)} · נסגרו: {formatCount(sum.closed ?? 0)} · לא רלוונטיים: {formatCount(sum.irrelevant ?? 0)} · ביקשו לא לפנות: {formatCount(sum.do_not_contact ?? 0)}</> : "\u00a0"}
      </p>
      <AdminTable list={list} params={params} setParams={set} filtered={filtered} onClearFilters={() => set({ show: "active", source: "all" })}
        chips={CHIPS} selects={SELECTS} columns={[]} renderCard={(l) => <LeadItem l={l} onChanged={list.reload} />} layout="cards" caption="לידים"
        emptyText="אין לידים פתוחים." filteredEmptyText="אין לידים כאן." />
    </>
  );
}

function LeadItem({ l, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const ctx = l.context && typeof l.context === "object" ? l.context : {};
  const email = looksLikeEmail(l.contact) ? l.contact : looksLikeEmail(l.user_email) ? l.user_email : null;
  const phone = l.contact && !looksLikeEmail(l.contact) ? l.contact : null;
  const mail = leadMailLine(l.mail);
  const stage = leadStageLabel(l.stage);
  async function setStatus(status) {
    if (status === l.status) return;
    setBusy(true); setErr(null);
    try {
      await rpc("admin_set_lead_status", { p_ids: [l.id], p_status: status, p_note: null });
      setBusy(false);
      onChanged();
    } catch (e) {
      setBusy(false);
      setErr(rpcErrorMessage(e));
    }
  }
  return (
    <div className={styles.item} data-testid="lead-item">
      <span className={s.cardLine1}>
        <span className={s.cardTitle}>{leadSourceLabel(l.source)}</span>
        <span className={`${s.tag} ${TAG[l.status] ?? ""}`} data-testid="lead-status">{leadStatusLabel(l.status)}</span>
      </span>
      {l.source === "signup" ? (
        <p className={styles.body} data-testid="lead-stage">{stage || "—"}</p>
      ) : (
        l.message ? <p className={styles.body} dir="auto">{l.message}</p> : null
      )}
      <span className={s.cardLine2}>
        <bdi dir="ltr">{formatDateTime(l.created_at)}</bdi>
        {l.source === "signup" && l.signed_up_at ? <> · נרשמו <bdi dir="ltr">{formatDateTime(l.signed_up_at)}</bdi></> : null}
        {ctx.type ? <> · {ctx.type}</> : null}
        {ctx.records ? <> · {ctx.records} רשומות</> : null}
        {l.source === "bot" && l.consent ? <> · אישרו שנחזור אליהם</> : null}
      </span>
      {(l.contact || l.user_id) && (
        <span className={s.cardLine2}>
          {l.user_id
            ? <Link to={`/admin/customers/${l.user_id}`} className={`${styles.link} ${s.lineLink}`}><bdi dir="ltr">{l.user_email || "הלקוח"}</bdi></Link>
            : <>פרטי קשר: <bdi dir="ltr">{l.contact}</bdi></>}
        </span>
      )}
      {ctx.transcript && (
        <details className={`${s.cardLine2} ${styles.fold}`}>
          <summary className={styles.link}>השיחה עם הבוט</summary>
          <p className={styles.body} dir="auto">{ctx.transcript}</p>
        </details>
      )}
      {mail && <span className={s.cardLine2} data-testid="lead-mail">{mail}</span>}
      <div className={styles.actions}>
        <div className={c.segment} role="group" aria-label="מצב הליד">
          {LEAD_STATUSES.map((st) => (
            <button key={st} type="button" className={c.segBtn} aria-pressed={l.status === st}
              onClick={() => setStatus(st)} disabled={busy}>{leadStatusLabel(st)}</button>
          ))}
        </div>
        {l.status === "do_not_contact"
          ? <span className={s.cardLine2} data-testid="lead-optout">ביקש/ה לא לפנות — לא פונים. כדי לבטל, מחזירים למצב אחר.</span>
          : <>
            {email && <a className={styles.linkBtn} href={replyHref(email)}>השיבו במייל</a>}
            {phone && <a className={styles.linkBtn} href={`tel:${phone.replace(/[^\d+]/g, "")}`} dir="ltr">{phone}</a>}
          </>}
        {err && <span className={styles.bad} role="alert">{err}</span>}
      </div>
    </div>
  );
}
