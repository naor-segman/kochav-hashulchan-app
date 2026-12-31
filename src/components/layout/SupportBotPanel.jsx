import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import styles from "./SupportBotPanel.module.css";
import bot from "../ui/BotChat.module.css";
import { BotWindow, BotInput, BotTyping } from "../ui/BotChat.jsx";
import { backToInput } from "../ui/backToInput.js";
import { readAssistantHistory, writeAssistantHistory, recentTurns, HISTORY_EVENT } from "../../utils/assistantHistory.js";
import { supabase } from "../../lib/supabase.js";
import { askSupportBot, handoffMessage, BOT_NAME, MAX_INPUT } from "../../utils/supportBotClient.js";
import { submitProblemReport } from "../../utils/feedbackReport.js";

/**
 * The conversation with the bot inside the app — the support assistant, stage
 * 1 (WORKPLAN 195, owner's decisions 16c/16d, 30.12). Opened by the floating
 * character (HelpBuddy, 31.12), with what was said before.
 *
 * It answers from the app's own guide (the support-bot function). What it
 * does not know — or a customer who asks for a person — ends in "להעביר
 * לצוות": the conversation goes as a problem report (report-problem →
 * plansupport@ and the panel's "תקלות ופניות"), with the event and the screen,
 * the same way "פנייה לתמיכה" does. Nothing is kept on our side otherwise;
 * the conversation is kept on this device (assistantHistory.js) and only its
 * last few turns go with a new question.
 */

const GREETING = `היי, כאן ${BOT_NAME} :) איך אוכל לעזור? אפשר לשאול אותי איך עושים כל דבר באתר.`;
const QUICK = ["איך מוסיפים אורחים מאקסל?", "איך עובדת ההושבה?", "איך שולחים הזמנות?"];
const FALLBACK = "כרגע לא נוכל לענות כאן. אפשר להעביר את השאלה לצוות, ונחזור אליכם.";
const CAPPED = "הגעתם למספר השאלות להיום. אפשר להעביר את השיחה לצוות, ונחזור אליכם.";
// Round 3 (owner 30.12): the assistant is for accounts with a paid package and
// those we opened it for. The menu hides it for anyone else; this is said only
// when access ended while the panel was open (the server's no_access).
const NO_ACCESS = "העוזר פתוח לחשבונות עם חבילה בתשלום. אפשר לכתוב לנו בפנייה לתמיכה, ונחזור אליכם.";

const turn = (role, text, more) => ({ role, text, at: Date.now(), ...more });

/**
 * @param {{ mode: "open"|"mini", onMode: (m: "open"|"mini") => void, takeFocus?: boolean, userId: string|null, onTour?: (() => void)|null, screen?: string, support: {eventId: string|null, eventName: string, from: string}, onClose: () => void }} p
 */
export default function SupportBotPanel({ mode = "open", onMode, takeFocus = true, userId = null, screen = "", support, onTour = null, onClose }) {
  const id = useId();
  const logRef = useRef(null);
  const inputRef = useRef(null);
  // [{ role, text, local?, offer? }] — `local` turns (a question that got no
  // answer, and our fallback) never go to the server, so the conversation it
  // sees still alternates; `offer` shows "להעביר לצוות" under an answer.
  const [chat, setChatState] = useState(() => readAssistantHistory(userId));
  const setChat = (next) => { setChatState(next); writeAssistantHistory(userId, next); };
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [capped, setCapped] = useState(false);
  const [noAccess, setNoAccess] = useState(false);
  const [handoff, setHandoff] = useState(null);   // null | "confirm" | "sending" | "sent" | "failed"
  const [note, setNote] = useState("");

  const asked = chat.filter(m => m.role === "user").length;
  const done = capped || noAccess;

  // Going from the event list into an event builds the app's frame anew, and
  // this window with it. An answer that was on its way then lands in the
  // history, written by the window that asked: read it from there.
  useEffect(() => {
    const again = () => setChatState(readAssistantHistory(userId));
    window.addEventListener(HISTORY_EVENT, again);
    return () => window.removeEventListener(HISTORY_EVENT, again);
  }, [userId]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat, busy, handoff, mode]);

  const ask = async (raw) => {
    const text = String(raw ?? "").trim().slice(0, MAX_INPUT);
    if (!text || busy || done) return;
    const next = [...chat, turn("user", text)];
    setChat(next);
    setDraft("");
    setBusy(true);
    const messages = recentTurns(next);
    const res = await askSupportBot(supabase, { messages, screen });
    setBusy(false);
    if (res.ok) {
      setChat([...next, turn("assistant", res.answer, { offer: res.handoff })]);
    } else if (res.noAccess) {
      setNoAccess(true);
      const turns = next.map((m, i) => i === next.length - 1 ? { ...m, local: true } : m);
      setChat([...turns, turn("assistant", NO_ACCESS, { local: true })]);
    } else {
      if (res.capped) setCapped(true);
      const turns = next.map((m, i) => i === next.length - 1 ? { ...m, local: true } : m);
      setChat([...turns, turn("assistant", res.capped ? CAPPED : FALLBACK, { local: true, offer: true })]);
    }
    backToInput(inputRef);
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

  return (
    <BotWindow mode={mode} onMode={onMode} onClose={onClose} takeFocus={takeFocus} labelId={`${id}-t`} inputRef={inputRef}
               last={[...chat].reverse().find(m => m.role === "assistant")?.text} busy={busy} testId="support-bot">
        <nav className={styles.ways} aria-label="עוד דרכים לקבל עזרה">
          <Link to="/feedback" state={support} className={styles.way} onClick={onClose}>פנייה לתמיכה</Link>
          <Link to="/help" className={styles.way} onClick={onClose}>מדריך שימוש</Link>
          {onTour && <button type="button" className={styles.way} onClick={onTour}>סיור במסך</button>}
        </nav>

        <ol ref={logRef} className={bot.log} role="log" aria-live="polite" aria-relevant="additions">
          <li className={bot.them}><span className="sr-only">{BOT_NAME}: </span>{GREETING}</li>
          {chat.map((m, i) => (
            <li key={i} className={m.role === "user" ? bot.me : bot.them}>
              <span className="sr-only">{m.role === "user" ? "אתם: " : `${BOT_NAME}: `}</span>
              {m.text}
              {m.offer && i === chat.length - 1 && !handoff && (
                <button type="button" className={styles.handoff} onClick={() => setHandoff("confirm")}>להעביר לצוות</button>
              )}
            </li>
          ))}
          {busy && <BotTyping />}
        </ol>

        {!asked && !done && !handoff && (
          <div className={bot.quicks}>
            {QUICK.map(q => <button key={q} type="button" className={bot.quick} onClick={() => ask(q)} disabled={busy}>{q}</button>)}
          </div>
        )}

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
          <p className={styles.doneNote}>{CAPPED}</p>
        ) : (
          <BotInput inputRef={inputRef} value={draft} onChange={setDraft} onSend={ask} maxLength={MAX_INPUT} busy={busy} />
        )}

        <div className={`${bot.fine} ${styles.foot}`}>
          <span>{BOT_NAME} היא עוזרת דיגיטלית.</span>
          {!handoff && !noAccess && asked > 0 && !chat.at(-1)?.offer && <button type="button" onClick={() => setHandoff("confirm")}>להעביר את השיחה לצוות</button>}
          {!handoff && !noAccess && asked > 0 && <button type="button" onClick={() => { setChat([]); inputRef.current?.focus(); }} disabled={busy}>שיחה חדשה</button>}
        </div>
    </BotWindow>
  );
}
