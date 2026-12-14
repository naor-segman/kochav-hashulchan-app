import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { formatDate, signInPhrase } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminAdminsScreen.module.css";

const HELP = {
  see: ["מי יכול להיכנס לפאנל, ומתי נכנס לאחרונה"],
  change: ["הוספת מנהל — למי שכבר נרשם לאתר (מקלידים את המייל לאישור)", "הסרת מנהל (מקלידים „מאשר”)"],
  code: ["השרת לא מאפשר להסיר את עצמכם או את המנהל האחרון — כדי שאף פעם לא יישאר פאנל בלי מנהל", "כל מנהל מפעיל כניסה בשני שלבים בעצמו, בהגדרות"],
};

/** The server's own refusal, as it said it (spec §4.14): admin_set_role
 *  raises in Hebrew ("זה המנהל האחרון…"); anything else (an English
 *  "admin only") gets the panel's sentence for its kind. */
function refusal(e) {
  return /[\u0590-\u05FF]/.test(e?.message ?? "") ? e.message : rpcErrorMessage(e);
}

/**
 * מנהלים (spec §4.14) — admin_list_admins / admin_set_role. Both directions
 * are tier 2 (a typed confirmation). The server refuses removing yourself or
 * the last admin and says so in Hebrew; the screen shows that sentence.
 */
export default function AdminAdminsScreen() {
  const q = useAdminQuery("admin_list_admins", {}, { pollMs: 0 });
  const { confirm, dialog } = useConfirm();
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    const e = email.trim();
    setMsg(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { setMsg({ ok: false, text: "זה לא נראה כמו כתובת מייל." }); return; }
    const ok = await confirm(`להפוך את ${e} למנהל?\nמנהל רואה את כל הלקוחות ואת כל האירועים, ויכול לשנות מגבלות וחבילות.`,
      { confirmLabel: "הוספה כמנהל", requireText: e });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await rpc("admin_set_role", { p_email: e, p_role: "admin", p_note: null });
      setBusy(false);
      setEmail("");
      setMsg({ ok: true, text: res?.changed === false ? `${e} כבר מנהל.` : `${e} נוסף כמנהל.` });
      q.reload();
    } catch (err) {
      setBusy(false);
      setMsg({ ok: false, text: refusal(err) });
    }
  }

  async function remove(a) {
    setMsg(null);
    const ok = await confirm(`להסיר את ${a.email} מהניהול?\nהחשבון יישאר, אבל לא יוכל להיכנס לפאנל.`,
      { danger: true, confirmLabel: "הסרה מהניהול", requireText: "מאשר" });
    if (!ok) return;
    setBusy(true);
    try {
      await rpc("admin_set_role", { p_email: a.email, p_role: "user", p_note: null });
      setBusy(false);
      setMsg({ ok: true, text: `${a.email} הוסר מהניהול.` });
      q.reload();
    } catch (err) {
      setBusy(false);
      setMsg({ ok: false, text: refusal(err) });
    }
  }

  const admins = Array.isArray(q.data) ? q.data : [];
  return (
    <>
      <AdminPageHeader title="מנהלים" modes="control" explainer="מי יכול להיכנס לפאנל."
        updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
      {msg && <p className={msg.ok ? styles.ok : styles.bad} role={msg.ok ? "status" : "alert"} data-testid="admins-msg">{msg.text}</p>}
      {q.loading && <p className={s.loading} role="status">טוענים…</p>}
      {!q.loading && !q.data && (q.error?.kind === "notMigrated" ? <NotMigrated /> : (
        <div className={s.errorBox} role="alert"><p className={s.errorText}>{rpcErrorMessage(q.error)}</p><button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button></div>
      ))}
      {q.data && (
        <div className={styles.cols}>
          <section className={s.section} aria-labelledby="admins-h">
            <h2 id="admins-h" className={s.sectionTitle}>המנהלים ({admins.length.toLocaleString("he-IL")})</h2>
            <ul className={s.list}>
              {admins.map((a) => (
                <li key={a.id} className={styles.row}>
                  <span className={s.stack}>
                    <span className={s.rowMain}><bdi dir="ltr">{a.email}</bdi>{a.is_me ? <span className={`${s.tag} ${styles.me}`}>אתם</span> : null}</span>
                    <span className={s.muted}>{a.full_name ? `${a.full_name} · ` : ""}מנהל מאז <bdi dir="ltr">{formatDate(a.created_at)}</bdi> · {a.last_sign_in_at ? `נכנס ${signInPhrase(a.last_sign_in_at)}` : "לא נכנס עדיין"}</span>
                    {typeof a.mfa_enrolled === "boolean" && (
                      <span className={s.muted} data-testid="admin-mfa">
                        כניסה בשני שלבים: <span className={`${s.tag} ${a.mfa_enrolled ? s.tagOk : s.tagWarn}`}>{a.mfa_enrolled ? "מופעלת" : "לא מופעלת"}</span>
                        {!a.mfa_enrolled && a.is_me && <> · <Link to="/admin/settings#mfa" className={s.lineLink}>להפעלה</Link></>}
                      </span>
                    )}
                  </span>
                  <button type="button" className={s.btn} onClick={() => remove(a)} disabled={busy}>הסרה</button>
                </li>
              ))}
            </ul>
          </section>
          <section className={s.section} aria-labelledby="add-h">
            <h2 id="add-h" className={s.sectionTitle}>הוספת מנהל</h2>
            <p className={c.why}>רק למי שכבר נרשם לאתר עם המייל הזה.</p>
            <div className={c.row}>
              <label className={c.field}>
                <span>המייל של החשבון</span>
                <input className={c.input} type="email" dir="ltr" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
              </label>
              <button type="button" className={s.btn} onClick={add} disabled={busy || !email.trim()}>הוספה</button>
            </div>
          </section>
        </div>
      )}
      {dialog}
    </>
  );
}
