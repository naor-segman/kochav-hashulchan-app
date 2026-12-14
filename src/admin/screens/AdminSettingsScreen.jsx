import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import ModeTag from "../components/ModeTag.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import MfaSetup from "../components/MfaSetup.jsx";
import { useAdminSession } from "../lib/adminSession.js";
import { connectionRows } from "../lib/connectionStatus.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminSettingsScreen.module.css";

const HELP = {
  see: ["מה מחובר למערכת ומה עוד לא"],
  change: ["כניסה בשני שלבים — קוד מאפליקציה בטלפון אחרי הסיסמה (מומלץ בשני מכשירים)", "הערות לעצמכם — רק מנהלים רואים אותן, וכל שינוי נרשם ביומן"],
  code: ["חיבור תשלומים (41), עיצוב המיילים, הדומיין של הפאנל — דורשים קוד או הגדרה מחוץ לפאנל"],
};
/* What is connected (spec §4.16, night2 §2.5): connectionRows() reads the
   three things the panel can see — its own address, the second sign-in step,
   the customer notice — and keeps payments and emails as stated facts. */
const TONE = { ok: s.tagOk, warn: s.tagWarn, info: "" };

/**
 * הגדרות (spec §4.16, D18): the owner's notes, and what is connected.
 *
 * The old screen's product name, support email, event defaults and four
 * "feature flags" are GONE from it (WORKPLAN 59): nothing in the customer app
 * ever read them, so changing them changed nothing — a switch that does
 * nothing is worse than no switch. The columns stay in app_settings
 * (reversible); only the screen stopped offering them.
 */
export default function AdminSettingsScreen() {
  const q = useAdminQuery("admin_caps", {}, { pollMs: 0 });
  const me = useAdminSession();
  const notice = useAdminQuery("admin_site_notice", {}, { pollMs: 0 });
  const status = connectionRows({
    hostname: typeof location === "undefined" ? "" : location.hostname,
    mfaEnrolled: me.mfaEnrolled,
    notice: { data: notice.data, error: notice.error },
  });
  return (
    <>
      <AdminPageHeader title="הגדרות" modes={["control", "view"]}
        explainer="הערות לעצמכם, ומה מחובר למערכת."
        updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
      <div className={styles.cols}>
        <section className={s.section} aria-labelledby="mfa-h" id="mfa">
          <div className={styles.head}><h2 id="mfa-h" className={s.sectionTitle}>כניסה בשני שלבים</h2><ModeTag mode="control" /></div>
          <MfaSetup />
        </section>
        <section className={s.section} aria-labelledby="notes-h">
          <div className={styles.head}><h2 id="notes-h" className={s.sectionTitle}>הערות לעצמי</h2><ModeTag mode="control" /></div>
          {q.loading && <p className={s.loading} role="status">טוענים…</p>}
          {!q.loading && !q.data && (q.error?.kind === "notMigrated" ? <NotMigrated /> : (
            <div className={s.errorBox} role="alert"><p className={s.errorText}>{rpcErrorMessage(q.error)}</p><button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button></div>
          ))}
          {q.data && <Notes notes={q.data.values?.system_notes ?? ""} updatedAt={q.data.updated_at} onChanged={q.reload} />}
        </section>
        <section className={s.section} aria-labelledby="status-h">
          <div className={styles.head}><h2 id="status-h" className={s.sectionTitle}>מה מחובר</h2><ModeTag mode="view" /></div>
          <ul className={s.list} data-testid="connections">
            {status.map((x) => (
              <li key={x.key} className={styles.status} data-row={x.key}>
                <span className={s.stack}>
                  <span className={s.rowMain}>{x.name}</span>
                  <span className={s.muted}>
                    {x.why}{x.host ? <> <bdi dir="ltr" className={styles.host}>{x.host}</bdi></> : null}
                  </span>
                  {x.to && (x.to.startsWith("#")
                    ? <a href={x.to} className={s.sectionMore}>למעבר</a>
                    : <Link to={x.to} className={s.sectionMore}>למסך</Link>)}
                </span>
                <span className={`${s.tag} ${TONE[x.tone]}`}>{x.state}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

function Notes({ notes, updatedAt, onChanged }) {
  const showUndo = useUndo();
  const [text, setText] = useState(notes ?? "");
  const [base, setBase] = useState(notes ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  if ((notes ?? "") !== base) {   // a reload (another tab, an undo): follow it unless mid-edit
    setBase(notes ?? "");
    if (text === base) setText(notes ?? "");
  }
  const dirty = text.trim() !== (notes ?? "").trim();
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const res = await rpc("admin_set_caps", { p_values: { system_notes: text.trim() }, p_expected_updated_at: updatedAt });
      setBusy(false);
      setMsg({ ok: true, text: "נשמר." });
      onChanged();
      if (res?.audit_id) showUndo({ message: "ההערות נשמרו", ms: UNDO_MS.tier0, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: onChanged });
    } catch (e) {
      setBusy(false);
      if (e?.kind === "conflict") onChanged();
      setMsg({ ok: false, text: rpcErrorMessage(e) });
    }
  }
  return (
    <div className={c.form}>
      <label className={c.field}>
        <span>רק מנהלים רואים את זה. עד 5,000 תווים.</span>
        <textarea className={c.note} rows={8} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} dir="auto" />
      </label>
      <div className={c.row}>
        <button type="button" className={s.btn} onClick={save} disabled={busy || !dirty}>{busy ? "שומר…" : "שמירה"}</button>
        {msg && <span className={msg.ok ? c.ok : c.bad} role={msg.ok ? "status" : "alert"}>{msg.text}</span>}
      </div>
    </div>
  );
}
