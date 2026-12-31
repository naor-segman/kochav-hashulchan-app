import { useCallback, useEffect, useId, useRef, useState } from "react";
import styles from "./HelpChoose.module.css";
import { COMPANY } from "../../data/company.js";
import bot from "../ui/BotChat.module.css";
import BotButton from "../ui/BotButton.jsx";
import { BotWindow, BotInput, BotTyping } from "../ui/BotChat.jsx";
import { backToInput } from "../ui/backToInput.js";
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
 * says its name and that it is not a person — מיקה, in the window the two bots
 * share (ui/BotChat, the look he picked the same day). (Until then it was deliberately not
 * labelled at all, WORKPLAN 164; "AI" is still not written. "היא בוט" was, for
 * a day: "משפט על הפנים", so "עוזרת דיגיטלית" — asked, she says she is a bot.)
 *
 * The same day: her character also floats over the page, as in the app ("להציף
 * גם שם"), so the chat is a press away from the first screen and not only down
 * at the packages. It opens THIS window — one conversation, two ways in.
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
  `היי, כאן ${BOT_NAME} :)`,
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
  const faceRef = useRef(null);
  const bandRef = useRef(null);
  const openedBy = useRef(null);
  const [mode, setMode] = useState(null);   // null | "open" | "mini" (BotWindow)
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
  }, [chat, busy, mode]);

  const open = (from) => { openedBy.current = from; setMode("open"); };
  const close = useCallback(() => setMode(null), []);
  // Back to whichever of the two opened it, once it is drawn again.
  useEffect(() => { if (mode === null && openedBy.current) { openedBy.current.current?.focus(); openedBy.current = null; } }, [mode]);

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
    backToInput(inputRef);
  };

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
          <p className={styles.sub}>ספרו ל{BOT_NAME}, העוזרת שלנו, בכמה מילים על האירוע — והיא תמליץ על חבילה.</p>
        </div>
        <button type="button" ref={bandRef} className={styles.open} onClick={() => open(bandRef)}>לשיחה עם {BOT_NAME} ←</button>
      </div>

      <div className={styles.float} data-bot-float hidden={mode !== null}>
        <BotButton ref={faceRef} tag="דברו איתי" onClick={() => open(faceRef)} aria-haspopup="dialog" aria-label={`דברו איתי — שיחה עם ${BOT_NAME}`} />
      </div>

      <BotWindow mode={mode} onMode={setMode} onClose={close} labelId={`${id}-t`} inputRef={inputRef}
                 last={[...chat].reverse().find(m => m.role === "assistant")?.text} busy={busy}>

          <ol ref={logRef} className={bot.log} role="log" aria-live="polite" aria-relevant="additions" aria-label="השיחה">
            {GREETING.map((t) => <li key={t} className={bot.them}><span className="sr-only">{BOT_NAME}: </span>{t}</li>)}
            {chat.map((m, i) => (
              <li key={i} className={m.role === "user" ? bot.me : bot.them}>
                <span className="sr-only">{m.role === "user" ? "אתם: " : `${BOT_NAME}: `}</span>
                {m.text}
                {m.wa && (
                  <a className={styles.waLink} href={waUrl(m.wa)} target="_blank" rel="noopener noreferrer">{HANDOFF}</a>
                )}
              </li>
            ))}
            {busy && <BotTyping />}
          </ol>

          {!done && asked === 0 && (
            <div className={bot.quicks}>
              {QUICK.map(q => <button key={q} type="button" className={bot.quick} onClick={() => ask(q)} disabled={busy}>{q}</button>)}
            </div>
          )}

          {handedOver && callback === null && (
            <button type="button" className={`${bot.quick} ${styles.back}`} onClick={() => setCallback("open")}>רוצים שנחזור אליכם בטלפון?</button>
          )}
          {handedOver && callback !== null && callback !== "sent" && (
            <form className={styles.callback} onSubmit={sendCallback} data-testid="callback-form">
              <label className={styles.field}>
                <span className={styles.label}>מספר טלפון</span>
                <input className={bot.input} value={phone} onChange={e => setPhone(e.target.value)}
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
            <BotInput inputRef={inputRef} value={draft} onChange={setDraft} onSend={ask} maxLength={MAX_INPUT} busy={busy} />
          )}
          {draft.length >= MAX_INPUT - 60 && !done && (
            <p className={styles.count} aria-live="polite">{draft.length} מתוך {MAX_INPUT} תווים</p>
          )}
          <p className={bot.fine}>
            {BOT_NAME} היא עוזרת דיגיטלית, ו<a href={waUrl(unanswered)} target="_blank" rel="noopener noreferrer">תמיד אפשר להמשיך איתנו בוואטסאפ</a>
          </p>
      </BotWindow>
    </>
  );
}
