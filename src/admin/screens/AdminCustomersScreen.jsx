import AdminPageHeader from "../components/AdminPageHeader.jsx";
import { COMPANY } from "../../data/company.js";
import AdminTable from "../components/AdminTable.jsx";
import { useAdminList } from "../lib/useAdminList.js";
import { useListParams } from "../lib/useListParams.js";
import { getPlanLabel } from "../lib/planConfig.js";
import { formatCount, formatDate, formatShortDate, signInPhrase } from "../lib/adminFormat.js";
import { customerState, eventsPhrase } from "./adminLabels.js";
import s from "./adminScreen.module.css";

const DEFAULTS = { q: "", f: "all", sort: "created" };
const CHIPS = {
  param: "f", label: "סינון לקוחות",
  options: [
    { value: "all", label: "הכל" },
    { value: "week", label: "נרשמו השבוע" },
    { value: "with_events", label: "עם אירוע" },
    { value: "no_events", label: "בלי אירוע" },
    { value: "paid", label: "עם חבילה" },
    { value: "admins", label: "מנהלים" },
    { value: "near_cap", label: "קרובים למגבלה" },
  ],
};
const HELP = {
  see: ["כל מי שנרשם — אימייל, שם, כמה אירועים, איזו חבילה ומתי נכנס", "החיפוש רץ על כל הלקוחות בשרת, לא רק על מה שמוצג"],
  change: ["לוחצים על לקוח כדי לתת לו חבילה, לשלוח לו קישור לאיפוס סיסמה או לכתוב הערה"],
  code: ["חסימה ומחיקה של חשבון — דורשות פונקציה בשרת שעוד לא הופעלה", "ייצוא לאקסל — דורש קודם שדה הסכמה"],
};
const TAG = { admin: s.tagAdmin, banned: s.tagRed, unconfirmed: s.tagWarn, active: s.tagOk };

/** לקוחות (spec §4.2) — admin_list_users: server search, paging and totals. */
export default function AdminCustomersScreen() {
  const [params, set, filtered] = useListParams(DEFAULTS);
  const list = useAdminList("admin_list_users", { p_q: params.q || null, p_filter: params.f, p_sort: "created" });

  const columns = [
    { key: "email", label: "אימייל", ltr: true, render: (u) => u.email },
    { key: "full_name", label: "שם", render: (u) => u.full_name || "—" },
    { key: "event_count", label: "אירועים", num: true, render: (u) => formatCount(u.event_count) },
    { key: "best_plan", label: "חבילה", render: (u) => getPlanLabel(u.best_plan) },
    { key: "created_at", label: "נרשמו", render: (u) => <bdi dir="ltr">{formatDate(u.created_at)}</bdi> },
    { key: "last_sign_in_at", label: "כניסה אחרונה", render: (u) => signInPhrase(u.last_sign_in_at) },
    { key: "state", label: "מצב", render: (u) => { const st = customerState(u); return <span className={`${s.tag} ${TAG[st.key]}`}>{st.label}</span>; } },
  ];
  const card = (u) => {
    const st = customerState(u);
    return (
      <>
        <span className={s.cardLine1}>
          <bdi dir="ltr" className={s.cardTitle}>{u.email}</bdi>
          <span className={`${s.tag} ${TAG[st.key]}`}>{st.label}</span>
        </span>
        <span className={s.cardLine2}>
          {eventsPhrase(u.event_count)} · נרשם {formatShortDate(u.created_at)} · {u.last_sign_in_at ? `נכנס ${signInPhrase(u.last_sign_in_at)}` : "לא נכנס עדיין"}
        </span>
      </>
    );
  };

  return (
    <>
      <AdminPageHeader title="לקוחות" modes="view" explainer={`כל מי שנרשם ל־${COMPANY.name}. לוחצים על לקוח כדי לראות את האירועים שלו ולטפל בו.`}
        updatedAt={list.updatedAt} onRefresh={list.reload} refreshing={list.refreshing} help={HELP} />
      <AdminTable list={list} params={params} setParams={set} filtered={filtered}
        onClearFilters={() => set({ q: "", f: "all" })}
        search={{ label: "חיפוש לקוחות", placeholder: "אימייל, שם או מזהה" }}
        chips={CHIPS} columns={columns} renderCard={card} rowLink={(u) => `/admin/customers/${u.id}`}
        caption="לקוחות" emptyText="עוד אין לקוחות." filteredEmptyText="אין לקוחות שמתאימים לחיפוש ולסינון." />
    </>
  );
}
