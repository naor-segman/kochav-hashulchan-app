import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase.js";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import ModeTag from "../components/ModeTag.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { PLAN_META, getPlanLabel, getStatusLabel } from "../lib/planConfig.js";
import { auditLabel } from "../lib/auditLabels.js";
import { CUSTOMER_RESET_URL } from "../lib/adminUrls.js";
import { daysPhrase, formatCount, formatDate, formatDateTime, signInPhrase } from "../lib/adminFormat.js";
import { customerState } from "./adminLabels.js";
import s from "./adminScreen.module.css";
import styles from "./AdminCustomerScreen.module.css";

const HELP = {
  see: ["פרטי החשבון, האירועים, הרכישות, הפניות ופעולות המנהל על הלקוח הזה"],
  change: ["מתן חבילה לאירוע אחד או לכל החשבון (אפשר לבטל מיד)", "שליחת קישור לאיפוס סיסמה, ושליחה חוזרת של מייל אישור", "הערה פנימית — רק מנהלים רואים אותה"],
  code: ["חסימת חשבון ומחיקת חשבון — דורשות פונקציה בשרת שעוד לא הופעלה"],
};
const TAG = { admin: s.tagAdmin, banned: s.tagRed, unconfirmed: s.tagWarn, active: s.tagOk };
const GRANTABLE = ["pro", "enterprise"];

/**
 * לקוח (spec §4.3) — admin_user_detail(id). The side column "מה אפשר לעשות"
 * comes first on a phone: that is why the owner opens a customer.
 */
export default function AdminCustomerScreen() {
  const { userId } = useParams();
  const q = useAdminQuery("admin_user_detail", { p_id: userId }, { pollMs: 0 });
  const u = q.data;

  if (q.loading) return <p className={s.loading} role="status">טוענים…</p>;
  if (!u) {
    return (
      <>
        <AdminPageHeader title="לקוח" modes="control" />
        {q.error?.kind === "notMigrated" ? <NotMigrated /> : (
          <div className={s.errorBox} role="alert">
            <p className={s.errorText}>{rpcErrorMessage(q.error)}</p>
            {q.error?.kind !== "notFound" && <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>}
            <Link to="/admin/customers" className={s.sectionMore}>לרשימת הלקוחות</Link>
          </div>
        )}
      </>
    );
  }

  const st = customerState(u);
  return (
    <>
      <AdminPageHeader title={u.full_name || u.email} modes={["control", "view"]}
        explainer="מה אפשר לעשות עם החשבון הזה, ומה קרה בו."
        updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
      <div className={styles.idLine}>
        <bdi dir="ltr" className={styles.email}>{u.email}</bdi>
        <span className={`${s.tag} ${TAG[st.key]}`}>{st.label}</span>
        <span className={s.muted}>נרשם <bdi dir="ltr">{formatDate(u.created_at)}</bdi> · {u.last_sign_in_at ? `נכנס לאחרונה ${signInPhrase(u.last_sign_in_at)}` : "לא נכנס עדיין"}</span>
      </div>
      {q.error && <p className={styles.stale} role="status">הרענון האחרון לא הצליח: {rpcErrorMessage(q.error)}</p>}

      <div className={styles.columns}>
        <aside className={styles.side} aria-labelledby="actions-h">
          <section className={s.section}>
            <h2 id="actions-h" className={s.sectionTitle}>מה אפשר לעשות</h2>
            <div className={styles.actions}>
              <GrantPackage user={u} onChanged={q.reload} />
              <AuthEmail user={u} action="user.reset_email" title="שליחת קישור לאיפוס סיסמה"
                confirm={`לשלוח קישור לאיפוס סיסמה אל ${u.email}?`}
                send={() => supabase.auth.resetPasswordForEmail(u.email, { redirectTo: CUSTOMER_RESET_URL })}
                sent="הקישור נשלח. הלקוח יבחר סיסמה חדשה באתר." />
              {!u.email_confirmed_at && (
                <AuthEmail user={u} action="user.resend_confirm" title="שליחה חוזרת של מייל אישור"
                  confirm={`לשלוח שוב את מייל אישור ההרשמה אל ${u.email}?`}
                  send={() => supabase.auth.resend({ type: "signup", email: u.email })}
                  sent="מייל האישור נשלח שוב." />
              )}
              <NoteEditor user={u} onChanged={q.reload} />
              <CopyId id={u.id} />
              <DisabledRow title="חסימת חשבון" why="דורש פונקציה בצד השרת עם מפתח מיוחד — תופעל אחרי שתאשרו." />
              <DisabledRow title="מחיקת חשבון" why="מוחקת גם את האירועים של הלקוח. תיבנה עם פונקציה בשרת ואישור כפול." />
            </div>
          </section>
        </aside>

        <div className={styles.main}>
          <EventsSection events={u.events} ownerId={u.id} />
          <PurchasesSection purchases={u.purchases} />
          <ContactsSection feedback={u.feedback} errors={u.errors} />
          <AuditSection audit={u.audit} />
        </div>
      </div>
    </>
  );
}

// ── controls ────────────────────────────────────────────────────────────────

function ControlRow({ title, mode = "control", children, open }) {
  return (
    <div className={`${styles.control} ${open ? styles.controlOpen : ""}`}>
      <div className={styles.controlHead}>
        <span className={styles.controlTitle}>{title}</span>
        <ModeTag mode={mode} />
      </div>
      {children}
    </div>
  );
}

/** Tier 1 (spec §4.3): choose target and plan → before → after → אישור → 10 s undo. */
function GrantPackage({ user, onChanged }) {
  const showUndo = useUndo();
  const [step, setStep] = useState("closed");   // closed | form | confirm
  const [target, setTarget] = useState(user.events?.[0]?.id ?? "account");
  const [plan, setPlan] = useState("pro");
  const [until, setUntil] = useState("");
  const [done, setDone] = useState("");

  const ev = user.events?.find((e) => e.id === target) ?? null;
  const beforePlan = target === "account" ? user.best_plan : ev?.plan;
  const targetName = target === "account" ? "כל החשבון" : (ev?.name || "אירוע בלי שם");
  const expires = until ? new Date(`${until}T23:59:59`).toISOString() : null;

  return (
    <ControlRow title="מתן חבילה" open={step !== "closed"}>
      {done && step === "closed" && <p className={styles.ok} role="status">{done}</p>}
      {step === "closed" && (
        <button type="button" className={s.btn} onClick={() => { setDone(""); setStep("form"); }}>מתן חבילה ללקוח</button>
      )}
      {step === "form" && (
        <div className={styles.form}>
          <label className={styles.field}>
            <span>למה</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)} className={styles.select}>
              {(user.events ?? []).map((e) => <option key={e.id} value={e.id}>{e.name || "אירוע בלי שם"}</option>)}
              <option value="account">כל החשבון</option>
            </select>
          </label>
          <fieldset className={styles.fieldset}>
            <legend>חבילה</legend>
            {GRANTABLE.map((p) => (
              <label key={p} className={styles.radio}>
                <input type="radio" name={`plan-${user.id}`} value={p} checked={plan === p} onChange={() => setPlan(p)} />
                {PLAN_META[p].label}
              </label>
            ))}
          </fieldset>
          <label className={styles.field}>
            <span>עד תאריך (לא חובה)</span>
            <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={styles.select} dir="ltr" />
          </label>
          <div className={styles.row}>
            <button type="button" className={s.btn} onClick={() => setStep("confirm")}>המשך</button>
            <button type="button" className={styles.textBtn} onClick={() => setStep("closed")}>ביטול</button>
          </div>
        </div>
      )}
      {step === "confirm" && (
        <InlineConfirm title={`מתן חבילה ל${targetName === "כל החשבון" ? "כל החשבון" : `אירוע „${targetName}”`}`}
          before={getPlanLabel(beforePlan || "free")}
          after={`${PLAN_META[plan].label}${until ? ` · עד ${formatDate(until)}` : ""}`}
          note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setStep("form")}
          onConfirm={(note) => rpc("admin_grant_package", {
            p_user: user.id, p_event: target === "account" ? null : target, p_plan: plan, p_expires_at: expires, p_note: note,
          })}
          onDone={(res) => {
            setStep("closed");
            setDone(`החבילה „${PLAN_META[plan].label}” ניתנה ל${targetName === "כל החשבון" ? "כל החשבון" : `אירוע „${targetName}”`}.`);
            onChanged();
            showUndo({
              message: "החבילה ניתנה",
              ms: UNDO_MS.tier1,
              undo: () => rpc("admin_revoke_package", { p_subscription: res.id, p_note: "בוטל מיד אחרי המתן" }),
              onUndone: () => { setDone(""); onChanged(); },
            });
          }} />
      )}
    </ControlRow>
  );
}

/** Record first, then send (spec §4.3, D14): the audit row exists even if the email is rate-limited. */
function AuthEmail({ user, action, title, confirm, send, sent }) {
  const [step, setStep] = useState("closed");
  const [msg, setMsg] = useState(null);
  return (
    <ControlRow title={title} open={step !== "closed"}>
      {msg && step === "closed" && <p className={msg.ok ? styles.ok : styles.bad} role="status">{msg.text}</p>}
      {step === "closed" ? (
        <button type="button" className={s.btn} onClick={() => { setMsg(null); setStep("confirm"); }}>{title}</button>
      ) : (
        <InlineConfirm title={confirm} confirmLabel="שליחה" onCancel={() => setStep("closed")}
          onConfirm={async () => {
            await rpc("admin_record_action", { p_action: action, p_target_type: "user", p_target_id: user.id, p_note: null });
            const { error } = await send();
            return { error };
          }}
          onDone={({ error }) => {
            setStep("closed");
            setMsg(error
              ? { ok: false, text: /rate|seconds|too many/i.test(error.message || "") ? "המייל לא נשלח — נשלחו יותר מדי מיילים. נסו שוב בעוד כמה דקות." : "המייל לא נשלח. נסו שוב מאוחר יותר." }
              : { ok: true, text: sent });
          }} />
      )}
    </ControlRow>
  );
}

function NoteEditor({ user, onChanged }) {
  const showUndo = useUndo();
  const [text, setText] = useState(user.note ?? "");
  const [base, setBase] = useState(user.note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  // A reload brought a different note (another tab, an undo): follow it unless mid-edit.
  if ((user.note ?? "") !== base) {
    setBase(user.note ?? "");
    if (text === base) setText(user.note ?? "");
  }
  const dirty = text.trim() !== (user.note ?? "").trim();
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const res = await rpc("admin_set_note", { p_type: "user", p_id: user.id, p_body: text });
      setBusy(false);
      setMsg({ ok: true, text: res?.body ? "ההערה נשמרה." : "ההערה נמחקה." });
      onChanged();
      if (res?.audit_id) {
        showUndo({ message: "ההערה נשמרה", ms: UNDO_MS.tier0, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: onChanged });
      }
    } catch (e) {
      setBusy(false);
      setMsg({ ok: false, text: rpcErrorMessage(e) });
    }
  }
  return (
    <ControlRow title="הערה פנימית">
      <label className={styles.field}>
        <span className={styles.srOnly}>הערה פנימית על הלקוח</span>
        <textarea className={styles.note} rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="רק מנהלים רואים את זה" disabled={busy} />
      </label>
      <div className={styles.row}>
        <button type="button" className={s.btn} onClick={save} disabled={busy || !dirty}>{busy ? "שומר…" : "שמירת ההערה"}</button>
        {msg && <span className={msg.ok ? styles.ok : styles.bad} role="status">{msg.text}</span>}
      </div>
    </ControlRow>
  );
}

function CopyId({ id }) {
  const [copied, setCopied] = useState(null);
  async function copy() {
    try { await navigator.clipboard.writeText(id); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <ControlRow title="מזהה הלקוח" mode="view">
      <code className={styles.id} dir="ltr">{id}</code>
      <div className={styles.row}>
        <button type="button" className={s.btn} onClick={copy}>העתקת המזהה</button>
        {copied === true && <span className={styles.ok} role="status">הועתק</span>}
        {copied === false && <span className={styles.bad} role="status">לא הצלחנו להעתיק — סמנו את המזהה והעתיקו ידנית</span>}
      </div>
    </ControlRow>
  );
}

function DisabledRow({ title, why }) {
  return (
    <div className={`${styles.control} ${styles.disabled}`} aria-disabled="true">
      <div className={styles.controlHead}>
        <span className={styles.controlTitle}>{title}</span>
        <ModeTag mode="code" label="דורש הפעלה בשרת" />
      </div>
      <p className={s.muted}>{why}</p>
    </div>
  );
}

// ── sections ────────────────────────────────────────────────────────────────

function EventsSection({ events, ownerId }) {
  const list = events ?? [];
  return (
    <section className={s.section} aria-labelledby="ev-h">
      <div className={s.sectionHead}>
        <h2 id="ev-h" className={s.sectionTitle}>האירועים ({formatCount(list.length)})</h2>
        {list.length > 0 && <Link to={`/admin/events?owner=${ownerId}`} className={s.sectionMore}>ברשימת האירועים</Link>}
      </div>
      {list.length === 0 ? <p className={s.muted}>ללקוח הזה אין אירועים.</p> : (
        <ul className={s.list}>
          {list.map((e) => (
            <li key={e.id}>
              <Link to={`/admin/events/${e.id}`} className={s.rowLink}>
                <span className={s.stack}>
                  <span className={s.rowMain}>{e.name || "אירוע בלי שם"}</span>
                  <span className={s.muted}>
                    {e.type || "סוג לא ידוע"} · {e.date ? <><bdi dir="ltr">{formatDate(e.date)}</bdi> ({daysPhrase(e.days)})</> : "בלי תאריך"} · {formatCount(e.guest_count ?? 0)} אורחים
                  </span>
                </span>
                <span className={styles.tags}>
                  <span className={s.tag}>{getPlanLabel(e.plan || "free")}</span>
                  {e.has_override && <span className={`${s.tag} ${s.tagWarn}`}>עם חריגה</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PurchasesSection({ purchases }) {
  const list = purchases ?? [];
  return (
    <section className={s.section} aria-labelledby="pu-h">
      <h2 id="pu-h" className={s.sectionTitle}>רכישות</h2>
      {list.length === 0 ? <p className={s.muted}>אין רכישות.</p> : (
        <ul className={s.list}>
          {list.map((p) => (
            <li key={p.id} className={styles.plainRow}>
              <span className={s.stack}>
                <span className={s.rowMain}>
                  {p.event_id ? (p.event_name || "אירוע שנמחק") : p.is_manually_managed ? "כל החשבון (ידני)" : "— לא פותח אירוע"}
                </span>
                <span className={s.muted}>
                  {getPlanLabel(p.plan)} · {p.is_manually_managed ? "ניתן ידנית" : "תשלום"} · נוצר <bdi dir="ltr">{formatDate(p.created_at)}</bdi>
                  {p.expires_at ? <> · {p.live ? "בתוקף עד" : "הסתיים"} <bdi dir="ltr">{formatDate(p.expires_at)}</bdi></> : ""}
                </span>
              </span>
              <span className={`${s.tag} ${p.live ? s.tagOk : ""}`}>{p.live ? "פעילה" : getStatusLabel(p.status)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ContactsSection({ feedback, errors }) {
  const rows = [
    ...(feedback ?? []).map((f) => ({ id: `f-${f.id}`, at: f.created_at, kind: "פנייה", text: f.message, seen: f.seen })),
    ...(errors ?? []).map((r) => ({ id: `e-${r.id}`, at: r.created_at, kind: "שגיאה", text: r.message, seen: r.seen })),
  ].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  return (
    <section className={s.section} aria-labelledby="co-h">
      <h2 id="co-h" className={s.sectionTitle}>פניות ושגיאות</h2>
      {rows.length === 0 ? <p className={s.muted}>אין פניות ואין שגיאות מהחשבון הזה.</p> : (
        <ul className={s.list}>
          {rows.map((r) => (
            <li key={r.id} className={styles.plainRow}>
              <span className={s.stack}>
                <span className={styles.msg}>{r.text || "—"}</span>
                <span className={s.muted}>{r.kind} · <bdi dir="ltr">{formatDateTime(r.at)}</bdi>{r.seen === false ? " · חדש" : ""}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AuditSection({ audit }) {
  const list = audit ?? [];
  return (
    <section className={s.section} aria-labelledby="au-h">
      <h2 id="au-h" className={s.sectionTitle}>פעולות מנהל על הלקוח</h2>
      {list.length === 0 ? <p className={s.muted}>עוד לא נעשו פעולות מנהל על החשבון הזה.</p> : (
        <ul className={s.list}>
          {list.map((a) => (
            <li key={a.id} className={styles.plainRow}>
              <span className={s.stack}>
                <span className={s.rowMain}>{auditLabel(a.action)}</span>
                <span className={s.muted}><bdi dir="ltr">{formatDateTime(a.at)}</bdi> · <bdi dir="ltr">{a.actor_email || "מנהל"}</bdi>{a.note ? ` · ${a.note}` : ""}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
