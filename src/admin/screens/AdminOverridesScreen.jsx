import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { rpc } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { flagWords } from "../lib/eventDetail.js";
import { formatCount, formatDateTime } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import styles from "./AdminOverridesScreen.module.css";

const HELP = {
  see: ["כל אירוע שקיבל משהו מעבר לברירת המחדל: זיהויי AI נוספים, ומתגים כשיהיו", "מי נתן, מתי, ולמה"],
  change: ["החזרה לברירת המחדל — אישור אחד, ואפשר לבטל מיד"],
  code: ["מתגים חדשים לאירוע — כל מתג נבנה יחד עם הקוד שמכבד אותו"],
};

/** The value of one exception, in words. */
function valueWords(row) {
  if (row.key === "ai_bonus") return `תוספת של ${formatCount(row.value)} זיהויים`;
  if (typeof row.value === "boolean") return flagWords("bool", row.value);
  return flagWords("int", row.value);
}

/**
 * חריגות לאירועים (spec §4.9) — admin_list_overrides: every ai_event_bonus
 * row and every event_flags row in one list. "החזרה לברירת המחדל" writes
 * through the same functions the event screen uses, with the empty value
 * (bonus 0 / flag null), so the audit and the undo are the same too.
 */
export default function AdminOverridesScreen() {
  const list = useAdminList("admin_list_overrides", {});
  const columns = [
    { key: "event", label: "אירוע", render: (r) => <Link to={`/admin/events/${r.event_id}`} className={styles.link}>{r.event_name || "אירוע בלי שם"}</Link> },
    { key: "owner", label: "בעלים", render: (r) => r.owner_id ? <Link to={`/admin/customers/${r.owner_id}`} className={styles.link}><bdi dir="ltr">{r.owner_email || "לקוח"}</bdi></Link> : "—" },
    { key: "label", label: "מה", render: (r) => r.label || r.key },
    { key: "value", label: "ערך", render: valueWords },
    { key: "by", label: "מי ומתי", render: (r) => <span className={s.stack}><bdi dir="ltr">{r.set_by_email || "מנהל"}</bdi><bdi dir="ltr" className={styles.sub}>{formatDateTime(r.set_at)}</bdi></span> },
    { key: "note", label: "הערה", render: (r) => r.note || "—" },
    { key: "act", label: "פעולה", render: (r) => <ResetRow row={r} onDone={list.reload} /> },
  ];
  const card = (r) => (
    <>
      <span className={s.cardLine1}>
        <Link to={`/admin/events/${r.event_id}`} className={`${s.cardTitle} ${styles.link}`}>{r.event_name || "אירוע בלי שם"}</Link>
      </span>
      <span className={s.cardLine2}>{r.label || r.key}: {valueWords(r)}</span>
      <span className={s.cardLine2}><bdi dir="ltr">{r.set_by_email || "מנהל"}</bdi> · <bdi dir="ltr">{formatDateTime(r.set_at)}</bdi>{r.note ? ` · ${r.note}` : ""}</span>
      <ResetRow row={r} onDone={list.reload} />
    </>
  );
  return (
    <>
      <AdminPageHeader title="חריגות לאירועים" modes="control"
        explainer="כל אירוע שקיבל משהו מעבר לברירת המחדל. מכאן מחזירים אותו לברירת המחדל."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      <AdminTable list={list} params={{}} setParams={() => {}} columns={columns} renderCard={card}
        caption="חריגות לאירועים" emptyText="אין חריגות — כל האירועים על ברירת המחדל." />
    </>
  );
}

function ResetRow({ row, onDone }) {
  const showUndo = useUndo();
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className={`${s.btn} ${styles.reset}`} onClick={() => setOpen(true)}>החזרה לברירת המחדל</button>;
  return (
    <InlineConfirm title={`${row.label || row.key} — ${row.event_name || "האירוע"}`}
      before={valueWords(row)} after="ברירת המחדל" note noteLabel="למה (לא חובה, נשמר ביומן)"
      onCancel={() => setOpen(false)}
      onConfirm={(note) => row.key === "ai_bonus"
        ? rpc("admin_set_ai_bonus", { p_event: row.event_id, p_extra: 0, p_note: note })
        : rpc("admin_set_event_flag", { p_event: row.event_id, p_key: row.key, p_value: null, p_note: note })}
      onDone={(res) => {
        setOpen(false);
        onDone();
        if (res?.audit_id) {
          showUndo({ message: "הוחזר לברירת המחדל", ms: UNDO_MS.tier1, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: onDone });
        }
      }} />
  );
}
