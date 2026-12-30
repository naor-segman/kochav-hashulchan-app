import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Icon from "../ui/Icon.jsx";
import { useAuth } from "../../hooks/useAuth.js";
import { readSupportBotAccess } from "../../utils/supportBotAccess.js";
import styles from "./HelpMenu.module.css";

// Loaded on the first "שאלו את העוזר" only: the chat is not part of every screen.
const SupportBotPanel = lazy(() => import("./SupportBotPanel.jsx"));

/* The "?" in the top bar, next to the account (WORKPLAN 195 — owner's
 * decisions 16 / 16c, 30.12). It replaces the line that sat at the foot of
 * every app screen ("משהו לא עובד? דווחו על תקלה"):
 *
 *   סיור במסך הזה   — the screen's guided tour, when it has one (it was a "?"
 *                     of its own beside this one; two "?" side by side read as
 *                     one control twice, and the bar has no room for both)
 *   מדריך שימוש     — /help
 *   שאלו את העוזר   — the support assistant (16c), a small chat — ONLY for an
 *                     account with a paid package or one the admin opened it
 *                     for (round 3, owner 30.12; supportBotAccess.js). Anyone
 *                     else has פנייה לתמיכה, the contact form.
 *   פנייה לתמיכה    — /feedback, carrying the event and the screen in the
 *                     router's STATE, as the foot line did: the address bar
 *                     (and the page-view analytics that read it) never
 *                     carries an event's name or id.
 *
 * Only for a signed-in host (Shell): the report and the assistant both answer
 * to the account.
 */
export default function HelpMenu({ event, screenLabel = "", tour, className = "" }) {
  const id = useId();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [bot, setBot] = useState(false);
  const { user } = useAuth();
  const uid = user?.id ?? null;
  // { uid, ok } — tagged with the account, so a switch of account never
  // shows the previous one's answer. Asked when the menu first opens.
  const [access, setAccess] = useState({ uid: null, ok: false });
  const botAllowed = access.uid === uid && access.ok;
  const rootRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const support = { eventId: event?.cloudId ?? null, eventName: event?.name ?? "", from: pathname };
  const items = () => [...(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open || !uid) return undefined;
    let live = true;
    readSupportBotAccess(uid).then((ok) => { if (live) setAccess({ uid, ok }); });
    return () => { live = false; };
  }, [open, uid]);

  useEffect(() => {
    if (!open) return undefined;
    items()[0]?.focus();
    const away = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };

  const onMenuKey = (e) => {
    const list = items();
    const at = list.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); list[(at + 1) % list.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(at - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); list[list.length - 1]?.focus(); }
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div className={[styles.root, className].filter(Boolean).join(" ")} ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className={styles.btn}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        aria-label="עזרה ותמיכה"
        title="עזרה ותמיכה"
        onClick={() => setOpen(v => !v)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}
      >
        <Icon name="question" size={15} />
      </button>

      {open && (
        <div id={`${id}-menu`} ref={menuRef} role="menu" aria-label="עזרה ותמיכה" className={styles.menu} onKeyDown={onMenuKey}>
          {tour?.available && (
            <button type="button" role="menuitem" className={styles.item} tabIndex={-1}
                    onClick={() => { close(false); tour.start(); }}>
              <Icon name="compass" size={16} /><span>סיור במסך הזה</span>
            </button>
          )}
          <Link to="/help" role="menuitem" className={styles.item} tabIndex={-1} onClick={() => setOpen(false)}>
            <Icon name="list" size={16} /><span>מדריך שימוש</span>
          </Link>
          {botAllowed && (
            <button type="button" role="menuitem" className={styles.item} tabIndex={-1}
                    onClick={() => { close(false); setBot(true); }}>
              <Icon name="chat" size={16} /><span>שאלו את העוזר</span>
            </button>
          )}
          <Link to="/feedback" state={support} role="menuitem" className={styles.item} tabIndex={-1} onClick={() => setOpen(false)}>
            <Icon name="mail" size={16} /><span>פנייה לתמיכה</span>
          </Link>
        </div>
      )}

      {bot && (
        <Suspense fallback={null}>
          <SupportBotPanel
            screen={screenLabel}
            support={support}
            onClose={() => { setBot(false); btnRef.current?.focus(); }}
          />
        </Suspense>
      )}
    </div>
  );
}
