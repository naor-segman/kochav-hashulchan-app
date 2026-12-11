import { useMemo } from "react";
import Icon from "../ui/Icon.jsx";
import { findDuplicates, mergeGuests, dismissDuplicate, DUP_REASONS } from "../../utils/guestDuplicates.js";
import base from "../../styles/screenBase.module.css";
import styles from "./DuplicatesCard.module.css";

/**
 * "ייתכן שיש כפילויות ברשימה" — above the guest list, only when there are
 * (owner 11.12: "כן תבנה את מה שהצעת"). Each pair side by side with why it was
 * raised; the host merges them into one guest, or says they are two different
 * people and the pair is not raised again. Folded by default: a household on
 * one phone is a legitimate pair, and the list should not shout about it.
 */
export default function DuplicatesCard({ ev, patchEvent, sideLabel, confirm, showToast }) {
  const pairs = useMemo(() => findDuplicates(ev.guests, ev.dismissedDuplicates), [ev.guests, ev.dismissedDuplicates]);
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
    <details className={styles.card} data-tour="guests.dups">
      <summary className={styles.summary}>
        <Icon name="alert" size={16} />
        <span>ייתכן שיש כפילויות ברשימה ({pairs.length})</span>
        <span className={styles.more}>בדקו</span>
      </summary>
      <p className={styles.lead}>אותו שם, אותו טלפון, או מי שרשום גם כמצטרף של אורח אחר — למשל כשאותו אדם נוסף גם מהטבלה השיתופית וגם מקובץ.</p>
      <ul className={styles.pairs}>
        {pairs.map(p => (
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
    </details>
  );
}
