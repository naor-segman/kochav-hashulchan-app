import { useEffect, useId, useRef, useState } from "react";
import styles from "./HelpChoose.module.css";
import { COMPANY } from "../../data/company.js";
import Icon from "../ui/Icon.jsx";
import { helpMessage } from "../../utils/helpMessage.js";
import { askAdvisor, newConversationId, BOT_NAME, MAX_TURNS, MAX_INPUT } from "../../utils/packageAdvisorClient.js";
import { submitLead } from "../../utils/leadClient.js";

/**
 * "צריכים עזרה בבחירת החבילה?" — 181. A band under the package cards; the
 * button opens a chat with the package bot, and nothing else.
 *
 * Owner, 31.12, looking at it as a first-time visitor: with two fields on top
 * and a big "send" at the bottom it read as a form to fill in, and nobody saw
 * a bot. So the fields are gone — the bot asks about the event itself — and it
 * says its name and that it is a bot. (Until then it was deliberately not
 * labelled at all, WORKPLAN 164; "AI" is still not written.)
 *
 * WhatsApp is the human path, always there, as a link. Nothing is stored on
 * our side; the server keeps hashed counters only. When the chat cannot
 * answer — not deployed, a ceiling, the model down — it says so and hands the
 * question over to WhatsApp.
 *
 * 195 (owner's decision 17, 30.12): once the chat hands over, it also offers
 * "רוצים שנחזור אליכם?" — a phone and a consent box, OUTSIDE the chat (the
 * model still never asks for a personal detail, and the phone never reaches
 * it). Sent, it is a lead (submit-lead → the panel's "לידים" + plan@), with
 * this conversation attached.
 */

const GREETING = [
  `היי, אני ${BOT_NAME}, הבוט של ${COMPANY.name}.`,
  "כדי שאוכל לעזור לכם לבחור חבילה, ספרו לי קצת על האירוע: מה חוגגים, וכמה אורחים בערך?",
];
const QUICK = ["מה ההבדל בין החבילות?", "כמה זה עולה?", "מה מקבלים בחינם?"];
const FALLBACK = "כרגע אין לי אפשרות לענות כאן. כתבו לנו בוואטסאפ — השאלה כבר כתובה שם, ונחזור אליכם.";
const CAPPED = "לשאלות נוספות כתבו לנו בוואטסאפ — נשמח להמשיך שם.";
const HANDOFF = "כתבו לנו בוואטסאפ ←";
const TRANSCRIPT_MAX = 3000;

/** The conversation for the lead, newest turns kept. */
function transcriptOf(chat) {
  const lines = chat.map(m => `${m.role === "user" ? "אתם" : BOT_NAME}: ${m.text}`);
  while (lines.length > 1 && lines.join("\n").length > TRANSCRIPT_MAX) lines.shift();
  return lines.join("\n").slice(-TRANSCRIPT_MAX);
}

const waUrl = (question) =>
  `https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent(helpMessage({ question }))}`;

export default function HelpChoose() {
  const id = useId();
  const dialogRef = useRef(null);
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const sessionRef = useRef(null);
  // [{ role: "user"|"assistant", text, local?, wa?: question }] — `local`
  // turns (a question that got no answer, and our fallback) never go to the
  // server, so the conversation it sees still alternates.
  const [chat, setChat] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [capped, setCapped] = useState(false);
  // "רוצים שנחזור אליכם?" — null | "open" | "sending" | "sent" | a failure reason
  const [callback, setCallback] = useState(null);
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const handedOver = chat.some(m => m.role === "assistant" && m.wa);

  const asked = chat.filter(m => m.role === "user").length;
  const done = capped || asked >= MAX_TURNS;
  const unanswered = [...chat].reverse().find(m => m.role === "user" && m.local)?.text ?? "";

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat, busy]);

  const open = () => {
    const d = dialogRef.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  };
  const close = () => dialogRef.current?.close?.();

  const ask = async (raw) => {
    const text = String(raw ?? "").trim().slice(0, MAX_INPUT);
    if (!text || busy || done) return;
    if (!sessionRef.current) sessionRef.current = newConversationId();
    const next = [...chat, { role: "user", text }];
    setChat(next);
    setDraft("");
    setBusy(true);
    const messages = next.filter(m => !m.local).map(({ role, text: t }) => ({ role, text: t }));
    // Loaded on the first question only; a failed load (offline) is just
    // another way to land on WhatsApp.
    const client = await import("../../lib/supabase.js").then(m => m.supabase, () => null);
    const res = await askAdvisor(client, { session: sessionRef.current, messages, context: {} });
    setBusy(false);
    if (res.ok) {
      setChat([...next, { role: "assistant", text: res.answer, wa: res.handoff ? text : null }]);
    } else {
      if (res.capped) setCapped(true);
      const turns = next.map((m, i) => i === next.length - 1 ? { ...m, local: true } : m);
      setChat([...turns, { role: "assistant", text: res.capped ? CAPPED : FALLBACK, local: true, wa: text }]);
    }
    inputRef.current?.focus();
  };

  const onAsk = (e) => { e.preventDefault(); ask(draft); };

  const sendCallback = async (e) => {
    e.preventDefault();
    if (!consent || !phone.trim() || callback === "sending") return;
    setCallback("sending");
    const lastQuestion = [...chat].reverse().find(m => m.role === "user")?.text ?? "";
    const r = await submitLead({
      source: "bot", contact: phone, message: lastQuestion, consent: true,
      context: { transcript: transcriptOf(chat) },
    });
    setCallback(r.ok ? "sent" : r.reason);
  };

  return (
    <>
      <div className={styles.band}>
        <div className={styles.text}>
          <h2 className={styles.title}>צריכים עזרה בבחירת החבילה?</h2>
          <p className={styles.sub}>ספרו ל{BOT_NAME}, הבוט שלנו, בכמה מילים על האירוע — ותקבלו המלצה על חבילה.</p>
        </div>
        <button type="button" className={styles.open} onClick={open}>לשיחה עם {BOT_NAME} ←</button>
      </div>

      <dialog ref={dialogRef} className={styles.dialog} aria-labelledby={`${id}-t`}
              onClick={e => { if (e.target === dialogRef.current) close(); }}>
        <div className={styles.sheet}>
          <div className={styles.head}>
            <span className={styles.avatar} aria-hidden="true"><Icon name="chat" size={20} /></span>
            <div className={styles.who}>
              <h2 id={`${id}-t`} className={styles.sheetTitle}>{BOT_NAME}</h2>
              <p className={styles.role}>הבוט של <bdi>{COMPANY.name}</bdi></p>
            </div>
            <button type="button" className={styles.close} onClick={close} aria-label="סגירה">✕</button>
          </div>

          <ol ref={logRef} className={styles.log} role="log" aria-live="polite" aria-relevant="additions" aria-label="השיחה">
            {GREETING.map((t) => <li key={t} className={styles.them}><span className="sr-only">{BOT_NAME}: </span>{t}</li>)}
            {chat.map((m, i) => (
              <li key={i} className={m.role === "user" ? styles.me : styles.them}>
                <span className="sr-only">{m.role === "user" ? "אתם: " : `${BOT_NAME}: `}</span>
                {m.text}
                {m.wa && (
                  <a className={styles.waLink} href={waUrl(m.wa)} target="_blank" rel="noopener noreferrer">{HANDOFF}</a>
                )}
              </li>
            ))}
            {busy && <li className={`${styles.them} ${styles.typing}`}><span className="sr-only">כותבים תשובה</span><span aria-hidden="true">…</span></li>}
          </ol>

          {!done && asked === 0 && (
            <div className={styles.quicks}>
              {QUICK.map(q => <button key={q} type="button" className={styles.quick} onClick={() => ask(q)} disabled={busy}>{q}</button>)}
            </div>
          )}

          {handedOver && callback === null && (
            <button type="button" className={`${styles.quick} ${styles.back}`} onClick={() => setCallback("open")}>רוצים שנחזור אליכם בטלפון?</button>
          )}
          {handedOver && callback !== null && callback !== "sent" && (
            <form className={styles.callback} onSubmit={sendCallback} data-testid="callback-form">
              <label className={styles.field}>
                <span className={styles.label}>מספר טלפון</span>
                <input className={styles.input} value={phone} onChange={e => setPhone(e.target.value)}
                       type="tel" inputMode="tel" dir="ltr" autoComplete="tel" maxLength={20} placeholder="050-0000000" />
              </label>
              <label className={styles.consent}>
                <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
                <span>מאשרים שתחזרו אלינו למספר הזה בעניין האירוע. נשמור גם את השיחה כאן, כדי לדעת על מה לדבר.</span>
              </label>
              {callback !== "open" && callback !== "sending" && (
                <p className={styles.bad} role="alert">
                  {callback === "invalid" ? "המספר לא נראה תקין — בדקו אותו ונסו שוב." : "לא הצלחנו לשמור את הבקשה. אפשר לנסות שוב או לכתוב לנו בוואטסאפ."}
                </p>
              )}
              <button type="submit" className={styles.askBtn} disabled={!consent || !phone.trim() || callback === "sending"}>
                {callback === "sending" ? "שולחים…" : "שנחזור אליכם"}
              </button>
            </form>
          )}
          {callback === "sent" && <p className={styles.doneNote} role="status">תודה! נחזור אליכם בהקדם.</p>}

          {done ? (
            <p className={styles.doneNote}>{capped ? CAPPED : "לעוד שאלות — כתבו לנו בוואטסאפ, נשמח לעזור."}</p>
          ) : (
            <form className={styles.ask} onSubmit={onAsk}>
              <input ref={inputRef} className={styles.input} value={draft} onChange={e => setDraft(e.target.value)}
                     maxLength={MAX_INPUT} aria-label="ההודעה שלכם" placeholder="כתבו הודעה…"
                     enterKeyHint="send" autoComplete="off" />
              <button type="submit" className={styles.askBtn} disabled={busy || !draft.trim()}>שליחה</button>
            </form>
          )}
          {draft.length >= MAX_INPUT - 60 && !done && (
            <p className={styles.count} aria-live="polite">{draft.length} מתוך {MAX_INPUT} תווים</p>
          )}
          <a className={styles.person} href={waUrl(unanswered)} target="_blank" rel="noopener noreferrer">מעדיפים לדבר עם אדם? כתבו לנו בוואטסאפ</a>
        </div>
      </dialog>
    </>
  );
}
