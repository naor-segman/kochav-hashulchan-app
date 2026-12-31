import styles from "./BotChat.module.css";
import BotFace from "./BotFace.jsx";
import Icon from "./Icon.jsx";
import { COMPANY } from "../../data/company.js";
import { BOT_NAME } from "../../../supabase/functions/_shared/botPersona.js";

/* The parts the bot's two windows share — the package chat on the site
 * (HelpChoose) and the assistant in the app (SupportBotPanel). One bot, one
 * look: kept apart, the two drifted within a day. */

export function BotHead({ id, onClose }) {
  return (
    <div className={styles.head}>
      <BotFace size={46} className={styles.face} />
      <div className={styles.who}>
        <h2 id={id} className={styles.name}>{BOT_NAME}</h2>
        <p className={styles.role}>העוזרת האישית של <bdi>{COMPANY.name}</bdi></p>
      </div>
      <button type="button" className={styles.close} onClick={onClose} aria-label="סגירה">✕</button>
    </div>
  );
}

export function BotInput({ inputRef, value, onChange, onSend, maxLength, busy }) {
  return (
    <form className={styles.ask} onSubmit={(e) => { e.preventDefault(); onSend(value); }}>
      <input ref={inputRef} className={styles.input} value={value} onChange={e => onChange(e.target.value)}
             maxLength={maxLength} aria-label="ההודעה שלכם" placeholder="כתבו לי כאן…"
             enterKeyHint="send" autoComplete="off" />
      <button type="submit" className={styles.send} disabled={busy || !value.trim()} aria-label="שליחה">
        <Icon name="send" size={20} className={styles.plane} />
      </button>
    </form>
  );
}

export function BotTyping() {
  return <li className={`${styles.them} ${styles.typing}`}><span className="sr-only">{BOT_NAME} כותבת תשובה</span><span aria-hidden="true">…</span></li>;
}
