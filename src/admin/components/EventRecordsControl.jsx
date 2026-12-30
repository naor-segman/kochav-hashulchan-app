import { useState } from "react";
import InlineConfirm from "./InlineConfirm.jsx";
import { ControlRow, DisabledRow } from "./ControlRows.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { formatCount, formatDateTime } from "../lib/adminFormat.js";
import { recordAllowance, recordsPercent, RECORDS_RULE_TEXT } from "../../utils/packageRecords.js";
import { RECORDS_MAX, recordsSource } from "../lib/eventRecords.js";
import s from "../screens/adminScreen.module.css";
import c from "./ControlRows.module.css";

/**
 * רשומות בחבילה — this event's records, and the owner changing them for this
 * event only (WORKPLAN 195.8, 22.12: "האם אני יכול להגדיל לו את הרשומות
 * לאירוע שלו ספציפית?"). admin_event_records reads { plan, purchased,
 * override, used }; admin_set_event_records writes the override (admin_assert,
 * admin_log 'records.set'). The customer's 90% / 95% notices measure against
 * the same number (src/utils/packageRecords.js recordAllowance), and since
 * 30.12 so does the block at 100% (the server: 20261230100400_records_block).
 *
 * No undo toast: admin_undo does not know 'records.set' (that function is
 * shared with other work); "חזרה למה שנקנה" is the way back, and every change
 * is in the event's log.
 */
export default function EventRecordsControl({ eventId, onChanged }) {
  const q = useAdminQuery("admin_event_records", { p_event: eventId }, { pollMs: 0 });
  const [next, setNext] = useState(undefined);   // undefined = not confirming; null = back to the purchase
  const [num, setNum] = useState("");
  const [err, setErr] = useState(null);
  const [done, setDone] = useState("");

  if (q.loading) return null;
  if (!q.data) {
    return <DisabledRow title="רשומות בחבילה" label="מחכה לעדכון" why={rpcErrorMessage(q.error)} />;
  }
  const d = q.data;
  const allowance = recordAllowance(d);
  // Without the admin's number: what was bought, the free package's number,
  // or nothing at all (a paid grant that names no size).
  const base = recordAllowance({ ...d, override: null });
  const baseWords = base === null ? "לא נקבע מספר"
    : `${formatCount(base)} רשומות (${Number.isInteger(d.purchased) ? "כפי שנקנה" : "החבילה החינמית"})`;
  const words = (v) => (v === null ? baseWords : `${formatCount(v)} רשומות`);

  function propose(v) {
    setDone("");
    if (v !== null && (!Number.isInteger(v) || v < 1 || v > RECORDS_MAX)) {
      setErr(`מספר שלם בין 1 ל־${formatCount(RECORDS_MAX)}`);
      return;
    }
    if (v === (d.override ?? null)) { setErr("זה כבר המספר של האירוע."); return; }
    setErr(null);
    setNext(v);
  }

  return (
    <ControlRow title="רשומות בחבילה" open={next !== undefined} testId="records">
      <p className={c.why} data-testid="records-usage">
        {allowance
          ? <>ברשימה {formatCount(d.used ?? 0)} רשומות מתוך {formatCount(allowance)} ({formatCount(recordsPercent(d.used ?? 0, allowance))}%)</>
          : <>ברשימה {formatCount(d.used ?? 0)} רשומות</>}
      </p>
      <p className={c.why}>{recordsSource(d)}{d.set_at ? ` · ${formatDateTime(d.set_at)}` : ""}</p>
      {/* 30.12 (195 decisions 27 / 27b): how the number is counted, and what
          100% does for the customer. */}
      <p className={c.why} data-testid="records-rule">{RECORDS_RULE_TEXT} (וגם מי שנשלחה לו הודעה ונמחק). ב-100% הלקוח לא יכול להוסיף רשומות חדשות — רק לערוך.</p>
      {d.note && <p className={c.why}>הערה: {d.note}</p>}
      {done && next === undefined && <p className={c.ok} role="status">{done}</p>}
      {next === undefined ? (
        <>
          <div className={c.row}>
            <label className={c.field}>
              <span>מספר רשומות לאירוע הזה</span>
              <input className={c.input} type="number" inputMode="numeric" min={1} max={RECORDS_MAX} step={1} dir="ltr"
                value={num} onChange={(e) => { setNum(e.target.value); setErr(null); }} />
            </label>
            <button type="button" className={s.btn} disabled={num.trim() === ""} onClick={() => propose(Number(num))}>המשך</button>
          </div>
          {Number.isInteger(d.override) && (
            <button type="button" className={c.textBtn} onClick={() => propose(null)}>חזרה לברירת המחדל (בלי מספר ידני)</button>
          )}
          {err && <p className={c.bad} role="alert">{err}</p>}
        </>
      ) : (
        <InlineConfirm title="רשומות בחבילה של האירוע הזה"
          before={words(d.override ?? null)} after={words(next)}
          note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setNext(undefined)}
          onConfirm={(note) => rpc("admin_set_event_records", { p_event: eventId, p_records: next, p_note: note })}
          onDone={() => {
            setDone(next === null ? "המספר הידני הוסר." : `עכשיו ${formatCount(next)} רשומות לאירוע הזה.`);
            setNext(undefined);
            setNum("");
            q.reload();
            onChanged?.();
          }} />
      )}
    </ControlRow>
  );
}
