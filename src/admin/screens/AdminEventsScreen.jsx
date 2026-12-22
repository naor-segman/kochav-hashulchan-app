import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import AdminTable from "../components/AdminTable.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { getPlanLabel } from "../lib/planConfig.js";
import { deriveEventStatus } from "../lib/eventStatus.js";
import { daysPhrase, formatCount, formatDate, formatRelative } from "../lib/adminFormat.js";
import { EVENT_TYPES } from "../../data/constants.js";
import s from "./adminScreen.module.css";
import styles from "./AdminEventsScreen.module.css";

const DEFAULTS = { q: "", when: "all", type: "", flag: "", owner: "", sort: "updated" };
const CHIPS = {
  param: "when", label: "מתי",
  options: [
    { value: "all", label: "הכל" },
    { value: "week", label: "השבוע" },
    { value: "30d", label: "בחודש הקרוב" },
    { value: "past", label: "עבר" },
    { value: "nodate", label: "ללא תאריך" },
  ],
};
// The type filter sends the HEBREW value an event stores (bug class 1):
// "wedding" would match nothing.
const SELECTS = [
  { param: "type", label: "סוג", options: [{ value: "", label: "כל הסוגים" }, ...EVENT_TYPES.map((t) => ({ value: t, label: t }))] },
  { param: "flag", label: "מיוחדים", options: [
    { value: "", label: "הכל" },
    { value: "has_override", label: "עם חריגה" },
    { value: "ai_capped", label: "הגיעו למגבלת AI" },
    // 195 review #4: events customers deleted are out of every other view.
    { value: "binned", label: "בסל המחזור" },
  ] },
];
const SORTS = [
  { value: "updated", label: "עודכנו לאחרונה" },
  { value: "date", label: "לפי תאריך האירוע" },
  { value: "created", label: "נוצרו לאחרונה" },
];
const HELP = {
  see: ["כל האירועים במערכת: תאריך, בעלים, כמה אורחים ושולחנות, כמה הושבו ואישרו הגעה", "„השבוע” ו„בחודש הקרוב” נספרים לפי התאריך בישראל",
    "אירוע שלקוח מחק לא מופיע כאן — „מיוחדים ← בסל המחזור” מראה אותם"],
  change: ["לוחצים על אירוע כדי לתת לו זיהויי AI נוספים או חבילה"],
  code: ["עריכת תוכן האירוע — אף פעם מכאן: האירוע שייך ללקוח", "מחיקת אירוע"],
};
const STATUS = { statusEmpty: "", statusWarning: s.tagWarn, statusReady: s.tagOk, statusProgress: "", statusPending: "" };
const STATUS_KEYS = Object.fromEntries(Object.keys(STATUS).map((k) => [k, k]));

function Status({ ev }) {
  if (ev.deleted_at) return <span className={`${s.tag} ${s.tagRed}`} data-testid="event-binned">בסל המחזור</span>;
  const st = deriveEventStatus(ev, STATUS_KEYS);
  return <span className={`${s.tag} ${STATUS[st.cls] ?? ""}`}>{st.label}</span>;
}

/** אירועים (spec §4.4) — admin_list_events. */
export default function AdminEventsScreen() {
  const [params, set, filtered] = useListParams(DEFAULTS);
  const list = useAdminList("admin_list_events", {
    p_q: params.q || null, p_when: params.when, p_type: params.type || null,
    p_flag: params.flag || null, p_owner: params.owner || null, p_sort: params.sort,
  });

  const columns = [
    { key: "name", label: "שם", render: (e) => e.name || "אירוע בלי שם" },
    { key: "type", label: "סוג", render: (e) => e.type || "—" },
    { key: "date", label: "תאריך", render: (e) => e.date
      ? <span className={s.stack}><bdi dir="ltr">{formatDate(e.date)}</bdi><span className={styles.sub}>{daysPhrase(e.days)}</span></span>
      : <span className={styles.sub}>ללא תאריך</span> },
    { key: "owner", label: "בעלים", render: (e) => e.owner_id
      ? <Link to={`/admin/customers/${e.owner_id}`} className={styles.owner}><bdi dir="ltr">{e.owner_email || "לקוח"}</bdi></Link> : "—" },
    { key: "guest_count", label: "אורחים", num: true, render: (e) => formatCount(e.guest_count ?? 0) },
    { key: "table_count", label: "שולחנות", num: true, render: (e) => formatCount(e.table_count ?? 0) },
    { key: "seated_pct", label: "הושבו", num: true, render: (e) => `${formatCount(Math.round(Number(e.seated_pct) || 0))}%` },
    { key: "rsvp_count", label: "אישורי הגעה", num: true, render: (e) => formatCount(e.rsvp_count ?? 0) },
    { key: "plan", label: "חבילה", render: (e) => (
      <span className={styles.tags}>{getPlanLabel(e.plan || "free")}{e.has_override && <span className={`${s.tag} ${s.tagWarn}`}>עם חריגה</span>}</span>
    ) },
    { key: "status", label: "מצב", render: (e) => <Status ev={e} /> },
    { key: "updated_at", label: "עודכן", render: (e) => formatRelative(e.updated_at) },
  ];
  const card = (e) => (
    <>
      <span className={s.cardLine1}>
        <span className={s.cardTitle}>{e.name || "אירוע בלי שם"}</span>
        <Status ev={e} />
      </span>
      <span className={s.cardLine2}>
        {e.type || "סוג לא ידוע"} · {e.date ? <><bdi dir="ltr">{formatDate(e.date)}</bdi> ({daysPhrase(e.days)})</> : "ללא תאריך"}
      </span>
      <span className={s.cardLine2}>
        {formatCount(e.guest_count ?? 0)} אורחים · {formatCount(e.table_count ?? 0)} שולחנות · הושבו {formatCount(Math.round(Number(e.seated_pct) || 0))}% · {getPlanLabel(e.plan || "free")}{e.has_override ? " · עם חריגה" : ""}
      </span>
      <span className={s.cardLine2}><bdi dir="ltr">{e.owner_email || ""}</bdi></span>
    </>
  );

  return (
    <>
      <AdminPageHeader title="אירועים" modes="view" explainer="כל האירועים של כל הלקוחות. לוחצים על אירוע כדי לראות אותו ולטפל בו."
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      {params.owner && (
        <p className={styles.ownerFilter} role="status">
          מוצגים רק האירועים של לקוח אחד.
          <button type="button" className={styles.clearOwner} onClick={() => set({ owner: "" })}>הצגת כל האירועים</button>
        </p>
      )}
      <AdminTable list={list} params={params} setParams={set} filtered={filtered}
        onClearFilters={() => set({ q: "", when: "all", type: "", flag: "", owner: "" })}
        search={{ label: "חיפוש אירועים", placeholder: "שם אירוע, אולם או אימייל של בעל האירוע" }}
        chips={CHIPS} selects={SELECTS} sorts={SORTS} columns={columns} renderCard={card}
        rowLink={(e) => `/admin/events/${e.id}`}
        caption="אירועים" emptyText="עוד אין אירועים." filteredEmptyText="אין אירועים שמתאימים לחיפוש ולסינון." />
    </>
  );
}
