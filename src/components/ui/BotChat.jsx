import { useEffect, useRef } from "react";
import styles from "./BotChat.module.css";
import BotFace from "./BotFace.jsx";
import Icon from "./Icon.jsx";
import { COMPANY } from "../../data/company.js";
import { BOT_NAME } from "../../../supabase/functions/_shared/botPersona.js";

/* The parts the bot's two windows share — the package chat on the site
 * (HelpChoose) and the assistant in the app (SupportBotPanel). One bot, one
 * look: kept apart, the two drifted within a day. */

/**
 * The window: BESIDE the page, never over it (owner, 31.12: "כשמיקה פתוחה אני
 * רוצה שתהיה להם האפשרות לעבוד על הדברים במקביל… לעשות משימה, לצאת ממיקה,
 * להכנס שוב… זה מתיש"). It was a modal: the page behind was dimmed and dead.
 *
 *   "open" — the conversation; the page behind stays live. On a wide screen the
 *            app's page moves aside for it (Shell.module.css); on a phone it is
 *            the lower part of the screen.
 *   "mini" — a strip with her last answer, so the instruction stays in sight
 *            while it is being followed. The window is kept, only hidden: a
 *            half-written question is still there.
 *
 * Where the page has no room to move aside (under 1280), touching a field of
 * the page makes it "mini" by itself: on a phone the keyboard and the window
 * together left no page to work on, on a tablet the window lies over it.
 *
 * It never takes the focus by itself except when it was pressed open
 * (`takeFocus`), and `backToInput` returns it only if it is still in the
 * window: an answer that arrives while the host is typing in the page must not
 * pull them out of the field.
 */
export function BotWindow({ mode, onMode, onClose, labelId, last = "", busy = false, takeFocus = true, inputRef, testId, children }) {
  const ref = useRef(null);
  const stripRef = useRef(null);
  const was = useRef(null);

  useEffect(() => {
    const before = was.current;
    was.current = mode;
    if (before === mode) return;
    if (mode === "open" && (before === "mini" || takeFocus)) focusInside(ref.current, inputRef);
    // By the window's own button (the focus was in it, and is now nowhere).
    if (mode === "mini" && before === "open" && (!document.activeElement || document.activeElement === document.body || ref.current?.contains(document.activeElement))) {
      stripRef.current?.querySelector("button")?.focus();
    }
  }, [mode, takeFocus, inputRef]);

  useEffect(() => {
    if (mode !== "open") return undefined;
    const onFocus = (e) => {
      if (ref.current?.contains(e.target) || !e.target.matches?.(EDITABLE)) return;
      if (window.matchMedia?.("(max-width: 1279px)").matches) onMode("mini");
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [mode, onMode]);

  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };

  return (
    <>
      {/* `open` and not showModal(): that is what keeps the page alive. */}
      <dialog ref={ref} open={mode === "open"} className={styles.dialog} aria-labelledby={labelId}
              onKeyDown={onKey} data-testid={testId} data-bot-window={mode === "open" ? "open" : undefined}>
        <div className={styles.sheet} tabIndex={-1} data-bot-sheet>
          <BotHead id={labelId} onMini={() => onMode("mini")} onClose={onClose} />
          {children}
        </div>
      </dialog>
      {mode === "mini" && (
        <section ref={stripRef} className={styles.strip} aria-label={`${BOT_NAME} — התשובה האחרונה`} onKeyDown={onKey} data-bot-window="mini">
          <BotFace size={40} className={styles.stripFace} />
          <div className={styles.stripBody}>
            {/* tabIndex: a long answer scrolls, and a keyboard must reach it. */}
            <p className={styles.stripText} tabIndex={0} aria-live="polite">{busy ? `${BOT_NAME} כותבת תשובה…` : last || "אני כאן, ליד העבודה שלכם."}</p>
            <button type="button" className={styles.stripOpen} onClick={() => onMode("open")}>להמשיך בשיחה</button>
          </div>
          <button type="button" className={styles.stripClose} onClick={onClose} aria-label="סגירה"><Icon name="close" size={18} /></button>
        </section>
      )}
    </>
  );
}

const EDITABLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="file"]):not([type="range"]):not([type="color"]), textarea, [contenteditable="true"]';

/** Into the line to write in — but on touch only into the window: the keyboard
 *  would cover the page the window was just made to leave in sight. */
function focusInside(root, inputRef) {
  const touch = window.matchMedia?.("(pointer: coarse)").matches;
  const to = (!touch && inputRef?.current) || root?.querySelector("[data-bot-sheet]");
  to?.focus({ preventScroll: true });
}

function BotHead({ id, onMini, onClose }) {
  return (
    <div className={styles.head}>
      <BotFace size={46} className={styles.face} />
      <div className={styles.who}>
        <h2 id={id} className={styles.name}>{BOT_NAME}</h2>
        <p className={styles.role}>העוזרת האישית של <bdi>{COMPANY.name}</bdi></p>
      </div>
      <div className={styles.headBtns}>
        <button type="button" className={styles.close} onClick={onMini} aria-label="מזעור — התשובה נשארת על המסך" title="מזעור — התשובה נשארת על המסך"><Icon name="minus" size={20} /></button>
        <button type="button" className={styles.close} onClick={onClose} aria-label="סגירה"><Icon name="close" size={20} /></button>
      </div>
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
