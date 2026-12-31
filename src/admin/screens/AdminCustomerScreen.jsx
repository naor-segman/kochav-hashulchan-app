import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../../lib/supabase.js";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import { ControlRow, DisabledRow, NoteEditor } from "../components/ControlRows.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import { ConfirmEmailRow, ChangeEmailRow } from "../components/CustomerSupportTools.jsx";
import { DeletedEventsSection } from "../components/EventHistory.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { invokeAdminAction } from "../lib/adminFunctions.js";
import { useAdminSession } from "../lib/adminSession.js";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import { BAN_COPY, UNBAN_COPY, deleteMessage, userActionError, targetRefusal } from "../lib/userActionCopy.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { PLAN_META, getPlanLabel, getStatusLabel } from "../lib/planConfig.js";
import { auditLabel } from "../lib/auditLabels.js";
import { purchaseTarget } from "../lib/purchases.js";
import { buildCustomerTimeline, TIMELINE_KIND } from "../lib/customerTimeline.js";
import { CUSTOMER_RESET_URL } from "../lib/adminUrls.js";
import { daysPhrase, formatCount, formatDate, formatDateTime, signInPhrase } from "../lib/adminFormat.js";
import { customerState } from "./adminLabels.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminCustomerScreen.module.css";

const HELP = {
  see: ["פרטי החשבון, האירועים, הרכישות, הפניות ופעולות המנהל על הלקוח הזה"],
  change: ["פתיחת חבילה בתשלום לאירוע אחד או לכל החשבון, בלי לגבות (אפשר לבטל מיד)", "החזרת אירוע שהלקוח מחק (30 יום)", "שליחת קישור לאיפוס סיסמה, ושליחה חוזרת של מייל אישור",
    "אישור המייל ידנית, ושינוי המייל של הלקוח (רק מכאן)", "פתיחת העוזר האוטומטי לחשבון בלי חבילה בתשלום (וסגירה)", "הערה פנימית — רק מנהלים רואים אותה",
    "חסימת חשבון וביטול חסימה (אישור אחד)", "מחיקת חשבון — מקלידים את המייל של הלקוח לאישור. לא ניתן לבטל"],
  code: ["לא ניתן לחסום או למחוק מנהל או את החשבון שלכם", "חשבון עם רכישה פעילה בתשלום לא נמחק — השרת מסרב ואומר למה"],
};
const TAG = { admin: s.tagAdmin, banned: s.tagRed, unconfirmed: s.tagWarn, active: s.tagOk };
const GRANTABLE = ["pro", "enterprise"];

/**
 * לקוח (spec §4.3) — admin_user_detail(id). The side column "מה אפשר לעשות"
 * comes first on a phone: that is why the owner opens a customer.
 */
export default function AdminCustomerScreen() {
  const { userId } = useParams();
  const me = useAdminSession();
  const q = useAdminQuery("admin_user_detail", { p_id: userId }, { pollMs: 0 });
  const u = q.data;
  // The block row is re-keyed when the state flips (ban → unban), which
  // remounts it — its own "החשבון נחסם." died with it, so the owner never saw
  // it (found by qa/adminCsp.mjs, 14.12). The line lives here instead.
  const [blockMsg, setBlockMsg] = useState("");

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
  const refusal = targetRefusal(u, me.userId);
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
              <ConfirmEmailRow user={u} onChanged={q.reload} />
              <ChangeEmailRow user={u} onChanged={q.reload} />
              <SupportBotRow user={u} onChanged={q.reload} />
              <NoteEditor type="user" id={u.id} note={u.note} onChanged={q.reload} srLabel="הערה פנימית על הלקוח" />
              <CopyId id={u.id} />
              {refusal ? (
                <>
                  <DisabledRow label="לא זמין" title="חסימת חשבון" why={refusal} />
                  <DisabledRow label="לא זמין" title="מחיקת חשבון" why={refusal} />
                </>
              ) : (
                <>
                  <BlockRow key={st.key === "banned" ? "unban" : "ban"} user={u} banned={st.key === "banned"} onChanged={q.reload}
                    msg={blockMsg} onMsg={setBlockMsg} />
                  <DeleteRow user={u} onChanged={q.reload} />
                </>
              )}
            </div>
          </section>
        </aside>

        <div className={styles.main}>
          <TimelineSection detail={u} />
          <EventsWithBin events={u.events} ownerId={u.id} onChanged={q.reload} />
          <PurchasesSection purchases={u.purchases} />
          <ContactsSection feedback={u.feedback} errors={u.errors} />
          <AuditSection audit={u.audit} />
        </div>
      </div>
    </>
  );
}

// ── controls ────────────────────────────────────────────────────────────────

/* The support assistant ("שאלו את העוזר") for this account — 195 round 3
 * (owner 30.12): open to every account with a paid package, and to the second
 * manager of a paid event (owner 31.12); the owner opens it here for anyone else (admin_set_support_bot). A paid account needs no
 * switch: the row says so. Tier 1: before → after, an optional note, אישור. */
const BOT_WHY = { paid: "פתוח — יש לחשבון חבילה בתשלום", manager: "פתוח — מנהל/ת נוסף/ת באירוע ששולם", admin: "פתוח — חשבון מנהל", granted: "פתוח — פתחתם אותו מכאן" };
function SupportBotRow({ user, onChanged }) {
  const [step, setStep] = useState("closed");
  const [msg, setMsg] = useState("");
  const bot = user.support_bot;
  if (!bot) return null;   // the migration is not applied yet
  const on = bot.granted;
  return (
    <ControlRow title="הבוט שבתוך האתר (השיחה עם מיקה)" open={step !== "closed"} testId="row-support-bot">
      <p className={c.why}>
        {bot.access ? BOT_WHY[bot.access] ?? "פתוח" : "סגור — חשבון בלי חבילה בתשלום רואה רק את טופס הפנייה לתמיכה"}
        {(bot.access === "paid" || bot.access === "manager") && on ? ". גם פתחתם אותו מכאן — זה יישאר פתוח אם החבילה תסתיים" : ""}
      </p>
      {msg && step === "closed" && <p className={c.ok} role="status">{msg}</p>}
      {step === "closed" ? (
        <button type="button" className={s.btn} onClick={() => { setMsg(""); setStep("confirm"); }} data-testid="support-bot-toggle">
          {on ? "סגירת העוזר לחשבון" : "פתיחת העוזר לחשבון"}
        </button>
      ) : (
        <InlineConfirm
          title={<>{on ? "לסגור את העוזר האוטומטי ל־" : "לפתוח את העוזר האוטומטי ל־"}<bdi dir="ltr">{user.email}</bdi>?</>}
          before={on ? "פתוח" : "סגור"} after={on ? "סגור" : "פתוח"}
          note noteLabel="למה (לא חובה, נשמר ביומן)" confirmLabel={on ? "סגירה" : "פתיחה"}
          onCancel={() => setStep("closed")}
          onConfirm={(note) => rpc("admin_set_support_bot", { p_user: user.id, p_enabled: !on, p_note: note })}
          onDone={() => { setStep("closed"); setMsg(on ? "העוזר נסגר לחשבון." : "העוזר נפתח לחשבון."); onChanged(); }} />
      )}
    </ControlRow>
  );
}

/** Tier 1 (spec §4.3): choose target and plan → before → after → אישור → 10 s undo. */
function GrantPackage({ user, onChanged }) {
  const showUndo = useUndo();
  // "פתיחת חבילה בתשלום" on the event screen lands here with ?grant=<event>:
  // the form opens with that event chosen (spec §4.5 — the same form).
  const [params] = useSearchParams();
  // Never an event in the bin (195 review #4): the server leaves them out of
  // user.events; this holds if an older server does not.
  const events = (user.events ?? []).filter((e) => !e.deleted_at);
  const pre = events.some((e) => e.id === params.get("grant")) ? params.get("grant") : null;
  const [step, setStep] = useState(pre ? "form" : "closed");   // closed | form | confirm
  const [target, setTarget] = useState(pre ?? events[0]?.id ?? "account");
  const [plan, setPlan] = useState("pro");
  const [until, setUntil] = useState("");
  const [done, setDone] = useState("");

  const ev = events.find((e) => e.id === target) ?? null;
  const beforePlan = target === "account" ? user.best_plan : ev?.plan;
  const targetName = target === "account" ? "כל החשבון" : (ev?.name || "אירוע בלי שם");
  const expires = until ? new Date(`${until}T23:59:59`).toISOString() : null;

  return (
    <ControlRow title="פתיחת חבילה בתשלום" open={step !== "closed"}>
      <p className={c.why}>ללקוח ששילם לכם ישירות, או במתנה. לא גובה כסף.</p>
      {done && step === "closed" && <p className={styles.ok} role="status">{done}</p>}
      {step === "closed" && (
        <button type="button" className={s.btn} onClick={() => { setDone(""); setStep("form"); }}>פתיחת חבילה בתשלום</button>
      )}
      {step === "form" && (
        <div className={styles.form}>
          <label className={styles.field}>
            <span>לאיזה אירוע</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)} className={styles.select}>
              {events.map((e) => <option key={e.id} value={e.id}>{e.name || "אירוע בלי שם"}</option>)}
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
        <InlineConfirm title={`פתיחת חבילה בתשלום ל${targetName === "כל החשבון" ? "כל החשבון" : `אירוע „${targetName}”`}`}
          before={getPlanLabel(beforePlan || "free")}
          after={`${PLAN_META[plan].label}${until ? ` · עד ${formatDate(until)}` : ""}`}
          note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setStep("form")}
          onConfirm={(note) => rpc("admin_grant_package", {
            p_user: user.id, p_event: target === "account" ? null : target, p_plan: plan, p_expires_at: expires, p_note: note,
          })}
          onDone={(res) => {
            setStep("closed");
            setDone(`החבילה „${PLAN_META[plan].label}” נפתחה ל${targetName === "כל החשבון" ? "כל החשבון" : `אירוע „${targetName}”`}.`);
            onChanged();
            showUndo({
              message: "החבילה נפתחה",
              ms: UNDO_MS.tier1,
              undo: () => rpc("admin_revoke_package", { p_subscription: res.id, p_note: "בוטל מיד אחרי הפתיחה" }),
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

/**
 * Block / unblock (spec night2 §2.1) — tier 1: before → after, an optional
 * note, then the admin-user-action function. The client sends the email it
 * already knows (the function checks it); nothing is typed. Any failure
 * re-reads the customer — the server is the truth about what happened.
 */
function BlockRow({ user, banned, onChanged, msg, onMsg: setMsg }) {
  const me = useAdminSession();
  const [step, setStep] = useState("closed");
  const action = banned ? "unban" : "ban";
  const label = banned ? "ביטול החסימה" : "חסימת החשבון";
  return (
    <ControlRow title={banned ? "ביטול חסימה" : "חסימת חשבון"} open={step !== "closed"} testId="row-ban">
      <p className={c.why}>{banned ? UNBAN_COPY : BAN_COPY}</p>
      {msg && step === "closed" && <p className={styles.ok} role="status">{msg}</p>}
      {step === "closed" ? (
        <button type="button" className={s.btn} onClick={() => { setMsg(""); setStep("confirm"); }}>{label}</button>
      ) : (
        <InlineConfirm
          title={<>{banned ? "לבטל את החסימה של" : "לחסום את"} <bdi dir="ltr">{user.email}</bdi>?</>}
          before={banned ? "חסום" : "פעיל"} after={banned ? "פעיל" : "חסום"}
          note noteLabel="למה (לא חובה, נשמר ביומן)" confirmLabel={banned ? "ביטול החסימה" : "חסימה"}
          errorMessage={userActionError}
          onCancel={() => setStep("closed")}
          onConfirm={async (note) => {
            try {
              return await invokeAdminAction(action, { user_id: user.id, confirm_email: user.email, note });
            } catch (e) {
              // An aal1 session on an account with a verified factor: the guard
              // re-reads whoami and shows the code screen (spec night2 §5.2).
              if (e?.kind === "mfa") me.refresh?.();
              else onChanged();
              throw e;
            }
          }}
          onDone={() => { setStep("closed"); setMsg(banned ? "החסימה בוטלה." : "החשבון נחסם."); onChanged(); }} />
      )}
    </ControlRow>
  );
}

/**
 * Delete (spec night2 §2.1) — tier 2: a dialog that needs the customer's email
 * typed. Success goes back to the list with "החשבון נמחק"; a failure stays
 * here, says what the server said, and re-reads the customer (a failed delete
 * may have removed files and not the account).
 */
function DeleteRow({ user, onChanged }) {
  const me = useAdminSession();
  const { confirm, dialog } = useConfirm();
  const navigate = useNavigate();
  const showUndo = useUndo();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function go() {
    setErr(null);
    const ok = await confirm(deleteMessage(user), { danger: true, confirmLabel: "מחיקה לצמיתות", requireText: user.email });
    if (!ok) return;
    setBusy(true);
    try {
      await invokeAdminAction("delete", { user_id: user.id, confirm_email: user.email, note: note.trim() || null });
    } catch (e) {
      setBusy(false);
      setErr(userActionError(e));
      if (e?.kind === "mfa") me.refresh?.(); else onChanged();
      return;
    }
    showUndo({ message: "החשבון נמחק", ms: UNDO_MS.tier1 });
    navigate("/admin/customers", { replace: true });
  }

  return (
    <ControlRow title="מחיקת חשבון" open={open} testId="row-delete">
      <p className={c.why}>מוחקת את החשבון, האירועים וכל מה שבהם. רכישות נשמרות בלי פרטים מזהים. לא ניתן לבטל.</p>
      {!open ? (
        <button type="button" className={s.btn} onClick={() => setOpen(true)}>מחיקת החשבון…</button>
      ) : (
        <div className={c.form}>
          <label className={c.field}>
            <span>למה (לא חובה, נשמר ביומן)</span>
            <textarea className={c.note} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
          </label>
          <div className={c.row}>
            <button type="button" className={styles.danger} onClick={go} disabled={busy}>{busy ? "מוחק…" : "מחיקה…"}</button>
            <button type="button" className={c.textBtn} onClick={() => { setOpen(false); setErr(null); }} disabled={busy}>ביטול</button>
          </div>
        </div>
      )}
      {err && <p className={c.bad} role="alert">{err}</p>}
      {dialog}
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

// ── sections ────────────────────────────────────────────────────────────────

const TIMELINE_FIRST = 12;

/**
 * ציר זמן (spec night2 D17): what happened in the account, newest first — for
 * a phone call with the customer. From the detail already loaded; the long
 * sections below keep the full text.
 */
function TimelineSection({ detail }) {
  const [all, setAll] = useState(false);
  const rows = buildCustomerTimeline(detail);
  const shown = all ? rows : rows.slice(0, TIMELINE_FIRST);
  return (
    <section className={s.section} aria-labelledby="tl-h" data-testid="timeline">
      <h2 id="tl-h" className={s.sectionTitle}>מה קרה בחשבון</h2>
      {rows.length === 0 ? <p className={s.muted}>אין עדיין מה להציג.</p> : (
        <>
          <ol className={`${s.list} ${styles.timeline}`}>
            {shown.map((r) => (
              <li key={r.id} className={styles.tlRow}>
                <span className={`${s.tag} ${styles.tlKind}`}>{TIMELINE_KIND[r.kind]}</span>
                <span className={s.stack}>
                  {r.to ? <Link to={r.to} className={styles.tlLink}>{r.title}</Link> : <span className={styles.tlTitle}>{r.title}</span>}
                  {r.text ? <span className={styles.tlText}>{r.text}</span> : null}
                  <span className={s.muted}><bdi dir="ltr">{formatDateTime(r.at)}</bdi></span>
                </span>
              </li>
            ))}
          </ol>
          {rows.length > TIMELINE_FIRST && (
            <button type="button" className={styles.textBtn} onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? "פחות שורות" : `הצגת כל ${formatCount(rows.length)} השורות`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/* 195.7a — the customer's deleted events. admin_user_detail lists every row
 * of the account, the binned ones too; they are taken out of "האירועים" and
 * shown under "אירועים שנמחקו", with "החזרה". */
function EventsWithBin({ events, ownerId, onChanged }) {
  const bin = useAdminQuery("admin_deleted_events", { p_user: ownerId }, { pollMs: 0 });
  const deleted = Array.isArray(bin.data) ? bin.data : [];
  const binned = new Set(deleted.map((e) => e.id));
  return (
    <>
      <EventsSection events={(events ?? []).filter((e) => !binned.has(e.id))} ownerId={ownerId} />
      <DeletedEventsSection deleted={deleted} onChanged={() => { bin.reload(); onChanged?.(); }} />
    </>
  );
}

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
                  {purchaseTarget(p)}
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
                <span className={s.muted}><bdi dir="ltr">{formatDateTime(a.at)}</bdi> · <bdi dir="ltr" className={s.email}>{a.actor_email || "מנהל"}</bdi>{a.note ? ` · ${a.note}` : ""}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
