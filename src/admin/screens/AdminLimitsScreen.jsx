import { useState } from "react";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import ModeTag from "../components/ModeTag.jsx";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { CAPS, toShown, toStored, boundsError } from "../lib/capsConfig.js";
import { formatBytes, formatCount } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminLimitsScreen.module.css";

const HELP = {
  see: ["חמש המגבלות שהשרת אוכף על כל הלקוחות", "ליד כל אחת — כמה משתמשים בה בפועל עכשיו"],
  change: ["להעלות מגבלה — אישור אחד, ואפשר לבטל מיד", "להוריד מגבלה מתחת למה שכבר בשימוש — חלון אישור שבו מקלידים „מאשר”"],
  code: ["מגבלה לשעה ללקוח אחד בזיהויי AI — קבועה בקוד השרת", "כמה זמן נשמרות תמונות — הבטחה בתנאי השימוש"],
};

/** A cap's value in the owner's unit: "300" or "8 MB" (bytes isolated LTR). */
function Amount({ cap, raw }) {
  if (raw === null || raw === undefined) return "—";
  return cap.unit === "mb" ? <bdi dir="ltr">{formatBytes(raw)}</bdi> : formatCount(raw);
}
/* Inside a Hebrew sentence ("נשמר: …", the dialog) the unit is a Hebrew word:
   "8 MB" there paints its unit on the wrong side (the 187.7 MB defect, 176). */
const words = (cap, raw) => (cap.unit === "mb" ? `${formatCount(toShown(cap, raw))} מגה־בייט` : formatCount(raw));

/**
 * מגבלות שימוש (spec §4.8) — admin_caps / admin_set_caps.
 *
 * Raising a value is tier 1 (inline before → after, then a 10 s undo).
 * Lowering it BELOW what is already in use is tier 2: admin_caps(p_probe) says
 * how many events or accounts are already past the new value, and the confirm
 * needs "מאשר" typed. Every write sends the updated_at it read: a stale tab
 * gets {conflict} and the screen reloads instead of overwriting.
 */
export default function AdminLimitsScreen() {
  const q = useAdminQuery("admin_caps", {}, { pollMs: 0 });
  const { confirm, dialog } = useConfirm();
  const d = q.data;

  return (
    <>
      <AdminPageHeader title="מגבלות שימוש" modes="control"
        explainer="חמש המגבלות שהשרת אוכף, והשימוש בפועל לידן. כל שינוי נרשם ביומן."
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
          {q.error && <p className={styles.stale} role="status">הרענון האחרון לא הצליח: {rpcErrorMessage(q.error)}</p>}
          <ul className={styles.caps}>
            {CAPS.map((cap) => (
              <li key={cap.key}>
                <CapRow cap={cap} value={d.values?.[cap.key]} usage={d.usage?.[cap.usageKey]} updatedAt={d.updated_at}
                  onChanged={q.reload} confirm={confirm} />
              </li>
            ))}
          </ul>
        </>
      )}
      {dialog}
    </>
  );
}

function CapRow({ cap, value, usage, updatedAt, onChanged, confirm }) {
  const showUndo = useUndo();
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const [next, setNext] = useState(null);       // stored value awaiting the tier-1 confirm
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const id = `cap-${cap.key}`;

  function close() { setEditing(false); setNext(null); setTyped(""); setErr(null); }

  async function write(stored) {
    try {
      return await rpc("admin_set_caps", { p_values: { [cap.key]: stored }, p_expected_updated_at: updatedAt });
    } catch (e) {
      // A stale tab: reload so "עכשיו" shows the value someone else set.
      if (e?.kind === "conflict") onChanged();
      throw e;
    }
  }

  function succeeded(res, stored) {
    close();
    setDone(`נשמר: ${words(cap, stored)}.`);
    onChanged();
    if (res?.audit_id) {
      showUndo({ message: "המגבלה עודכנה", ms: UNDO_MS.tier1, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }),
        onUndone: () => { setDone(""); onChanged(); } });
    }
  }

  async function proceed() {
    setDone("");
    const bad = boundsError(cap, typed);
    if (bad) { setErr(bad); return; }
    const stored = toStored(cap, typed);
    if (stored === value) { setErr("זה כבר הערך הנוכחי."); return; }
    setErr(null);
    const usageNum = Number(usage);
    if (Number.isFinite(usageNum) && stored < usageNum) {
      // Tier 2: how many are already past it, then a typed confirmation.
      setBusy(true);
      let impact;
      try {
        const probe = await rpc("admin_caps", { p_probe: { [cap.key]: stored } });
        impact = probe?.impact?.[cap.key] ?? null;
      } catch (e) {
        setBusy(false);
        setErr(rpcErrorMessage(e));
        return;
      }
      setBusy(false);
      const who = cap.impactNoun
        ? (impact === 1 ? `${cap.impactNoun.one} כבר מעל הערך החדש.` : `${formatCount(impact ?? 0)} ${cap.impactNoun.many} כבר מעל הערך החדש.`)
        : "השימוש של 24 השעות האחרונות כבר מעל הערך החדש — זיהויים חדשים ייחסמו עד שהשימוש ירד.";
      const ok = await confirm(
        `להוריד את „${cap.label}” מתחת למה שכבר בשימוש?\nעכשיו: ${words(cap, value)} · אחרי: ${words(cap, stored)}\n${who}\nהם לא יוכלו להוסיף עוד עד שיירדו מתחת למגבלה. אפשר להחזיר את הערך בכל רגע.`,
        { danger: true, confirmLabel: "הורדת המגבלה", requireText: "מאשר" });
      if (!ok) return;
      setBusy(true);
      try {
        const res = await write(stored);
        setBusy(false);
        succeeded(res, stored);
      } catch (e) {
        setBusy(false);
        setErr(rpcErrorMessage(e));
      }
      return;
    }
    setNext(stored);
  }

  return (
    <section className={`${s.section} ${styles.cap}`} aria-labelledby={`${id}-h`} data-testid={id}>
      <div className={styles.capHead}>
        <h2 id={`${id}-h`} className={styles.capTitle}>{cap.label}</h2>
        <ModeTag mode="control" />
      </div>
      <p className={c.why}>{cap.help}</p>
      <dl className={styles.nums}>
        <div><dt>המגבלה</dt><dd data-testid={`${id}-value`}><Amount cap={cap} raw={value} /></dd></div>
        <div><dt>{cap.usageLabel}</dt><dd data-testid={`${id}-usage`}><Amount cap={cap} raw={usage} /></dd></div>
        <div><dt>טווח מותר</dt><dd>{formatCount(cap.min)} עד {cap.unit === "mb" ? <bdi dir="ltr">{formatCount(cap.max)} MB</bdi> : formatCount(cap.max)}</dd></div>
      </dl>
      {done && !editing && <p className={c.ok} role="status">{done}</p>}
      {!editing && <button type="button" className={s.btn} onClick={() => { setDone(""); setTyped(String(toShown(cap, value) ?? "")); setEditing(true); }}>שינוי</button>}
      {editing && next === null && (
        <div className={c.form}>
          <div className={c.row}>
            <label className={c.field}>
              <span>ערך חדש{cap.unit === "mb" ? " (MB)" : ""}</span>
              <input className={`${c.input} ${styles.num}`} type="number" inputMode="numeric" step={1} min={cap.min} max={cap.max} dir="ltr"
                value={typed} onChange={(e) => { setTyped(e.target.value); setErr(null); }} disabled={busy} />
            </label>
            <button type="button" className={s.btn} onClick={proceed} disabled={busy}>{busy ? "בודק…" : "המשך"}</button>
            <button type="button" className={c.textBtn} onClick={close} disabled={busy}>ביטול</button>
          </div>
          {err && <p className={c.bad} role="alert">{err}</p>}
        </div>
      )}
      {editing && next !== null && (
        <InlineConfirm title={cap.label} before={<Amount cap={cap} raw={value} />} after={<Amount cap={cap} raw={next} />}
          onCancel={() => setNext(null)}
          onConfirm={() => write(next)}
          onDone={(res) => succeeded(res, next)} />
      )}
    </section>
  );
}
