import { useState } from "react";
import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import SiteNoticeBar from "../../components/layout/SiteNoticeBar.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { useNow } from "../lib/adminHooks.js";
import {
  KIND_LABELS, NOTICE_MAX, NOTICE_LABEL_MAX, NOTICE_SITE_PREFIX, NOTICE_SUPPORT_MAILTO,
  draftFromNotice, draftError, payloadFromDraft, payloadFromNotice, previewNotice,
  noticeStatus, draftExpired, noticeSummary, israelWhen, samePayload,
} from "../lib/noticeForm.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminNoticeScreen.module.css";

const HELP = {
  see: ["ההודעה שמוצגת עכשיו (או כבויה) בראש כל דף באתר ללקוחות", "תצוגה מקדימה — בדיוק כפי שהלקוחות יראו"],
  change: ["להפעיל או לכבות, לבחור סוג, לכתוב עד 240 תווים, קישור אופציונלי וחלון זמן (שעון ישראל)", "אחרי שמירה — 10 שניות לביטול"],
  code: ["ההודעה לא מופיעה בדפי האורחים (הזמנה, אישור הגעה) — שם נשאר העיצוב של בעלי האירוע", "עבודות תחזוקה לא חוסמות כלום — רק שורה שאי אפשר לסגור"],
};
const KINDS = ["info", "warning", "maintenance"];
const chars = (v) => [...String(v ?? "")].length;

/** "14.12.2026 09:00" as two LTR pieces inside a Hebrew line (bug class 7). */
function When({ iso }) {
  const w = israelWhen(iso);
  if (!w) return null;
  return <><bdi dir="ltr">{w.date}</bdi> בשעה <bdi dir="ltr">{w.time}</bdi></>;
}

function StatusLine({ notice, now }) {
  const st = noticeStatus(notice, now);
  const text = {
    shown: <>מוצגת עכשיו ללקוחות{notice.ends_at ? <> (עד <When iso={notice.ends_at} />)</> : null}</>,
    off: "כבויה — לא מוצגת ללקוחות",
    scheduled: <>מתוזמנת ל־<When iso={st.at} /></>,
    expired: "פג תוקף — לא מוצגת ללקוחות",
  }[st.key];
  return (
    <p className={`${styles.status} ${st.key === "shown" ? styles.statusOn : ""}`} role="status" data-testid="notice-status" data-state={st.key}>
      {text}
    </p>
  );
}

/** One side of the confirm's before → after. */
function Summary({ p }) {
  const sm = noticeSummary(p);
  return (
    <span className={styles.summary}>
      <b>{sm.shown}</b>
      {sm.text ? <span className={styles.summaryText}>{sm.kind}: {sm.text}</span> : null}
      {p.starts_at ? <span>מ־<When iso={p.starts_at} /></span> : null}
      {p.ends_at ? <span>עד <When iso={p.ends_at} /></span> : null}
    </span>
  );
}

/**
 * הודעה ללקוחות (spec night2 §2.2) — admin_site_notice / admin_set_site_notice.
 *
 * The draft is edited here and previewed with the customer app's own
 * SiteNoticeBar; "שמירה" is tier 1 (before → after, then a 10 s undo that
 * re-saves the row as it was — itself an audited admin_set_site_notice).
 * Every save sends the version it read: a stale tab gets {conflict}.
 */
export default function AdminNoticeScreen() {
  const q = useAdminQuery("admin_site_notice", {}, { pollMs: 0 });
  const now = useNow(30_000);
  const d = q.data;
  // The form is keyed by the version, so a save (which bumps it) remounts the
  // form — its own "ההודעה נשמרה." died with it (review 14.12; the same shape
  // as the customer screen's block line). The line lives here.
  const [saved, setSaved] = useState("");
  return (
    <>
      <AdminPageHeader title="הודעה ללקוחות" modes="control"
        explainer="שורה אחת בראש כל דף באתר ללקוחות: חידוש, אזהרה או עבודות תחזוקה. כל שמירה נרשמת ביומן."
        updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
      {q.loading && <p className={s.loading} role="status">טוענים…</p>}
      {!q.loading && !d && (q.error?.kind === "notMigrated" ? <NotMigrated /> : (
        <div className={s.errorBox} role="alert">
          <p className={s.errorText}>{rpcErrorMessage(q.error)}</p>
          <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>
        </div>
      ))}
      {d && (
        <>
          <StatusLine notice={d} now={now} />
          <NoticeForm key={d.version} notice={d} now={now} onChanged={q.reload} done={saved} setDone={setSaved} />
        </>
      )}
    </>
  );
}

function NoticeForm({ notice, now, onChanged, done, setDone }) {
  const showUndo = useUndo();
  const [draft, setDraft] = useState(() => draftFromNotice(notice));
  const [step, setStep] = useState("edit");     // edit | confirm
  const [err, setErr] = useState(null);
  const set = (k) => (v) => { setDraft((x) => ({ ...x, [k]: v })); setErr(null); setDone(""); };

  const before = payloadFromNotice(notice);
  const after = payloadFromDraft(draft);
  const unchanged = samePayload(before, after);
  const n = chars(draft.message.trim());

  function proceed() {
    const bad = draftError(draft);
    if (bad) { setErr(bad); return; }
    setStep("confirm");
  }

  return (
    <div className={styles.grid}>
      <section className={s.section} aria-labelledby="nf-h">
        <h2 id="nf-h" className={s.sectionTitle}>ההודעה</h2>
        <div className={c.form}>
          <label className={styles.toggle}>
            <input type="checkbox" checked={draft.active} onChange={(e) => set("active")(e.target.checked)} disabled={step !== "edit"} />
            <span>פעילה — מוצגת ללקוחות</span>
          </label>

          <fieldset className={c.fieldset} disabled={step !== "edit"}>
            <legend>סוג</legend>
            {KINDS.map((k) => (
              <label key={k} className={c.radio}>
                <input type="radio" name="notice-kind" value={k} checked={draft.kind === k} onChange={() => set("kind")(k)} />
                {KIND_LABELS[k]}
              </label>
            ))}
          </fieldset>
          {draft.kind === "maintenance" && (
            <p className={c.why}>שורה אחת שאי אפשר לסגור. לא חוסמת שום דבר — מה שהלקוחות עושים נשמר.</p>
          )}

          <div className={c.field}>
            <label htmlFor="nf-text">הטקסט</label>
            <textarea id="nf-text" className={c.note} rows={3} value={draft.message} onChange={(e) => set("message")(e.target.value)}
              disabled={step !== "edit"} aria-describedby="nf-count" dir="auto" />
            <span id="nf-count" className={n > NOTICE_MAX ? c.bad : styles.count} data-testid="notice-count">{n} מתוך {NOTICE_MAX}</span>
          </div>

          <fieldset className={c.fieldset} disabled={step !== "edit"}>
            <legend>קישור (לא חובה)</legend>
            {[["none", "ללא"], ["page", "דף באתר"], ["mail", "מייל לתמיכה"]].map(([v, label]) => (
              <label key={v} className={c.radio}>
                <input type="radio" name="notice-link" value={v} checked={draft.linkMode === v} onChange={() => set("linkMode")(v)} />
                {label}
              </label>
            ))}
          </fieldset>
          {draft.linkMode === "page" && (
            <label className={c.field}>
              <span>כתובת הדף</span>
              <span className={styles.prefixed} dir="ltr">
                <span className={styles.prefix}>{NOTICE_SITE_PREFIX}</span>
                <input className={c.input} value={draft.linkPath} onChange={(e) => set("linkPath")(e.target.value)}
                  placeholder="pricing" disabled={step !== "edit"} aria-label="כתובת הדף, אחרי שם האתר" />
              </span>
            </label>
          )}
          {draft.linkMode === "mail" && <p className={c.why}>הקישור יפתח מייל אל <bdi dir="ltr">{NOTICE_SUPPORT_MAILTO.replace(/^mailto:/, "")}</bdi>.</p>}
          {draft.linkMode !== "none" && (
            <label className={c.field}>
              <span>טקסט הקישור (עד {NOTICE_LABEL_MAX} תווים, לא חובה)</span>
              <input className={c.input} value={draft.linkLabel} maxLength={NOTICE_LABEL_MAX * 2} onChange={(e) => set("linkLabel")(e.target.value)}
                placeholder={draft.linkMode === "mail" ? "כתבו לנו" : "לפרטים"} disabled={step !== "edit"} />
            </label>
          )}

          <fieldset className={`${c.fieldset} ${styles.when}`} disabled={step !== "edit"}>
            <legend>מתי (שעון ישראל, לא חובה)</legend>
            <label className={c.field}>
              <span>מ־</span>
              <input className={c.input} type="datetime-local" dir="ltr" value={draft.startsLocal} onChange={(e) => set("startsLocal")(e.target.value)} />
            </label>
            <label className={c.field}>
              <span>עד</span>
              <input className={c.input} type="datetime-local" dir="ltr" value={draft.endsLocal} onChange={(e) => set("endsLocal")(e.target.value)} />
            </label>
          </fieldset>
          {draftExpired(draft, now) && <p className={c.bad} role="status">פג תוקף — לא מוצגת ללקוחות.</p>}

          {err && <p className={c.bad} role="alert">{err}</p>}
          {done && step === "edit" && <p className={c.ok} role="status">{done}</p>}
          {step === "edit" && (
            <div className={c.row}>
              <button type="button" className={s.btn} onClick={proceed} disabled={unchanged}>שמירה</button>
              {!unchanged && <button type="button" className={c.textBtn} onClick={() => { setDraft(draftFromNotice(notice)); setErr(null); }}>חזרה למה שנשמר</button>}
            </div>
          )}
          {step === "confirm" && (
            <InlineConfirm title="לשמור את ההודעה?"
              before={<Summary p={before} />} after={<Summary p={after} />}
              onCancel={() => setStep("edit")}
              // A stale version answers {conflict}: InlineConfirm shows "הערכים
              // השתנו בלשונית אחרת — טענו מחדש" and keeps the draft.
              onConfirm={() => rpc("admin_set_site_notice", { p: after, p_expected_version: notice.version })}
              onDone={(res) => {
                setStep("edit");
                setDone("ההודעה נשמרה.");
                onChanged();
                const newVersion = res?.notice?.version;
                if (Number.isFinite(newVersion)) {
                  showUndo({
                    message: "ההודעה נשמרה",
                    ms: UNDO_MS.tier1,
                    undo: () => rpc("admin_set_site_notice", { p: before, p_expected_version: newVersion }),
                    onUndone: onChanged,
                  });
                }
              }} />
          )}
        </div>
      </section>

      <section className={s.section} aria-labelledby="np-h">
        <h2 id="np-h" className={s.sectionTitle}>כך זה ייראה ללקוחות</h2>
        <div className={styles.preview} data-testid="notice-preview">
          {draft.message.trim()
            ? <SiteNoticeBar notice={previewNotice(draft)} preview onDismiss={() => {}} />
            : <p className={s.muted}>כשתכתבו טקסט, הוא יופיע כאן.</p>}
        </div>
        {!draft.active && draft.message.trim() && <p className={c.why}>ההודעה כבויה — הלקוחות לא יראו אותה עד שתסמנו „פעילה” ותשמרו.</p>}
        <p className={c.why}>מופיעה בראש כל דף באתר ללקוחות — דף הבית, ההרשמה וכל מסכי האירוע. לא בדפי האורחים. <Link to="/admin/health" className={s.lineLink}>מצב המערכת</Link></p>
      </section>
    </div>
  );
}
