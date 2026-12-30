import { useEffect, useId, useRef, useState } from "react";
import styles from "./HelpChoose.module.css";
import { COMPANY } from "../../data/company.js";
import { EVENT_TYPES } from "../../data/constants.js";
import { RECORD_EXPLAINED } from "../../data/advisorFacts.js";
import { helpMessage } from "../../utils/helpMessage.js";
import { askAdvisor, newConversationId, MAX_TURNS, MAX_INPUT } from "../../utils/packageAdvisorClient.js";
import { submitLead } from "../../utils/leadClient.js";

/**
 * "צריכים עזרה בבחירת החבילה?" — 181. A band under the package cards; the
 * button opens a window with the two optional fields (owner, 8.12), a short
 * chat that answers questions about the packages (181 part 2, owner 13.12),
 * and WhatsApp — the human path, always there.
 *
 * The chat is NOT labelled AI (owner's rule, WORKPLAN 164: where people look
 * for a human touch). Nothing is stored on our side; the server keeps hashed
 * counters only. When the chat cannot answer — not deployed, a ceiling, the
 * model down — it says so and hands the question over to WhatsApp.
 *
 * 195 (owner's decision 17, 30.12): once the chat hands over, it also offers
 * "רוצים שנחזור אליכם?" — a phone and a consent box, OUTSIDE the chat (the
 * model still never asks for a personal detail, and the phone never reaches
 * it). Sent, it is a lead (submit-lead → the panel's "לידים" + plan@), with
 * this conversation attached.
 */

const GREETING = "היי! ספרו לנו על האירוע או שאלו כל שאלה על החבילות — ונעזור לבחור.";
const QUICK = "איזו חבילה מתאימה לנו?";
const FALLBACK = "כרגע לא נוכל לענות כאן. כתבו לנו בוואטסאפ — השאלה כבר כתובה שם, ונחזור אליכם.";
const CAPPED = "לשאלות נוספות כתבו לנו בוואטסאפ — נשמח להמשיך שם.";
const HANDOFF = "כתבו לנו בוואטסאפ ←";
const TRANSCRIPT_MAX = 3000;

/** The conversation for the lead, newest turns kept. */
function transcriptOf(chat) {
  const lines = chat.map(m => `${m.role === "user" ? "אתם" : "אנחנו"}: ${m.text}`);
  while (lines.length > 1 && lines.join("\n").length > TRANSCRIPT_MAX) lines.shift();
  return lines.join("\n").slice(-TRANSCRIPT_MAX);
}

const waUrl = (form, question) =>
  `https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent(helpMessage({ ...form, question }))}`;

export default function HelpChoose() {
  const id = useId();
  const dialogRef = useRef(null);
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const sessionRef = useRef(null);
  const [form, setForm] = useState({ type: "", records: "" });
  const [whatIs, setWhatIs] = useState(false);
  // [{ role: "user"|"assistant", text, local?, wa?: question }] — `local`
  // turns (a question that got no answer, and our fallback) never go to the
  // server, so the conversation it sees still alternates.
  const [chat, setChat] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [capped, setCapped] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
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

  // Nothing is required (owner, 8.12): WhatsApp brings the name and number.
  const send = (e) => {
    e.preventDefault();
    window.open(waUrl(form, unanswered), "_blank", "noopener");
    close();
  };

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
    const res = await askAdvisor(client, { session: sessionRef.current, messages, context: form });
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
      context: { type: form.type, records: form.records, transcript: transcriptOf(chat) },
    });
    setCallback(r.ok ? "sent" : r.reason);
  };

  return (
    <>
      <div className={styles.band}>
        <div className={styles.text}>
          <h2 className={styles.title}>צריכים עזרה בבחירת החבילה?</h2>
          <p className={styles.sub}>ספרו לנו בכמה מילים על האירוע, ונמליץ על החבילה שמתאימה לכם.</p>
        </div>
        <button type="button" className={styles.open} onClick={open}>לעזרה בבחירה ←</button>
      </div>

      <dialog ref={dialogRef} className={styles.dialog} aria-labelledby={`${id}-t`}
              onClick={e => { if (e.target === dialogRef.current) close(); }}>
        <div className={styles.sheet}>
          <div className={styles.head}>
            <h2 id={`${id}-t`} className={styles.sheetTitle}>בואו נדבר על האירוע</h2>
            <button type="button" className={styles.close} onClick={close} aria-label="סגירה">✕</button>
          </div>
          <p className={styles.lead}>שני פרטים קטנים, לא חובה — ושאלו כאן, או כתבו לנו בוואטסאפ.</p>

          {/* The WhatsApp form: the two fields, and its button at the bottom
              (form attribute). The fields are the chat's context too. */}
          <form id={`${id}-wa`} className={styles.fields} onSubmit={send} noValidate>
            <label className={styles.field}>
              <span className={styles.label}>סוג האירוע</span>
              <select className={styles.input} value={form.type} onChange={set("type")}>
                <option value="">בחרו…</option>
                {EVENT_TYPES.map(t => <option key={t}>{t}</option>)}
              </select>
            </label>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${id}-n`}>כמה רשומות, בערך</label>
              <input id={`${id}-n`} className={styles.input} value={form.records} onChange={set("records")}
                     inputMode="numeric" placeholder="300" />
              {/* Owner, 8.12: "אנשים נורמליים מדברים באורחים ולא ברשומות". */}
              <button type="button" className={styles.what} aria-expanded={whatIs}
                      aria-controls={`${id}-w`} onClick={() => setWhatIs(v => !v)}>
                מה זה רשומה?
              </button>
              <p id={`${id}-w`} className={styles.whatText} hidden={!whatIs}>{RECORD_EXPLAINED}</p>
            </div>
          </form>

          <section className={styles.chat} aria-labelledby={`${id}-c`}>
            <h3 id={`${id}-c`} className={styles.chatTitle}>שאלו אותנו</h3>
            <ol ref={logRef} className={styles.log} role="log" aria-live="polite" aria-relevant="additions">
              <li className={styles.them}><span className="sr-only">אנחנו: </span>{GREETING}</li>
              {chat.map((m, i) => (
                <li key={i} className={m.role === "user" ? styles.me : styles.them}>
                  <span className="sr-only">{m.role === "user" ? "אתם: " : "אנחנו: "}</span>
                  {m.text}
                  {m.wa && (
                    <a className={styles.waLink} href={waUrl(form, m.wa)} target="_blank" rel="noopener noreferrer">{HANDOFF}</a>
                  )}
                </li>
              ))}
              {busy && <li className={`${styles.them} ${styles.typing}`}><span className="sr-only">כותבים תשובה</span><span aria-hidden="true">…</span></li>}
            </ol>

            {!done && asked === 0 && (
              <button type="button" className={styles.quick} onClick={() => ask(QUICK)} disabled={busy}>{QUICK}</button>
            )}
            {done ? (
              <p className={styles.doneNote}>{capped ? CAPPED : "לעוד שאלות — כתבו לנו בוואטסאפ, נשמח לעזור."}</p>
            ) : (
              <form className={styles.ask} onSubmit={onAsk}>
                <input ref={inputRef} className={styles.input} value={draft} onChange={e => setDraft(e.target.value)}
                       maxLength={MAX_INPUT} aria-label="השאלה שלכם" placeholder="למשל: מה ההבדל בין החבילות?"
                       enterKeyHint="send" autoComplete="off" />
                <button type="submit" className={styles.askBtn} disabled={busy || !draft.trim()}>שליחה</button>
              </form>
            )}
            {draft.length >= MAX_INPUT - 60 && !done && (
              <p className={styles.count} aria-live="polite">{draft.length} מתוך {MAX_INPUT} תווים</p>
            )}
          </section>

          {handedOver && callback === null && (
            <button type="button" className={styles.quick} onClick={() => setCallback("open")}>רוצים שנחזור אליכם בטלפון?</button>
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

          <p className={styles.or}>מעדיפים לדבר איתנו ישירות?</p>
          <button type="submit" form={`${id}-wa`} className={styles.send}>שליחה בוואטסאפ ←</button>
        </div>
      </dialog>
    </>
  );
}
