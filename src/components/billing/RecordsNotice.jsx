import { useState } from "react";
import { formatShekel } from "../../data/pricingCurve.js";
import { COMPANY } from "../../data/company.js";
import { useRecordsRoom } from "../../hooks/useRecordsRoom.js";
import {
  recordsLevel, upgradeOptions, noticeToShow, readClosedNotice, closeNotice,
  UPGRADE_CHECKOUT_LIVE, FULL_LEVEL, RECORDS_OVER_TEXT, RECORDS_RULE_TEXT, RECORDS_EVENT_DAY_TEXT,
} from "../../utils/packageRecords.js";
import Icon from "../ui/Icon.jsx";
import styles from "./RecordsNotice.module.css";

/**
 * The records notice — at 90% and 95% of the records the event's package
 * holds (WORKPLAN 195.8, 22.12), and since 30.12 at 100% (decision 27):
 * "הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה" — and past
 * it, after a downgrade or an admin change, "עברתם את מספר הרשומות בחבילה".
 * On every package, the free one included. On the event day (round 3) the
 * full notice says instead that guests who came may be added past it.
 *
 * Closable on this device, once per threshold per package size (decision 26)
 * — except where adding is what the host is doing: the guest screen passes
 * `blocking` while the list is full, and there it stays, without ✕, since
 * it is the reason the add form is shut.
 *
 * The upgrade is a CHOICE (decision 25): up to four steps of the price curve,
 * each with the difference over what was paid — or, from the free package,
 * the full price of the step (round 3, 30.12). Buying is not built (payments,
 * WORKPLAN 41), so a choice leads to the honest "בקרוב" and a WhatsApp line
 * with the chosen step already written; the owner raises the event's records
 * from the admin panel.
 */
export default function RecordsNotice({ ev, blocking = false }) {
  const rec = useRecordsRoom(ev);
  const [closed, setClosed] = useState(() => readClosedNotice(ev?.id));
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(null);   // the step chosen, or "quote"
  if (!ev || !rec.ready) return null;

  const { used, allowance } = rec;
  const reached = recordsLevel(used, allowance);
  const block = blocking && reached === FULL_LEVEL;
  const level = block ? FULL_LEVEL : noticeToShow(reached, allowance, closed);
  if (!level) return null;

  const full = level === FULL_LEVEL;
  const over = full && used > allowance;
  const options = upgradeOptions({ plan: rec.plan, allowance, used, paidAgorot: rec.paid });
  const showChooser = full || open;
  const close = () => {
    closeNotice(ev.id, allowance, level);
    setClosed({ allowance, at: level });
  };
  const titleId = `records-notice-${level}`;
  const name = ev.name || "שלי";
  const pick = options.find((o) => o.to === chosen);
  // From the free package nothing was paid: the price is the full price of
  // the package chosen, never "הפרש" (owner, 30.12 — round 3). The difference
  // wording stays for a paid package growing into a bigger one.
  const fullPrice = options.length > 0 && options[0].fullPrice;
  const waText = pick
    ? `היי, אשמח להגדיל את החבילה של האירוע "${name}" ל-${pick.to} רשומות (${fullPrice ? "במחיר" : "הפרש של"} ${formatShekel(pick.price)}). כרגע יש ברשימה ${used} רשומות, והחבילה כוללת ${allowance}.`
    : `היי, אשמח להצעת מחיר להגדלת החבילה של האירוע "${name}" — יש ברשימה ${used} רשומות, והחבילה כוללת ${allowance}.`;

  return (
    <section
      className={`${styles.notice} ${level >= 95 ? styles.high : ""}`}
      aria-labelledby={titleId}
      data-records-notice={over ? "over" : level}
    >
      <div className={styles.head}>
        <h2 className={styles.title} id={titleId}>
          {over ? RECORDS_OVER_TEXT : full ? "הגעתם למספר הרשומות בחבילה" : `השתמשתם ב-${level}% מהרשומות בחבילה`}
        </h2>
        {!block && (
          <button type="button" className={styles.close} onClick={close} aria-label="סגירת ההתראה">
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      <p className={styles.body}>
        {full && rec.eventDay && <><strong data-records-event-day>{RECORDS_EVENT_DAY_TEXT}.</strong>{" "}</>}
        {full && !rec.eventDay && <><strong>כדי להוסיף עוד — מגדילים את החבילה.</strong>{" "}</>}
        ברשימה {used} רשומות, והחבילה של האירוע כוללת {allowance}.{" "}
        {over && "הרשימה נשמרת וממשיכים לערוך אותה כרגיל. "}
        {RECORDS_RULE_TEXT}.
      </p>

      {!full && (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.upgrade}
            aria-expanded={open}
            aria-controls={`${titleId}-choose`}
            onClick={() => setOpen((o) => !o)}
          >
            {!options.length
              ? "שדרגו — הצעת מחיר"
              : fullPrice
                ? `שדרגו את החבילה — מ-${formatShekel(options[0].price)}`
                : `שדרגו — משלמים רק את ההפרש (מ-${formatShekel(options[0].price)})`}
          </button>
        </div>
      )}

      {showChooser && (
        <div className={styles.choose} id={`${titleId}-choose`}>
          {options.length > 0 ? (
            <fieldset className={styles.options}>
              <legend className={styles.legend}>לכמה רשומות להגדיל?</legend>
              {options.map((o) => (
                <button
                  key={o.to}
                  type="button"
                  className={`${styles.option} ${chosen === o.to ? styles.optionOn : ""}`}
                  aria-pressed={chosen === o.to}
                  data-step={o.to}
                  onClick={() => setChosen(o.to)}
                >
                  <span className={styles.optionTo}>עד {o.to} רשומות</span>
                  <span className={styles.optionPrice}>{o.price > 0 ? (fullPrice ? formatShekel(o.price) : `${formatShekel(o.price)} הפרש`) : "בלי תוספת"}</span>
                </button>
              ))}
              <p className={styles.fine}>
                {fullPrice
                  ? "המחיר המלא של החבילה לאירוע הזה, בתשלום אחד."
                  : Number.isInteger(rec.paid) ? "המחיר הוא ההפרש ממה ששילמתם." : "המחיר הוא ההפרש בלבד — משלמים רק על ההגדלה."}
              </p>
            </fieldset>
          ) : (
            <button type="button" className={styles.upgrade} onClick={() => setChosen("quote")}>
              הגדלה מעל {allowance} רשומות — הצעת מחיר
            </button>
          )}
          {chosen !== null && !UPGRADE_CHECKOUT_LIVE && (
            <div className={styles.soon} role="status">
              <p className={styles.soonText}>
                {pick ? `בחרתם ${pick.to} רשומות. ` : ""}
                ההגדלה באתר תיפתח כאן בקרוב. בינתיים כתבו לנו, ונגדיל את החבילה לאירוע הזה.
              </p>
              <a
                className={styles.wa}
                href={`https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent(waText)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                כתבו לנו בוואטסאפ
              </a>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
