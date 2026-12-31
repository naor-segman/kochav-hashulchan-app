import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import BotButton from "../ui/BotButton.jsx";
import { useAuth } from "../../hooks/useAuth.js";
import { readSupportBotAccess } from "../../utils/supportBotAccess.js";
import { readAssistantOpen, writeAssistantOpen } from "../../utils/assistantHistory.js";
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
 * The conversation stays as it was left — open, or a strip with the last
 * answer — while the host works and moves between screens (BotWindow).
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
  const [open, setOpen] = useState(null);   // null | "menu" | "open" | "mini"
  const { user } = useAuth();
  const uid = user?.id ?? null;
  const rootRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const support = { eventId: event?.cloudId ?? null, eventName: event?.name ?? "", from: pathname };
  const items = () => [...(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? [])];

  // Asked ahead of the press (cached, a few minutes), so the press opens the
  // right thing at once instead of a menu that changes under the finger.
  // A conversation left open in this tab is there again, without the focus.
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!uid) return undefined;
    let off = false;
    readSupportBotAccess(uid).then((may) => {
      const left = readAssistantOpen(uid);
      if (!off && may && left) setOpen(now => now ?? left);
    });
    return () => { off = true; };
  }, [uid]);
  const setChat = useCallback((mode) => { writeAssistantOpen(uid, mode); setOpen(mode); }, [uid]);

  const press = async () => {
    if (open) { setOpen(null); return; }
    if (!(await readSupportBotAccess(uid))) { setOpen("menu"); return; }
    setPressed(true);
    setChat("open");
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

  const chatting = open === "open" || open === "mini";
  // The character is hidden while the window is there, so it gets the focus
  // back only once it is drawn again.
  const back = useRef(false);
  useEffect(() => { if (back.current && !chatting) { back.current = false; btnRef.current?.focus(); } }, [chatting]);
  const closeChat = (refocus = true) => { back.current = refocus; setChat(null); };
  const startTour = () => { if (chatting) closeChat(false); else close(false); tour.start(); };

  return (<>
    <div className={styles.root} ref={rootRef} data-help-buddy hidden={chatting}>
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

      <BotButton
        ref={btnRef}
        tag="דברו איתי"
        onClick={press}
        aria-label="דברו איתי — עזרה ותמיכה"
        aria-haspopup={open === "menu" ? "menu" : "dialog"}
        aria-expanded={open !== null}
        aria-controls={open === "menu" ? `${id}-menu` : undefined}
      />

    </div>
    {chatting && (
      <Suspense fallback={null}>
        <SupportBotPanel mode={open} onMode={setChat} takeFocus={pressed} userId={uid} screen={screenLabel} support={support}
          onTour={tour?.available ? startTour : null} onClose={() => closeChat()} />
      </Suspense>
    )}
  </>
  );
}
