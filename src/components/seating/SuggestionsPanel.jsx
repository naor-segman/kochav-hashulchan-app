import { useState } from "react";
import styles from "./SuggestionsPanel.module.css";
import Icon from "../ui/Icon.jsx";

const SEVERITY_ICON = { critical: "alert", warning: "bolt", info: "bulb" };

const SECTION_META = {
  critical:      { label: "בעיות קריטיות",       icon: "alert", style: "critical" },
  fixes:         { label: "תיקונים מוצעים",       icon: "bolt", style: "fixes"    },
  opportunities: { label: "הזדמנויות לשיפור",    icon: "bulb", style: "opportunities" },
};

// Derive section for suggestions that predate V2 (no section field)
function getSection(s) {
  if (s.section) return s.section;
  if (s.severity === "critical") return "critical";
  if (s.severity === "warning")  return "fixes";
  return "opportunities";
}

function scoreColorClass(score) {
  if (score === null) return "";
  if (score >= 80) return styles.scoreGood;
  if (score >= 60) return styles.scoreWarn;
  return styles.scoreBad;
}

/**
 * @param {object[]}    suggestions   Output of generateSuggestions()
 * @param {number|null} qualityScore  Output of computeQualityScore()
 * @param {function}    onApply       Called with suggestion when "החל" is clicked
 * @param {boolean}     [open]        Controlled open state (with onOpenChange)
 * @param {function}    [onOpenChange]
 *
 * Closed until the host opens it (192 SEAT-01, M-04). It used to open itself
 * whenever anything was critical — which on a real plan is always — and stood
 * 1,939px tall between the run button and the tables on a phone (3,859px on a
 * 1,000-row event). The header still says how many recommendations there are
 * and how urgent; the problems themselves are listed, with their one-tap
 * fixes, in the violations card above the board.
 */
export default function SuggestionsPanel({ suggestions = [], qualityScore = null, onApply, open: openProp, onOpenChange }) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (fn) => {
    const next = typeof fn === "function" ? fn(open) : fn;
    if (onOpenChange) onOpenChange(next);
    else setOpenState(next);
  };

  if (!suggestions) return null;

  const criticalCount = suggestions.filter(s => s.severity === "critical").length;
  const warningCount  = suggestions.filter(s => s.severity === "warning").length;

  const countLabel = suggestions.length === 0
    ? "הכל תקין"
    : suggestions.length === 1
    ? "המלצה אחת"
    : `${suggestions.length} המלצות`;

  // Build section groups — only sections that have items
  const groups = ["critical", "fixes", "opportunities"]
    .map(sec => ({ sec, items: suggestions.filter(s => getSection(s) === sec) }))
    .filter(g => g.items.length > 0);

  return (
    <div className={styles.panel}>
      {/* ── Toggle header ── */}
      <button
        className={styles.toggle}
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
      >
        <div className={styles.toggleLeft}>
          <span className={styles.toggleIcon}>✦</span>
          <span className={styles.toggleTitle}>עוזר חכם</span>
          <span
            className={[
              styles.toggleBadge,
              criticalCount > 0 ? styles.toggleBadgeCrit :
              warningCount  > 0 ? styles.toggleBadgeWarn :
              suggestions.length === 0 ? styles.toggleBadgeOk : styles.toggleBadgeInfo,
            ].join(" ")}
          >
            {countLabel}
          </span>
          {qualityScore !== null && (
            <span className={[styles.scoreChip, scoreColorClass(qualityScore)].join(" ")}>
              ציון {qualityScore}/100
            </span>
          )}
        </div>
        <span className={styles.toggleChevron} aria-hidden="true">
          <Icon name={open ? "chevronUp" : "chevronDown"} size={16} />
        </span>
      </button>

      {/* ── Body ── */}
      {open && (
        <div className={styles.body}>
          {suggestions.length === 0 ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyIcon}>✓</span>
              <span>לא נמצאו המלצות — ההושבה נראית תקינה.</span>
            </div>
          ) : (
            groups.map(({ sec, items }) => {
              const meta = SECTION_META[sec] || SECTION_META.opportunities;
              return (
                <div key={sec} className={styles.group}>
                  {/* Section header */}
                  <div className={[styles.groupHeader, styles["groupHeader_" + meta.style]].join(" ")}>
                    <span className={styles.groupIcon} aria-hidden="true"><Icon name={meta.icon} size={15} /></span>
                    <span className={styles.groupLabel}>{meta.label}</span>
                    <span className={styles.groupCount}>{items.length}</span>
                  </div>

                  {/* Suggestion rows */}
                  <ul className={styles.list}>
                    {items.map(s => (
                      <li
                        key={s.id}
                        className={[styles.row, styles["row_" + s.severity]].join(" ")}
                      >
                        <span className={styles.rowIcon} aria-hidden="true">
                          <Icon name={SEVERITY_ICON[s.severity]} size={14} />
                        </span>
                        <div className={styles.rowContent}>
                          <span className={styles.rowText}>{s.explanation}</span>
                          {s.whyMatters && (
                            <span className={styles.rowWhy}>{s.whyMatters}</span>
                          )}
                          {s.recommendedAction && (
                            <span className={styles.rowAction}>{s.recommendedAction}</span>
                          )}
                          {/* Score / confidence chips */}
                          {(s.score > 2 || s.violationDelta < 0) && (
                            <div className={styles.rowChips}>
                              {s.score > 2 && (
                                <span className={styles.scoreImpactChip}>
                                  +{s.score} ציון
                                </span>
                              )}
                              {s.violationDelta < 0 && (
                                <span className={styles.violDeltaChip}>
                                  {Math.abs(s.violationDelta) === 1 ? "הפרה אחת פחות" : `${Math.abs(s.violationDelta)} הפרות פחות`}
                                </span>
                              )}
                              {s.confidence === "high" && (
                                <span className={styles.confidenceChip}>ביטחון גבוה</span>
                              )}
                            </div>
                          )}
                        </div>
                        {s.canApply && onApply && (
                          <button
                            className={styles.applyBtn}
                            onClick={() => onApply(s)}
                            // Eleven buttons all named "החילו" (192 AV-13):
                            // the name says WHICH recommendation it applies.
                            aria-label={`החילו: ${s.recommendedAction || s.explanation}`}
                            title="החילו פעולה זו (תוצג בקשת אישור לפני הביצוע)"
                          >
                            החילו
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })
          )}
          <p className={styles.disclaimer}>
            ההצעות הן מידע בלבד — כל החלה מצריכה אישורכם.
          </p>
        </div>
      )}
    </div>
  );
}
