import { useId, useRef, useState } from "react";
import styles from "./HelpChoose.module.css";
import { COMPANY } from "../../data/company.js";
import { EVENT_TYPES } from "../../data/constants.js";
import { helpMessage } from "../../utils/helpMessage.js";

/**
 * "צריכים עזרה בבחירת החבילה?" — 181 (owner, 8.12, from DIGINET's pricing
 * page). A band under the package cards; the button opens a short form, and
 * sending it opens a WhatsApp chat with the business, the message already
 * written. Nothing is stored on our side — the visitor sends it themselves.
 * The AI sales chat he also asked for comes later (164/181).
 */

export default function HelpChoose() {
  const id = useId();
  const dialogRef = useRef(null);
  const nameRef = useRef(null);
  const [form, setForm] = useState({ name: "", type: EVENT_TYPES[0], records: "", date: "" });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => { setForm(f => ({ ...f, [k]: e.target.value })); if (k === "name") setErr(null); };

  const open = () => {
    const d = dialogRef.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  };
  const close = () => dialogRef.current?.close?.();

  const send = (e) => {
    e.preventDefault();
    if (!form.name.trim()) { setErr("כתבו שם, כדי שנדע למי לחזור"); nameRef.current?.focus(); return; }
    const url = `https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent(helpMessage(form))}`;
    window.open(url, "_blank", "noopener");
    close();
  };

  return (
    <>
      <div className={styles.band}>
        <div className={styles.text}>
          <h2 className={styles.title}>צריכים עזרה בבחירת החבילה?</h2>
          <p className={styles.sub}>ספרו לנו בכמה מילים על האירוע, ונמליץ על החבילה שמתאימה לכם.</p>
        </div>
        <button type="button" className={styles.open} onClick={open}>לעזרה בבחירה ←</button>
      </div>

      <dialog ref={dialogRef} className={styles.dialog} aria-labelledby={`${id}-t`}
              onClick={e => { if (e.target === dialogRef.current) close(); }}>
        <form className={styles.sheet} onSubmit={send} noValidate>
          <div className={styles.head}>
            <h2 id={`${id}-t`} className={styles.sheetTitle}>בואו נדבר על האירוע</h2>
            <button type="button" className={styles.close} onClick={close} aria-label="סגירה">✕</button>
          </div>
          <p className={styles.lead}>ההודעה נפתחת אצלכם בוואטסאפ — שולחים, ואנחנו חוזרים עם המלצה.</p>

          <label className={styles.field}>
            <span className={styles.label}>שם <span className={styles.req} aria-hidden="true">*</span></span>
            <input ref={nameRef} className={styles.input} value={form.name} onChange={set("name")}
                   placeholder="ישראל ישראלי" autoComplete="name"
                   aria-required="true" aria-invalid={err ? true : undefined}
                   aria-describedby={err ? `${id}-e` : undefined} />
            {err && <span id={`${id}-e`} role="alert" className={styles.error}>{err}</span>}
          </label>
          <div className={styles.row}>
            <label className={styles.field}>
              <span className={styles.label}>סוג האירוע</span>
              <select className={styles.input} value={form.type} onChange={set("type")}>
                {EVENT_TYPES.map(t => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>כמה רשומות, בערך</span>
              <input className={styles.input} value={form.records} onChange={set("records")}
                     inputMode="numeric" placeholder="300" />
            </label>
          </div>
          <label className={styles.field}>
            <span className={styles.label}>תאריך <span className={styles.opt}>אם כבר ידוע</span></span>
            <input className={styles.input} type="date" value={form.date} onChange={set("date")} />
          </label>

          <button type="submit" className={styles.send}>שליחה בוואטסאפ ←</button>
        </form>
      </dialog>
    </>
  );
}
