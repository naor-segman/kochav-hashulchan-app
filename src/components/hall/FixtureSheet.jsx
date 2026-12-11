import { useEffect, useRef, useState } from "react";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import Icon from "../ui/Icon.jsx";
import { VENUE_ELEMENTS, venueElement } from "../../data/constants.js";
import base from "../../styles/screenBase.module.css";
import styles from "./TableSheet.module.css";

/**
 * One fixture on the hall plan — a dance floor, a stage, a circle the map
 * drew with no name (187d, owner 11.12: "כמו בשולחנות שיש אפשרות לעריכה מיד,
 * שגם אלמנטים כאלו יהיה אפשר לערוך"). Its name, what it is, and deleting it.
 * The same sheet as a table's: every change applies as it is made.
 *
 * @param {{ el: object, onChange: (patch: object) => void, onDelete: () => void, onClose: () => void }} props
 */
export default function FixtureSheet({ el, onChange, onDelete, onClose }) {
  const ref = useRef(null);
  const meta = venueElement(el.kind);
  const [label, setLabel] = useState(el.label || "");

  // The sheet is unmounted, never close()d, so the browser's own return of
  // focus never ran: every close left focus on <body> and the next Tab
  // started at the top of the page (192 AV-05, G4-03). Before showModal, so
  // the opener is read while it still has focus.
  useRestoreFocus();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  }, []);

  const commitLabel = () => {
    const l = label.trim();
    if (l !== (el.label || "")) onChange({ label: l || undefined });
  };
  const close = () => { commitLabel(); onClose(); };
  const shown = el.label || meta?.label || "אלמנט באולם";

  return (
    <dialog ref={ref} className={styles.sheet} aria-label={shown}
      onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === ref.current) close(); }}>
      <div className={styles.head}>
        <Icon name={meta?.icon || "pin"} size={28} />
        <div className={styles.headText}>
          <h2 className={styles.title}>{shown}</h2>
          {/* "אחר" is an answer the host gave; only a kind nobody chose
              is "not recognised" (192 T-10). */}
          <p className={styles.sub}>{meta ? meta.label : el.kind === "other" ? "אחר" : "לא זיהינו מה זה — בחרו למטה"}</p>
        </div>
        <button type="button" className={styles.close} onClick={close} aria-label="סגירה">✕</button>
      </div>

      <div className={styles.body}>
        <label className={styles.label} htmlFor="fixture-name">השם על המפה</label>
        <input id="fixture-name" className={base.input} value={label} maxLength={40}
          placeholder={meta?.label || "למשל: עמדת קבלת פנים"}
          onChange={e => setLabel(e.target.value)}
          onBlur={commitLabel}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commitLabel(); } }} />

        <p className={styles.label}>מה זה</p>
        <div className={styles.shapes} role="group" aria-label="מה זה">
          {[...VENUE_ELEMENTS, { value: "other", label: "אחר" }].map(k => (
            <button key={k.value} type="button" aria-pressed={el.kind === k.value}
              className={[styles.shape, el.kind === k.value ? styles.shapeOn : ""].filter(Boolean).join(" ")}
              onClick={() => onChange({ kind: k.value })}>
              {k.label}
            </button>
          ))}
        </div>

        <div className={styles.foot}>
          <button type="button" className={base.btnPrimary} onClick={close}>סיימתי</button>
          <button type="button" className={[base.btnSm, base.btnGhost, styles.delete].join(" ")} onClick={onDelete}>מחקו מהמפה</button>
        </div>
      </div>
    </dialog>
  );
}
