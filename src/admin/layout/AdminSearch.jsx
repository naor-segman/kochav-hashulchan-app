import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Icon from "../../components/ui/Icon.jsx";
import { rpcErrorMessage } from "../lib/adminRpc.js";
import { useAdminSearch } from "../lib/useAdminSearch.js";
import { formatDate } from "../lib/adminFormat.js";
import styles from "./AdminSearch.module.css";

/**
 * The top-bar search (WORKPLAN 176, spec §5.2 admin_search, §12 track 4).
 *
 * One box that finds a customer or an event from any screen: email, name, event
 * name, venue, or a pasted id. Five of each come back from `admin_search`
 * (server-side, trigram-indexed — never a client-side filter over a list).
 *
 *   ≥ 768px   an input in the dark top bar; "/" from anywhere focuses it; the
 *             answer drops down under it on a light panel.
 *   < 768px   a "חיפוש" button that opens a full-screen sheet (the keyboard
 *             covers half a phone; a dropdown under a 56px bar would not fit).
 *
 * Keys: ↓ from the box goes into the results, ↑/↓ walk them, Enter in the box
 * opens the first result, Esc closes. Typing waits 300 ms and needs 2
 * characters — the same rule the server applies (it ignores one).
 */
/** True when a keystroke belongs to a field (so "/" types a slash there). */
function typingInto(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export default function AdminSearch({ compact = false }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef(null);
  const box = useRef(null);
  const trigger = useRef(null);
  const result = useAdminSearch(q);
  const navigate = useNavigate();
  const location = useLocation();
  const listId = useId();

  // A route change closes the answer and clears the box (the result was the way out).
  const [path, setPath] = useState(location.pathname + location.search);
  if (path !== location.pathname + location.search) {
    setPath(location.pathname + location.search);
    if (open) setOpen(false);
    if (q) setQ("");
  }

  // "/" from anywhere that is not a field: focus the box (or open the sheet).
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (typingInto(document.activeElement)) return;
      if (document.querySelector('[aria-modal="true"]')) return; // a dialog or the drawer owns the keys
      e.preventDefault();
      setOpen(true);
      if (!compact) input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [compact]);

  // Desktop: a click outside the box closes the dropdown.
  useEffect(() => {
    if (compact || !open) return undefined;
    const onDown = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [compact, open]);

  const close = useCallback(() => {
    setOpen(false);
    if (compact) trigger.current?.focus();
    else input.current?.focus();
  }, [compact]);

  const links = () => [...(box.current?.querySelectorAll("[data-result]") ?? [])];
  const onInputKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else close(); return; }
    if (e.key === "ArrowDown") { const l = links(); if (l.length) { e.preventDefault(); setOpen(true); l[0].focus(); } return; }
    if (e.key === "Enter") {
      const first = links()[0];
      if (first) { e.preventDefault(); navigate(first.getAttribute("data-href")); }
    }
  };
  const onListKey = (e) => {
    const l = links();
    const i = l.indexOf(document.activeElement);
    if (i < 0) return;
    if (e.key === "ArrowDown") { e.preventDefault(); l[Math.min(i + 1, l.length - 1)].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (i === 0) input.current?.focus(); else l[i - 1].focus(); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  };

  const field = (
    <div className={styles.field}>
      <Icon name="search" size={18} className={styles.fieldIcon} />
      <input
        ref={input}
        type="search"
        className={styles.input}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onInputKey}
        placeholder="חיפוש לקוח או אירוע"
        aria-label="חיפוש לקוח או אירוע — אימייל, שם, אולם או מזהה"
        aria-controls={listId}
        aria-describedby={`${listId}-status`}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        // A phone opens the sheet on purpose; the box is the reason it is open.
        autoFocus={compact}
      />
      {!compact && !q && <kbd className={styles.kbd} aria-hidden="true">/</kbd>}
    </div>
  );

  const answer = (open || compact) && result.status !== "idle" && (
    <Results result={result} id={listId} onKeyDown={onListKey} />
  );

  if (!compact) {
    return (
      <div ref={box} className={styles.bar} role="search">
        {field}
        {answer && <div className={styles.dropdown}>{answer}</div>}
        <span id={`${listId}-status`} className={styles.sr} aria-live="polite">{statusLine(result)}</span>
      </div>
    );
  }

  return (
    <>
      <button ref={trigger} type="button" className={styles.trigger} onClick={() => setOpen(true)} aria-label="חיפוש לקוח או אירוע" aria-haspopup="dialog">
        <Icon name="search" size={20} />
      </button>
      {open && (
        <Sheet onClose={close}>
          <div ref={box} className={styles.sheetInner} role="search">
            <div className={styles.sheetHead}>
              {field}
              <button type="button" className={styles.sheetClose} onClick={close}>סגירה</button>
            </div>
            <div className={styles.sheetBody}>
              {answer || <p className={styles.hint}>אפשר לחפש לפי אימייל, שם הלקוח, שם האירוע, האולם, או מזהה שהועתק.</p>}
            </div>
            <span id={`${listId}-status`} className={styles.sr} aria-live="polite">{statusLine(result)}</span>
          </div>
        </Sheet>
      )}
    </>
  );
}

function statusLine(r) {
  if (r.status === "loading") return "מחפשים…";
  if (r.status === "done") {
    const n = (r.data.users?.length ?? 0) + (r.data.events?.length ?? 0);
    return n ? `נמצאו ${n.toLocaleString("he-IL")} תוצאות` : "לא נמצאו תוצאות";
  }
  return "";
}

/** The full-screen phone sheet: scroll locked under it, Tab kept inside, Esc closes. */
function Sheet({ children, onClose }) {
  const panel = useRef(null);
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    const onKey = (e) => {
      // The box handles its own Esc first (clearing the words) and marks it.
      if (e.key === "Escape") { if (!e.defaultPrevented) { e.preventDefault(); onClose(); } return; }
      if (e.key !== "Tab") return;
      const f = panel.current?.querySelectorAll("a[href], button:not([disabled]), input");
      if (!f?.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); html.style.overflow = prev; };
  }, [onClose]);
  return (
    <div ref={panel} className={styles.sheet} role="dialog" aria-modal="true" aria-label="חיפוש">
      {children}
    </div>
  );
}

function Results({ result, id, onKeyDown }) {
  const { status, q, data, error } = result;
  if (status === "short") return <p id={id} className={styles.note}>הקלידו לפחות 2 תווים.</p>;
  if (status === "loading") return <p id={id} className={styles.note}>מחפשים…</p>;
  if (status === "error") return <p id={id} className={styles.note} role="alert">{rpcErrorMessage(error)}</p>;
  const users = data?.users ?? [];
  const events = data?.events ?? [];
  const term = <bdi className={styles.term}>{q}</bdi>;
  const enc = encodeURIComponent(q);
  return (
    <div id={id} className={styles.results} onKeyDown={onKeyDown} aria-label="תוצאות חיפוש" role="region">
      {users.length === 0 && events.length === 0 && (
        <p className={styles.note}>לא נמצא לקוח או אירוע שמתאים ל־&quot;{term}&quot;.</p>
      )}
      {users.length > 0 && (
        <section className={styles.group} aria-label="לקוחות">
          <h2 className={styles.groupTitle}>לקוחות</h2>
          <ul className={styles.list}>
            {users.map((u) => (
              <li key={u.id}>
                <Link to={`/admin/customers/${u.id}`} data-result="" data-href={`/admin/customers/${u.id}`} className={styles.row}>
                  <bdi dir="ltr" className={styles.email}>{u.email || "—"}</bdi>
                  {u.full_name && <span className={styles.meta}>{u.full_name}</span>}
                </Link>
              </li>
            ))}
          </ul>
          <Link to={`/admin/customers?q=${enc}`} data-result="" data-href={`/admin/customers?q=${enc}`} className={styles.more}>כל הלקוחות שמתאימים ל־&quot;{term}&quot;</Link>
        </section>
      )}
      {events.length > 0 && (
        <section className={styles.group} aria-label="אירועים">
          <h2 className={styles.groupTitle}>אירועים</h2>
          <ul className={styles.list}>
            {events.map((ev) => (
              <li key={ev.id}>
                <Link to={`/admin/events/${ev.id}`} data-result="" data-href={`/admin/events/${ev.id}`} className={styles.row}>
                  <span className={styles.name}>{ev.name || "אירוע בלי שם"}</span>
                  <span className={styles.meta}>
                    {ev.date ? formatDate(ev.date) : "ללא תאריך"}
                    {ev.owner_email && <> · <bdi dir="ltr">{ev.owner_email}</bdi></>}
                    {ev.deleted_at && " · בסל המחזור"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <Link to={`/admin/events?q=${enc}`} data-result="" data-href={`/admin/events?q=${enc}`} className={styles.more}>כל האירועים שמתאימים ל־&quot;{term}&quot;</Link>
        </section>
      )}
    </div>
  );
}
