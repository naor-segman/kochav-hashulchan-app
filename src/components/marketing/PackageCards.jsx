import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import styles from "./PackageCards.module.css";
import {
  FREE_PACKAGE, PACKAGES, COMPARE, GUESTS_MIN, priceFor, formatShekel,
} from "../../data/pricingCurve.js";
import { PLANS } from "../../data/pricing.js";

/**
 * The three packages, side by side — the same component on the home page and
 * on /pricing (143, owner 8.12: one structure everywhere; it was two cards on
 * one page and three, in another order, on the other).
 *
 *   count = a number → the price for that many records (the /pricing stepper)
 *   count = null     → "החל מ-" and a way to the stepper (the home page)
 *
 * Each card carries the same rows (COMPARE) so the differences line up, and a
 * "מה בדיוק כלול" button that opens the full list in a window — where it was
 * a long fold at the bottom of /pricing ("רשימה מסורבלת וארוכה").
 */
const TIERS = [
  { key: "free",  plan: "free",  name: FREE_PACKAGE.name, lead: FREE_PACKAGE.lead },
  { key: "auto",  plan: "event", name: PACKAGES[0].name,  lead: PACKAGES[0].lead },
  { key: "calls", plan: "calls", name: PACKAGES[1].name,  lead: PACKAGES[1].lead, highlight: PACKAGES[1].highlight },
];

function Row({ row, tier }) {
  const v = row[tier];
  const ok = v !== false;
  return (
    <li className={ok ? styles.yes : styles.no}>
      <span className={styles.mark} aria-hidden="true">{ok ? "✓" : "✕"}</span>
      <span>
        {!ok && <span className="sr-only">לא כלול: </span>}
        {row.t}{typeof v === "string" && <span className={styles.qual}> — {v}</span>}
      </span>
    </li>
  );
}

/* `heading`: the cards' name level. /pricing puts them right under its h1
   (h2 — the old picker's cards were h2 for the same reason: servicePages
   caught 1→3); the home page has a section h2 above them (h3). */
export default function PackageCards({ count = null, heading = "h3" }) {
  const Name = heading;
  const [open, setOpen] = useState(null);           // the tier whose details are open
  const dialogRef = useRef(null);

  const show = (tier) => {
    setOpen(tier);
    // Native <dialog>: focus moves in, Escape closes, the page behind is inert,
    // and focus goes back to the button that opened it.
    requestAnimationFrame(() => {
      const d = dialogRef.current;
      if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
    });
  };
  const close = () => { dialogRef.current?.close?.(); setOpen(null); };

  const plan = open && PLANS.find(p => p.key === open.plan);

  return (
    <>
      <div className={styles.cards}>
        {TIERS.map(t => {
          const free = t.key === "free";
          const amount = free ? FREE_PACKAGE.price : formatShekel(priceFor(t.key, count ?? GUESTS_MIN));
          return (
            <article key={t.key} className={[styles.card, t.highlight ? styles.cardHi : ""].join(" ")}>
              <Name className={styles.name}>{t.name}</Name>
              <p className={styles.lead}>{t.lead}</p>
              <p className={styles.price}>
                {!free && count == null && <span className={styles.from}>החל מ-</span>}
                <span className={styles.amount}>{amount}</span>
                <span className={styles.per}>
                  {free ? "לאירוע" : count != null ? `עד ${count} רשומות` : "לפי מספר הרשומות"}
                </span>
              </p>
              {free ? (
                <Link to="/app" className={styles.cta}>{FREE_PACKAGE.cta} ←</Link>
              ) : count != null ? (
                /* The choice travels to the signup page (192 MP-12), which
                   said nothing about it: the package and the count were
                   dropped, and the host signed up with no trace of what they
                   picked. */
                <Link to="/signup" state={{ pkg: { name: t.name, amount, count } }}
                      className={[styles.cta, t.highlight ? styles.ctaHi : ""].join(" ")}>
                  בחירת חבילה · {amount}
                </Link>
              ) : (
                <Link to="/pricing" className={[styles.cta, t.highlight ? styles.ctaHi : ""].join(" ")}>
                  חשבו את המחיר שלכם ←
                </Link>
              )}
              <ul className={styles.lines}>
                {COMPARE.map(row => <Row key={row.t} row={row} tier={t.key} />)}
              </ul>
              <button type="button" className={styles.more} onClick={() => show(t)}>
                מה בדיוק כלול ב״{t.name}״
              </button>
            </article>
          );
        })}
      </div>

      <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="pkg-detail-title"
              onClose={() => setOpen(null)}
              onClick={e => { if (e.target === dialogRef.current) close(); }}>
        {plan && (
          <div className={styles.sheet}>
            <div className={styles.sheetHead}>
              <h2 id="pkg-detail-title" className={styles.sheetTitle}>{open.name}</h2>
              <button type="button" className={styles.close} onClick={close} aria-label="סגירה">✕</button>
            </div>
            <p className={styles.sheetPrice}>
              {open.key === "free" ? FREE_PACKAGE.price
                : count != null ? `${formatShekel(priceFor(open.key, count))} · עד ${count} רשומות`
                : `החל מ-${formatShekel(priceFor(open.key, GUESTS_MIN))} · לפי מספר הרשומות`}
            </p>
            {plan.inherits && <p className={styles.inherits}>{plan.inherits}</p>}
            {plan.groups.map(g => (
              <section key={g.title} className={styles.group}>
                <h3 className={styles.groupTitle}>{g.title}</h3>
                <ul className={styles.groupList}>
                  {g.items.map(text => <li key={text}><span aria-hidden="true">✓</span>{text}</li>)}
                </ul>
              </section>
            ))}
          </div>
        )}
      </dialog>
    </>
  );
}
