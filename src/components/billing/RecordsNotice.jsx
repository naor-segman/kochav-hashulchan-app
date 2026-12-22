import { useState } from "react";
import { recordsIn, formatShekel } from "../../data/pricingCurve.js";
import { COMPANY } from "../../data/company.js";
import { usePackageRecords } from "../../hooks/usePackageRecords.js";
import {
  recordAllowance, recordsLevel, upgradeQuote, noticeToShow,
  readClosedNotice, closeNotice, UPGRADE_CHECKOUT_LIVE,
} from "../../utils/packageRecords.js";
import Icon from "../ui/Icon.jsx";
import styles from "./RecordsNotice.module.css";

/**
 * "השתמשתם ב-90% מהרשומות בחבילה" — the owner's two notices (WORKPLAN 195.8,
 * 22.12), at 90% and at 95% of the records the event's package holds, on every
 * package, the free one included. Calm, closable, once per threshold — and it
 * never blocks anything (the gates are frozen, WORKPLAN 42).
 *
 * The button is "שדרגו — משלמים רק את ההפרש" with the difference's price from
 * the one price table. Buying an upgrade is not built (payments, WORKPLAN 41),
 * so pressing it says so plainly and offers the one way that works today: the
 * owner raises the event's records from the admin panel.
 */
export default function RecordsNotice({ ev }) {
  const pkg = usePackageRecords(ev);
  const [closed, setClosed] = useState(() => readClosedNotice(ev?.id));
  const [open, setOpen] = useState(false);
  if (!ev || !pkg.ready) return null;

  const used = recordsIn(ev.guests);
  const allowance = recordAllowance(pkg);
  const level = noticeToShow(recordsLevel(used, allowance), allowance, closed);
  if (!level) return null;

  const quote = upgradeQuote({ plan: pkg.plan, allowance, used });
  const close = () => {
    closeNotice(ev.id, allowance, level);
    setClosed({ allowance, at: level });
  };
  const waText = quote
    ? `היי, אשמח להגדיל את החבילה של האירוע "${ev.name || "שלי"}" — יש ברשימה ${used} רשומות, והחבילה כוללת ${allowance}. להגדלה ל-${quote.to} רשומות.`
    : `היי, אשמח להצעת מחיר להגדלת החבילה של האירוע "${ev.name || "שלי"}" — יש ברשימה ${used} רשומות.`;
  const titleId = `records-notice-${level}`;

  return (
    <section
      className={`${styles.notice} ${level >= 95 ? styles.high : ""}`}
      aria-labelledby={titleId}
      data-records-notice={level}
    >
      <div className={styles.head}>
        <h2 className={styles.title} id={titleId}>השתמשתם ב-{level}% מהרשומות בחבילה</h2>
        <button type="button" className={styles.close} onClick={close} aria-label="סגירת ההתראה">
          <Icon name="close" size={18} />
        </button>
      </div>
      <p className={styles.body}>
        ברשימה {used} רשומות, והחבילה של האירוע כוללת {allowance}.
        {quote && <> ההגדלה הבאה: עד {quote.to} רשומות.</>}
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.upgrade}
          aria-expanded={UPGRADE_CHECKOUT_LIVE ? undefined : open}
          aria-controls={UPGRADE_CHECKOUT_LIVE ? undefined : `${titleId}-soon`}
          /* While UPGRADE_CHECKOUT_LIVE is false this opens the honest "soon"
             line; the Grow/Morning flow (41) replaces it with the checkout. */
          onClick={() => setOpen((o) => !o)}
        >
          {quote ? `שדרגו — משלמים רק את ההפרש (${formatShekel(quote.price)})` : "שדרגו — הצעת מחיר"}
        </button>
      </div>
      {open && !UPGRADE_CHECKOUT_LIVE && (
        <div className={styles.soon} id={`${titleId}-soon`} role="status">
          <p className={styles.soonText}>ההגדלה באתר תיפתח כאן בקרוב. בינתיים כתבו לנו, ונגדיל את החבילה לאירוע הזה.</p>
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
    </section>
  );
}
