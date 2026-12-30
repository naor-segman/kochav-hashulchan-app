import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import styles from "./SupportBotPanel.module.css";
import { supabase } from "../../lib/supabase.js";
import { askSupportBot, handoffMessage, MAX_TURNS, MAX_INPUT } from "../../utils/supportBotClient.js";
import { submitProblemReport } from "../../utils/feedbackReport.js";

/**
 * "שאלו את העוזר" — the support assistant, stage 1 on the site (WORKPLAN 195,
 * owner's decisions 16c/16d, 30.12). Opened from the top bar's "?" menu.
 *
 * It answers from the app's own guide (the support-bot function). What it
 * does not know — or a customer who asks for a person — ends in "להעביר
 * לצוות": the conversation goes as a problem report (report-problem →
 * plansupport@ and the panel's "תקלות ופניות"), with the event and the screen,
 * the same way "פנייה לתמיכה" does. Nothing is kept on our side otherwise;
 * the conversation lives in this panel and ends when it closes.
 */

const GREETING = "היי! במה נוכל לעזור? אפשר לשאול איך עושים משהו באפליקציה — למשל איך מוסיפים אורחים מאקסל.";
const FALLBACK = "כרגע לא נוכל לענות כאן. אפשר להעביר את השאלה לצוות, ונחזור אליכם.";
const CAPPED = "הגעתם למספר השאלות להיום. אפשר להעביר את השיחה לצוות, ונחזור אליכם.";
// Round 3 (owner 30.12): the assistant is for accounts with a paid package and
// those we opened it for. The menu hides it for anyone else; this is said only
// when access ended while the panel was open (the server's no_access).
const NO_ACCESS = "העוזר פתוח לחשבונות עם חבילה בתשלום. אפשר לכתוב לנו בפנייה לתמיכה, ונחזור אליכם.";

/**
 * @param {{ screen?: string, support: {eventId: string|null, eventName: string, from: string}, onClose: () => void }} p
 */
export default function SupportBotPanel({ screen = "", support, onClose }) {
  const id = useId();
  const dialogRef = useRef(null);
  const logRef = useRef(null);
  const inputRef = useRef(null);
  // [{ role, text, local?, offer? }] — `local` turns (a question that got no
  // answer, and our fallback) never go to the server, so the conversation it
  // sees still alternates; `offer` shows "להעביר לצוות" under an answer.
  const [chat, setChat] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [capped, setCapped] = useState(false);
  const [noAccess, setNoAccess] = useState(false);
  const [handoff, setHandoff] = useState(null);   // null | "confirm" | "sending" | "sent" | "failed"
  const [note, setNote] = useState("");

  const asked = chat.filter(m => m.role === "user").length;
  const done = capped || noAccess || asked >= MAX_TURNS;

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat, busy, handoff]);

  const ask = async (raw) => {
    const text = String(raw ?? "").trim().slice(0, MAX_INPUT);
    if (!text || busy || done) return;
    const next = [...chat, { role: "user", text }];
    setChat(next);
    setDraft("");
    setBusy(true);
    const messages = next.filter(m => !m.local).map(({ role, text: t }) => ({ role, text: t }));
    const res = await askSupportBot(supabase, { messages, screen });
    setBusy(false);
    if (res.ok) {
      setChat([...next, { role: "assistant", text: res.answer, offer: res.handoff }]);
    } else if (res.noAccess) {
      setNoAccess(true);
      const turns = next.map((m, i) => i === next.length - 1 ? { ...m, local: true } : m);
      setChat([...turns, { role: "assistant", text: NO_ACCESS, local: true }]);
    } else {
      if (res.capped) setCapped(true);
      const turns = next.map((m, i) => i === next.length - 1 ? { ...m, local: true } : m);
      setChat([...turns, { role: "assistant", text: res.capped ? CAPPED : FALLBACK, local: true, offer: true }]);
    }
    inputRef.current?.focus();
  };

  const sendToTeam = async () => {
    setHandoff("sending");
    const r = await submitProblemReport({
      kind: "other",
      message: handoffMessage(chat.filter(m => m.text), note),
      eventId: support?.eventId,
      from: support?.from,
    });
    setHandoff(r.ok ? "sent" : "failed");
  };

  const onClick = (e) => { if (e.target === dialogRef.current) dialogRef.current?.close?.(); };

  return (
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby={`${id}-t`}
            onClose={onClose} onClick={onClick} data-testid="support-bot">
      <div className={styles.sheet}>
        <div className={styles.head}>
          <h2 id={`${id}-t`} className={styles.title}>שאלו את העוזר</h2>
          <button type="button" className={styles.close} onClick={() => dialogRef.current?.close?.()} aria-label="סגירה">✕</button>
        </div>
        <p className={styles.lead}>עוזר אוטומטי שעונה מתוך מדריך השימוש. מה שלא נדע — נעביר לצוות.</p>

        <ol ref={logRef} className={styles.log} role="log" aria-live="polite" aria-relevant="additions">
          <li className={styles.them}><span className="sr-only">העוזר: </span>{GREETING}</li>
          {chat.map((m, i) => (
            <li key={i} className={m.role === "user" ? styles.me : styles.them}>
              <span className="sr-only">{m.role === "user" ? "אתם: " : "העוזר: "}</span>
              {m.text}
              {m.offer && !handoff && (
                <button type="button" className={styles.handoff} onClick={() => setHandoff("confirm")}>להעביר לצוות</button>
              )}
            </li>
          ))}
          {busy && <li className={`${styles.them} ${styles.typing}`}><span className="sr-only">כותבים תשובה</span><span aria-hidden="true">…</span></li>}
        </ol>

        {handoff === "confirm" || handoff === "sending" ? (
          <div className={styles.box} data-testid="handoff-confirm">
            <p className={styles.boxText}>
              נשלח לצוות את השיחה הזו{support?.eventName ? <> ואת האירוע (<bdi>{support.eventName}</bdi>)</> : null}, ונחזור אליכם למייל של החשבון.
            </p>
            <label className={styles.label} htmlFor={`${id}-note`}>רוצים להוסיף משהו? (לא חובה)</label>
            <textarea id={`${id}-note`} className={styles.note} value={note} maxLength={500}
                      onChange={e => setNote(e.target.value)} />
            <div className={styles.row}>
              <button type="button" className={styles.primary} onClick={sendToTeam} disabled={handoff === "sending"}>
                {handoff === "sending" ? "שולחים…" : "שליחה לצוות"}
              </button>
              <button type="button" className={styles.secondary} onClick={() => setHandoff(null)} disabled={handoff === "sending"}>ביטול</button>
            </div>
          </div>
        ) : handoff === "sent" ? (
          <p className={styles.ok} role="status">שלחנו לצוות. נחזור אליכם בהקדם — למייל של החשבון.</p>
        ) : handoff === "failed" ? (
          <p className={styles.bad} role="alert">
            לא הצלחנו לשלוח. אפשר לנסות שוב, או לכתוב לנו ב<Link to="/feedback" state={support} className={styles.link}>פנייה לתמיכה</Link>.
            {" "}<button type="button" className={styles.again} onClick={() => setHandoff("confirm")}>לנסות שוב</button>
          </p>
        ) : noAccess ? (
          <p className={styles.doneNote} data-testid="support-bot-no-access">
            <Link to="/feedback" state={support} className={styles.link}>פנייה לתמיכה</Link>
          </p>
        ) : done ? (
          <p className={styles.doneNote}>{capped ? CAPPED : "לעוד שאלות — אפשר להעביר את השיחה לצוות."}</p>
        ) : (
          <form className={styles.ask} onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
            <input ref={inputRef} className={styles.input} value={draft} onChange={e => setDraft(e.target.value)}
                   maxLength={MAX_INPUT} aria-label="השאלה שלכם" placeholder="כתבו כאן את השאלה"
                   enterKeyHint="send" autoComplete="off" />
            <button type="submit" className={styles.send} disabled={busy || !draft.trim()}>שליחה</button>
          </form>
        )}

        {!handoff && !noAccess && asked > 0 && !chat.some(m => m.offer) && (
          <button type="button" className={styles.quiet} onClick={() => setHandoff("confirm")}>מעדיפים שהצוות יענה? להעביר לצוות</button>
        )}
      </div>
    </dialog>
  );
}
