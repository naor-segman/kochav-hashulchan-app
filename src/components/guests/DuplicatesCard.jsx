import { memo, useMemo, useState } from "react";
import Icon from "../ui/Icon.jsx";
import { findDuplicates, mergeGuests, dismissDuplicate, DUP_REASONS } from "../../utils/guestDuplicates.js";
import base from "../../styles/screenBase.module.css";
import styles from "./DuplicatesCard.module.css";

// Pairs drawn at a time once the card is open (192, P-05).
const PAGE = 30;

/**
 * "ייתכן שיש כפילויות ברשימה" — above the guest list, only when there are
 * (owner 11.12: "כן תבנה את מה שהצעת"). Each pair side by side with why it was
 * raised; the host merges them into one guest, or says they are two different
 * people and the pair is not raised again. Folded by default: a household on
 * one phone is a legitimate pair, and the list should not shout about it.
 *
 * Folded means NOT DRAWN (192, P-05): with 1,000 guests the closed card held
 * all 692 pairs — 9,255 elements — and re-rendered every one of them on each
 * keystroke in the screen (134ms of a 10-key profile at 4x CPU). The pairs are
 * drawn only while the card is open, 30 at a time, and the card is memoised:
 * it renders again only when the guests, the dismissed pairs or the side
 * labels change.
 */
function DuplicatesCard({ ev, patchEvent, sideLabel, confirm, showToast }) {
  const pairs = useMemo(() => findDuplicates(ev.guests, ev.dismissedDuplicates), [ev.guests, ev.dismissedDuplicates]);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  if (!pairs.length) return null;

  const merge = async ({ a, b }) => {
    if (confirm && !await confirm(`לאחד את "${a.name}" ואת "${b.name}" לאורח אחד?\nהשם, הצד והקבוצה של הראשון נשארים; טלפון, מצטרפים, תשובה והגעה נלקחים מהשניים.`,
      { confirmLabel: "לאחד" })) return;
    patchEvent(e => mergeGuests(e, a.id, b.id));
    showToast?.(`אוחדו לאורח אחד: ${a.name} ✓`);
  };
  const keepBoth = ({ a, b }) => patchEvent(e => dismissDuplicate(e, a.id, b.id));

  const who = (g) => (
    <div className={styles.who}>
      <b>{g.name}</b>
      <span>{[g.phone, (g.count || 1) > 1 ? `${g.count} מקומות` : "", sideLabel ? sideLabel(g.side) : "", g.group].filter(Boolean).join(" · ")}</span>
      {(g.companions || []).filter(Boolean).length > 0 && <span>עם {(g.companions || []).filter(Boolean).join(", ")}</span>}
    </div>
  );

  return (
    <details className={styles.card} data-tour="guests.dups" open={open}>
      {/* Opened by React, not by the browser: the pairs are drawn from this
          state, so the two can never disagree. */}
      <summary className={styles.summary} onClick={e => { e.preventDefault(); setOpen(o => !o); }}>
        <Icon name="alert" size={16} />
        <span>ייתכן שיש כפילויות ברשימה ({pairs.length})</span>
        <span className={styles.more}>בדקו</span>
      </summary>
      {open && (
        <>
          <p className={styles.lead}>אותו שם, אותו טלפון, או מי שרשום גם כמצטרף של אורח אחר — למשל כשאותו אדם נוסף גם מהטבלה השיתופית וגם מקובץ.</p>
          <ul className={styles.pairs}>
            {pairs.slice(0, shown).map(p => (
              <li key={p.a.id + "|" + p.b.id} className={styles.pair}>
                <span className={styles.reason}>{DUP_REASONS[p.reason]}</span>
                <div className={styles.two}>{who(p.a)}{who(p.b)}</div>
                <div className={styles.actions}>
                  <button type="button" className={[base.btnSm, base.btnPrimary].join(" ")} onClick={() => merge(p)}>לאחד לאורח אחד</button>
                  <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => keepBoth(p)}>שני אנשים שונים</button>
                </div>
              </li>
            ))}
          </ul>
          {pairs.length > shown && (
            <button type="button" className={[base.btnSm, base.btnGhost, styles.showMore].join(" ")} onClick={() => setShown(n => n + PAGE)}>
              {`הציגו עוד ${Math.min(PAGE, pairs.length - shown)} (מתוך ${pairs.length - shown} שנותרו)`}
            </button>
          )}
        </>
      )}
    </details>
  );
}

export default memo(DuplicatesCard);
