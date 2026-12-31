import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import BotFace from "../ui/BotFace.jsx";
import { useAuth } from "../../hooks/useAuth.js";
import { readSupportBotAccess } from "../../utils/supportBotAccess.js";
import styles from "./HelpBuddy.module.css";

// Loaded on the first press only: the chat is not part of every screen.
const SupportBotPanel = lazy(() => import("./SupportBotPanel.jsx"));

/* The bot's character, floating on every app screen — the one place for help
 * (owner, 31.12: the "?" in the top bar held "דברים מאוד מאוד מאוד חשובים"
 * and "מופיע מאוד לא ברור, מאוד בקטן"; the assistant is central and should
 * be a drawn character that opens the conversation at any moment). It replaced
 * the "?" menu of 30.12 (WORKPLAN 195, 16/16c), which had replaced the line at
 * the foot of every screen.
 *
 * A press opens:
 *   • the conversation, with its history — for an account that may use the
 *     assistant: a paid package, or one the admin opened it for (round 3,
 *     owner 30.12; supportBotAccess.js). The ways to a person, to the guide
 *     and to the screen's tour are inside it;
 *   • for anyone else, those same three as a short menu.
 *
 * "פנייה לתמיכה" is /feedback, carrying the event and the screen in the
 * router's STATE: the address bar (and the page-view analytics that read it)
 * never carries an event's name or id.
 *
 * Bottom right, the one corner nothing else floats in: the seating assistant
 * is at the bottom left, the live preview's button and the toasts are centred.
 *
 * Only for a signed-in host (Shell): the report and the assistant both answer
 * to the account.
 */
export default function HelpBuddy({ event, screenLabel = "", tour }) {
  const id = useId();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(null);   // null | "menu" | "chat"
  const { user } = useAuth();
  const uid = user?.id ?? null;
  const rootRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const support = { eventId: event?.cloudId ?? null, eventName: event?.name ?? "", from: pathname };
  const items = () => [...(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? [])];

  // Asked ahead of the press (cached, a few minutes), so the press opens the
  // right thing at once instead of a menu that changes under the finger.
  useEffect(() => { if (uid) readSupportBotAccess(uid); }, [uid]);

  const press = async () => {
    if (open) { setOpen(null); return; }
    setOpen(await readSupportBotAccess(uid) ? "chat" : "menu");
  };

  useEffect(() => {
    if (open !== "menu") return undefined;
    items()[0]?.focus();
    const away = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const close = (refocus = true) => { setOpen(null); if (refocus) btnRef.current?.focus(); };

  const onMenuKey = (e) => {
    const list = items();
    const at = list.indexOf(document.activeElement);
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (e.key === "Tab") { setOpen(null); return; }
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
    if (to === null || !list.length) return;
    e.preventDefault();
    list[(to + list.length) % list.length].focus();
  };

  const startTour = () => { close(false); tour.start(); };

  return (
    <div className={styles.root} ref={rootRef} data-help-buddy>
      {open === "menu" && (
        <div id={`${id}-menu`} ref={menuRef} role="menu" aria-label="עזרה ותמיכה" className={styles.menu} onKeyDown={onMenuKey}>
          <Link to="/feedback" state={support} role="menuitem" className={styles.item} tabIndex={-1} onClick={() => setOpen(null)}>
            <Icon name="mail" size={18} /><span>פנייה לתמיכה</span>
          </Link>
          <Link to="/help" role="menuitem" className={styles.item} tabIndex={-1} onClick={() => setOpen(null)}>
            <Icon name="list" size={18} /><span>מדריך שימוש</span>
          </Link>
          {tour?.available && (
            <button type="button" role="menuitem" className={styles.item} tabIndex={-1} onClick={startTour}>
              <Icon name="compass" size={18} /><span>סיור במסך הזה</span>
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        ref={btnRef}
        className={styles.btn}
        onClick={press}
        aria-label="עזרה ותמיכה"
        aria-haspopup={open === "menu" ? "menu" : "dialog"}
        aria-expanded={open !== null}
        aria-controls={open === "menu" ? `${id}-menu` : undefined}
      >
        <BotFace size={56} className={styles.face} />
        <span className={styles.tag} aria-hidden="true">עזרה</span>
      </button>

      {open === "chat" && (
        <Suspense fallback={null}>
          <SupportBotPanel userId={uid} screen={screenLabel} support={support}
            onTour={tour?.available ? startTour : null} onClose={() => close()} />
        </Suspense>
      )}
    </div>
  );
}
