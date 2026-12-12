import { useEffect, useRef, useState } from "react";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import MapTable from "../floorplan/MapTable.jsx";
import SeatStepper from "./SeatStepper.jsx";
import { glyphLabel } from "../../utils/glyphLabel.js";
import { TABLE_SHAPES } from "../../data/constants.js";
import { isReserve } from "../../utils/tableOrder.js";
import base from "../../styles/screenBase.module.css";
import styles from "./TableSheet.module.css";

/**
 * One table, opened from the hall (159): its name, how many seats, its shape,
 * and deleting it. Every change applies as it is made — there is no "save",
 * the hall behind it moves with it. A bottom sheet on a phone, a centred
 * card on a desktop; Escape, ✕ or a tap outside closes it.
 */
export default function TableSheet({ table, index, ev, seated, patchEvent, onDelete, onClose, children }) {
  const ref = useRef(null);
  const nameRef = useRef(null);
  const [name, setName] = useState(table.name);
  const [nameErr, setNameErr] = useState(null);

  // The sheet is unmounted, never close()d, so the browser's own return of
  // focus never ran: every close left focus on <body> and the next Tab
  // started at the top of the page (192 AV-05, G4-03). Before showModal, so
  // the opener is read while it still has focus.
  useRestoreFocus();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  }, []);

  const set = (patch) => patchEvent(e => ({ ...e, tables: e.tables.map(t => t.id === table.id ? { ...t, ...patch } : t) }));

  // The same rule as the list: a table is addressed BY NAME on the printed
  // cards and in messages, so two may not share one.
  // Returns whether the name stands; false leaves the error on screen.
  const commitName = () => {
    const n = name.trim();
    if (!n) { setNameErr("שם השולחן לא יכול להיות ריק"); return false; }
    if (ev.tables.some(t => t.id !== table.id && (t.name || "").trim() === n)) {
      setNameErr(`כבר יש שולחן בשם "${n}" — בחרו שם אחר`); return false;
    }
    setNameErr(null);
    if (n !== table.name) set({ name: n });
    return true;
  };

  // A name that cannot be saved keeps the sheet open, with the reason, on the
  // field (192 T-09). It closed and threw the typed name away — by "סיימתי",
  // ✕, Escape and a tap outside alike — and nothing said so.
  const close = () => {
    if (!commitName()) { nameRef.current?.focus(); return; }
    onClose();
  };

  return (
    <dialog ref={ref} className={styles.sheet} aria-label={table.name}
      onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === ref.current) close(); }}>
      <div className={styles.head}>
        <MapTable shape={table.shape} capacity={table.capacity} taken={seated} label={glyphLabel(table.name, index)} size={64} reserve={isReserve(table)} />
        <div className={styles.headText}>
          <h2 className={styles.title}>{table.name}</h2>
          <p className={styles.sub}>{seated > 0 ? `יושבים בו ${seated} מתוך ${table.capacity}` : `${table.capacity} מקומות, עוד אף אחד לא יושב`}</p>
        </div>
        <button type="button" className={styles.close} onClick={close} aria-label="סגירה">✕</button>
      </div>

      <div className={styles.body}>
        <label className={styles.label} htmlFor="sheet-name">שם השולחן</label>
        <input id="sheet-name" ref={nameRef} className={base.input} value={name} maxLength={40}
          aria-invalid={nameErr ? true : undefined}
          aria-describedby={nameErr ? "sheet-name-err" : undefined}
          onChange={e => { setName(e.target.value); setNameErr(null); }}
          onBlur={commitName}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commitName(); } }} />
        {/* The line is kept even when empty: the error appearing on blur
            pushed "סיימתי" 23px down between the finger landing and the
            click, so the first tap missed (192 T-09). */}
        <div className={styles.errSlot}>
          {nameErr && <p id="sheet-name-err" role="alert" className={base.fieldError}>{nameErr}</p>}
        </div>

        <p className={styles.label}>מקומות</p>
        <SeatStepper value={table.capacity} onChange={n => set({ capacity: n })} label="מקומות לשולחן">
          {seated > table.capacity && <span className={styles.over}>יושבים בו {seated} — יותר מהמקומות</span>}
        </SeatStepper>

        <p className={styles.label}>צורה</p>
        <div className={styles.shapes} role="group" aria-label="צורה">
          {TABLE_SHAPES.map(sh => (
            <button key={sh.value} type="button" aria-pressed={(table.shape || "round") === sh.value}
              className={[styles.shape, (table.shape || "round") === sh.value ? styles.shapeOn : ""].filter(Boolean).join(" ")}
              // A long table is a knights' table, and stops being one when it
              // is no longer long: "מלבן" then "עגול" left a round table typed
              // "אביר" (192 T-08), grouped and copied as such by the tray.
              onClick={() => set({ shape: sh.value,
                ...(sh.value === "rect" && table.type === "regular" ? { type: "knight" } : {}),
                ...(sh.value !== "rect" && table.type === "knight" ? { type: "regular" } : {}) })}>
              {sh.label}
            </button>
          ))}
        </div>

        {/* 187a — the venue's spare table, kept for whoever is added late. */}
        <label className={styles.reserveRow}>
          <input type="checkbox" checked={isReserve(table)} onChange={e => set({ reserve: e.target.checked })} />
          <span>שולחן רזרבה<small> — האולם שומר אותו בצד למי שמתווסף ברגע האחרון</small></span>
        </label>

        {children}

        <div className={styles.foot}>
          <button type="button" className={base.btnPrimary} onClick={close}>סיימתי</button>
          <button type="button" className={[base.btnSm, base.btnGhost, styles.delete].join(" ")} onClick={onDelete}>מחקו את השולחן</button>
        </div>
      </div>
    </dialog>
  );
}
