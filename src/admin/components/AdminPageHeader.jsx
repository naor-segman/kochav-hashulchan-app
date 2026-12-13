import { useEffect, useId, useRef, useState } from "react";
import ModeTag from "./ModeTag.jsx";
import Icon from "../../components/ui/Icon.jsx";
import { formatAgo } from "../lib/adminFormat.js";
import { useNow } from "../lib/adminHooks.js";
import styles from "./AdminPageHeader.module.css";

/**
 * Every screen's head (spec §4, §6.4): the h1, the mode tag(s), one line that
 * says what the screen is for, "עודכן לפני X" with "רענון", and "מה עושים
 * כאן?" — a sheet of three short lists: what you see, what you can change
 * here, and what needs code. The owner said on 7.12 he did not understand how
 * the panel works; this is where each screen explains itself.
 *
 *   modes      "control" | "view" | "code", or an array of them
 *   help       { see: [...], change: [...], code: [...] }
 */
export default function AdminPageHeader({ title, modes = "view", explainer, updatedAt, onRefresh, refreshing = false, help, children }) {
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  const list = Array.isArray(modes) ? modes : [modes];
  return (
    <header className={styles.head}>
      <div className={styles.titleRow}>
        <h1 className={styles.title}>{title}</h1>
        <span className={styles.tags}>{list.map((m) => <ModeTag key={m} mode={m} />)}</span>
      </div>
      {explainer && <p className={styles.explainer}>{explainer}</p>}
      <div className={styles.meta}>
        {updatedAt && <span className={styles.updated} aria-live="off">עודכן {formatAgo(updatedAt, now)}</span>}
        {onRefresh && (
          <button type="button" className={styles.metaBtn} onClick={onRefresh} disabled={refreshing} aria-busy={refreshing || undefined}>
            <Icon name="refresh" size={15} />
            {refreshing ? "מרענן…" : "רענון"}
          </button>
        )}
        {help && (
          <button type="button" className={styles.metaBtn} onClick={() => setOpen(true)} aria-haspopup="dialog">
            <Icon name="question" size={15} />
            מה עושים כאן?
          </button>
        )}
        {children}
      </div>
      {open && help && <HelpSheet title={title} help={help} onClose={() => setOpen(false)} />}
    </header>
  );
}

function HelpSheet({ title, help, onClose }) {
  const id = useId();
  const ref = useRef(null);
  const closeRef = useRef(null);
  useEffect(() => {
    const back = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab") return;
      const f = ref.current?.querySelectorAll("button, [href], [tabindex]:not([tabindex='-1'])");
      if (!f?.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); back?.focus?.(); };
  }, [onClose]);
  const section = (label, items, mode) => items?.length ? (
    <section className={styles.helpSection}>
      <h3 className={styles.helpH}><ModeTag mode={mode} /> {label}</h3>
      <ul className={styles.helpList}>{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </section>
  ) : null;
  return (
    <div className={styles.scrim} onClick={onClose}>
      <div ref={ref} className={styles.sheet} role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} onClick={(e) => e.stopPropagation()}>
        <div className={styles.sheetHead}>
          <h2 id={`${id}-h`} className={styles.sheetTitle}>מה עושים כאן? · {title}</h2>
          <button ref={closeRef} type="button" className={styles.sheetClose} onClick={onClose} aria-label="סגירה"><Icon name="close" size={18} /></button>
        </div>
        {section("מה רואים", help.see, "view")}
        {section("מה אפשר לשנות כאן", help.change, "control")}
        {section("מה דורש קוד", help.code, "code")}
      </div>
    </div>
  );
}
