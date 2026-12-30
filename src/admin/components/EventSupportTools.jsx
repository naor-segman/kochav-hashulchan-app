import { useState } from "react";
import { Link } from "react-router-dom";
import InlineConfirm from "./InlineConfirm.jsx";
import { ControlRow } from "./ControlRows.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { LINK_LABELS, rotatableLinks, downloadGuestFile } from "../lib/supportTools.js";
import { formatBytes, formatCount, formatDateTime } from "../lib/adminFormat.js";
import s from "../screens/adminScreen.module.css";
import c from "./ControlRows.module.css";

/* The event screen's remote tools (WORKPLAN 195.7b, owner 22.12 — "איזה
   דברים אני יכול לנהל מרחוק"). Their own file so the event screen gains two
   lines, not two hundred: other tracks build on that screen too.

   None of them edits the event's CONTENT — that stays the customer's (176).
   Each is one admin_* RPC: admin_assert first, an audit row after. */

/** Replace a leaked public link (admin_rotate_event_link). */
export function RotateLinkRow({ ev, onChanged }) {
  const keys = rotatableLinks(ev.tokens);
  const [key, setKey] = useState(keys[0] ?? "");
  const [step, setStep] = useState("closed");
  const [done, setDone] = useState("");
  if (keys.length === 0) return null;
  return (
    <ControlRow title="החלפת קישור שדלף" open={step !== "closed"} testId="rotate-link">
      <p className={c.why}>קישור חדש במקום הישן. הישן מפסיק לעבוד מיד — מי שקיבל אותו לא ייכנס יותר.</p>
      {done && step === "closed" && <p className={c.ok} role="status">{done}</p>}
      {step === "closed" && (
        <div className={c.row}>
          <label className={c.field}>
            <span>איזה קישור</span>
            <select className={c.select} value={key} onChange={(e) => setKey(e.target.value)}>
              {keys.map((k) => <option key={k} value={k}>{LINK_LABELS[k]}</option>)}
            </select>
          </label>
          <button type="button" className={s.btn} onClick={() => { setDone(""); setStep("confirm"); }}>המשך</button>
        </div>
      )}
      {step === "confirm" && (
        <InlineConfirm title={`להחליף את קישור „${LINK_LABELS[key]}”? הקישור הישן יפסיק לעבוד מיד.`}
          confirmLabel="החלפה" note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setStep("closed")}
          onConfirm={(note) => rpc("admin_rotate_event_link", { p_event: ev.id, p_key: key, p_note: note })}
          onDone={() => {
            setStep("closed");
            setDone(`הקישור הוחלף. הלקוח יראה את החדש באפליקציה בפעם הבאה שיפתח אותה — ממנו שולחים מחדש לאורחים.`);
            onChanged();
          }} />
      )}
    </ControlRow>
  );
}

/** Move the event to another account (admin_transfer_event). */
export function TransferEventRow({ ev, onChanged }) {
  const [email, setEmail] = useState("");
  const [step, setStep] = useState("closed");
  const [done, setDone] = useState("");
  const to = email.trim();
  const ok = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to);
  return (
    <ControlRow title="העברת האירוע לחשבון אחר" open={step !== "closed"} testId="transfer-event">
      <p className={c.why}>האירוע, הרשימות והחבילה שלו עוברים לחשבון אחר. מי שמחזיק אותו עכשיו לא יראה אותו יותר — חוץ מהעברה למנהל/ת הנוסף/ת של האירוע: אז מחליפים תפקידים ושניהם נשארים.</p>
      {done && step === "closed" && <p className={c.ok} role="status">{done}</p>}
      {step === "closed" && (
        <div className={c.row}>
          <label className={c.field}>
            <span>המייל של החשבון החדש (צריך להיות רשום)</span>
            <input className={c.input} type="email" dir="ltr" value={email} autoComplete="off"
              onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button type="button" className={s.btn} disabled={!ok} onClick={() => { setDone(""); setStep("confirm"); }}>המשך</button>
        </div>
      )}
      {step === "confirm" && (
        <InlineConfirm title={`להעביר את „${ev.name || "האירוע"}” לחשבון אחר?`}
          before={<bdi dir="ltr">{ev.owner?.email || "—"}</bdi>} after={<bdi dir="ltr">{to}</bdi>}
          confirmLabel="העברה" note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setStep("closed")}
          onConfirm={(note) => rpc("admin_transfer_event", { p_event: ev.id, p_to_email: to, p_note: note })}
          onDone={(res) => {
            setStep("closed");
            setEmail("");
            setDone(`האירוע הועבר ל־${res?.to_email ?? to}${res?.subscriptions_moved ? ", עם החבילה שלו" : ""}.`
              + (res?.roles_swapped ? ` הוחלפו תפקידים: ${ev.owner?.email || "הבעלים הקודם/ת"} נשאר/ה כמנהל/ת נוסף/ת.` : ""));
            onChanged();
          }} />
      )}
    </ControlRow>
  );
}

/**
 * Delete the event (admin_delete_event) — decisions 13b–13c: a customer cannot
 * delete an event with a live package; a cancellation goes through us — we
 * refund, then delete. Into the owner's "אירועים שנמחקו" for 30 days, so it
 * can come back (admin_restore_deleted_event, on the customer's screen). The
 * event's own package ends with the delete (status cancelled, logged) — so it
 * comes back free; the refund of the money is its own step, at the provider.
 */
export function DeleteEventRow({ ev, paid, onChanged }) {
  const [step, setStep] = useState("closed");
  const [done, setDone] = useState("");
  return (
    <ControlRow title="מחיקת האירוע" open={step !== "closed"} testId="delete-event">
      <p className={c.why}>
        האירוע עובר ל„אירועים שנמחקו” של הלקוח ל־30 יום, והקישורים שלו נכבים מיד. משם אפשר להחזיר אותו.
        {paid ? " לאירוע יש חבילה פעילה — הלקוח לא יכול למחוק אותו בעצמו. החבילה של האירוע מבוטלת — ההחזר הכספי בנפרד. אם האירוע יחזור מהמחיקה, הוא יחזור בלי חבילה." : ""}
      </p>
      {done && step === "closed" && <p className={c.ok} role="status">{done}</p>}
      {step === "closed" && !done && (
        <button type="button" className={s.btn} onClick={() => setStep("confirm")}>מחיקה</button>
      )}
      {step === "confirm" && (
        <InlineConfirm title={`למחוק את „${ev.name || "האירוע"}”? הוא יעבור לאירועים שנמחקו של הלקוח, והקישורים שלו ייכבו.`}
          confirmLabel="מחיקה" note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setStep("closed")}
          onConfirm={(note) => rpc("admin_delete_event", { p_event: ev.id, p_note: note })}
          onDone={(res) => {
            setStep("closed");
            setDone(`האירוע נמחק ועבר לאירועים שנמחקו של הלקוח. אפשר להחזיר אותו בתוך 30 יום ממסך הלקוח.${
              res?.packages_cancelled > 0 ? " החבילה של האירוע מבוטלת — ההחזר הכספי בנפרד." : ""}`);
            onChanged();
          }} />
      )}
    </ControlRow>
  );
}

/** The guest list as a file for the customer (admin_event_guests_export → .xlsx). */
export function ExportGuestsRow({ ev }) {
  const [step, setStep] = useState("closed");
  const [done, setDone] = useState("");
  return (
    <ControlRow title="רשימת האורחים לקובץ" open={step !== "closed"} testId="export-guests">
      <p className={c.why}>קובץ אקסל של רשימת האורחים — כדי לשלוח ללקוח. ההורדה נרשמת ביומן.</p>
      {done && step === "closed" && <p className={c.ok} role="status">{done}</p>}
      {step === "closed" ? (
        <button type="button" className={s.btn} onClick={() => { setDone(""); setStep("confirm"); }}>הורדת קובץ</button>
      ) : (
        <InlineConfirm title="להוריד את רשימת האורחים? ההורדה תירשם ביומן." confirmLabel="הורדה"
          note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setStep("closed")}
          onConfirm={async (note) => {
            const data = await rpc("admin_event_guests_export", { p_id: ev.id, p_reason: note });
            await downloadGuestFile({ ...data, event_name: data?.event_name ?? ev.name });
            return data;
          }}
          onDone={(data) => { setStep("closed"); setDone(`הקובץ ירד: ${formatCount(data?.guests?.length ?? 0)} שורות.`); }} />
      )}
    </ControlRow>
  );
}

/**
 * When the cloud last heard from this event (admin_event_sync_status) —
 * read-only. Says what the admin sees here and what may still be only on the
 * customer's phone.
 */
export function SyncStatusSection({ eventId }) {
  const q = useAdminQuery("admin_event_sync_status", { p_id: eventId }, { pollMs: 0 });
  const st = q.data;
  return (
    <section className={s.section} aria-labelledby="sync-h" data-testid="sync-status">
      <div className={s.sectionHead}>
        <h2 id="sync-h" className={s.sectionTitle}>שמירה בענן</h2>
        <button type="button" className={s.btn} onClick={q.reload} disabled={q.refreshing}>{q.refreshing ? "מרעננים…" : "רענון"}</button>
      </div>
      {q.loading ? <p className={s.muted} role="status">טוענים…</p> : !st ? (
        <p className={s.muted} role="alert">{rpcErrorMessage(q.error)}</p>
      ) : (
        <>
          <ul className={s.list}>
            {st.deleted_at && <li><strong>בסל המחזור</strong> מאז <bdi dir="ltr">{formatDateTime(st.deleted_at)}</bdi> — הלקוח לא רואה אותו, והקישורים שלו כבויים.</li>}
            <li>נשמר בענן לאחרונה: <bdi dir="ltr">{formatDateTime(st.cloud_updated_at)}</bdi></li>
            {st.device_updated_at && <li>השינוי האחרון במכשיר של הלקוח (לפי השעון שלו): <bdi dir="ltr">{formatDateTime(st.device_updated_at)}</bdi></li>}
            <li>הלקוח נכנס לאחרונה: {st.owner_last_sign_in ? <bdi dir="ltr">{formatDateTime(st.owner_last_sign_in)}</bdi> : "לא ידוע"}</li>
            <li>בענן: {formatCount(st.guest_rows)} שורות אורחים · {formatCount(st.table_rows)} שולחנות · גרסה {formatCount(st.version)} · <bdi dir="ltr">{formatBytes(st.payload_bytes)}</bdi></li>
            <li>אישורי הגעה שעוד לא נכנסו לרשימה אצל הלקוח: {formatCount(st.rsvp_not_applied ?? 0)}{st.rsvp_last_at ? <> · האחרון: <bdi dir="ltr">{formatDateTime(st.rsvp_last_at)}</bdi></> : null}</li>
          </ul>
          <p className={s.muted}>
            מה שהלקוח רואה ולא מופיע כאן — עוד לא נשמר בענן ונמצא רק במכשיר שלו. מבקשים ממנו לפתוח את האפליקציה עם אינטרנט ולחכות רגע.
            שינויים שהמכשיר ניסה לשמור ונכשלו לא נרשמים בשרת. <Link to="/admin/guide#support" className={s.sectionMore}>איך מטפלים בפנייה</Link>
          </p>
        </>
      )}
    </section>
  );
}
