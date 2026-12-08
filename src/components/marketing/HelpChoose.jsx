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
  const [form, setForm] = useState({ type: "", records: "" });
  const [whatIs, setWhatIs] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const open = () => {
    const d = dialogRef.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  };
  const close = () => dialogRef.current?.close?.();

  // Nothing is required (owner, 8.12): WhatsApp brings the name and number.
  const send = (e) => {
    e.preventDefault();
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
          <p className={styles.lead}>שני פרטים קטנים, לא חובה — וההודעה נפתחת אצלכם בוואטסאפ.</p>

          <label className={styles.field}>
            <span className={styles.label}>סוג האירוע</span>
            <select className={styles.input} value={form.type} onChange={set("type")}>
              <option value="">בחרו…</option>
              {EVENT_TYPES.map(t => <option key={t}>{t}</option>)}
            </select>
          </label>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${id}-n`}>כמה רשומות, בערך</label>
            <input id={`${id}-n`} className={styles.input} value={form.records} onChange={set("records")}
                   inputMode="numeric" placeholder="300" />
            {/* Owner, 8.12: "אנשים נורמליים מדברים באורחים ולא ברשומות". */}
            <button type="button" className={styles.what} aria-expanded={whatIs}
                    aria-controls={`${id}-w`} onClick={() => setWhatIs(v => !v)}>
              מה זה רשומה?
            </button>
            <p id={`${id}-w`} className={styles.whatText} hidden={!whatIs}>
              רשומה היא אורח או משפחה עם מספר טלפון אחד. משפחה של 4 עם טלפון אחד = רשומה אחת.
            </p>
          </div>

          <button type="submit" className={styles.send}>שליחה בוואטסאפ ←</button>
        </form>
      </dialog>
    </>
  );
}
