import { useEffect, useId, useRef, useState } from "react";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import styles from "./SuggestionsPanel.module.css";
import Icon from "../ui/Icon.jsx";
import { assistantStatus } from "./assistantStatus.js";

/* The smart assistant, floating over the seating screen (195.5).
 *
 * Owner, 22.12: "העוזר החכם זה אחד מהדברים הכי חזקים שיש לנו… כרגע הוא נמצא
 * בסוף בסוף בסוף בקטן… צריך להיות מין עוזר חכם צף… שברגע שלוחצים עליו זה
 * מקפיץ איזושהי חלונית… מה האופציות שלהם והם יכולים לבחור מתוך האופציות".
 *
 * It was a closed card under the last table (192 SEAT-01) that nobody
 * reached. Now it is a button in the screen's corner that stays while the
 * page scrolls — the score, how many options there are, and a loud state
 * when something is wrong — and a tap opens the options: a bottom sheet on a
 * phone, a panel above the button on a desktop. Choosing one closes the panel
 * and goes through the screen's own apply handler (its confirm, its undo
 * step, its toast); cancelling that confirm brings the panel back.
 *
 * Free chat with it ("או לדבר איתו אפילו") is stage 2 and waits for the
 * owner's approval — there is deliberately no placeholder for it here.
 */

const SEVERITY_ICON = { critical: "alert", warning: "bolt", info: "bulb" };

const SECTION_META = {
  critical:      { label: "לטפל עכשיו",           icon: "alert", style: "critical" },
  fixes:         { label: "תיקונים מוצעים",       icon: "bolt",  style: "fixes" },
  opportunities: { label: "הזדמנויות לשיפור",    icon: "bulb",  style: "opportunities" },
};

// Derive section for suggestions that predate V2 (no section field)
function getSection(s) {
  if (s.section) return s.section;
  if (s.severity === "critical") return "critical";
  if (s.severity === "warning")  return "fixes";
  return "opportunities";
}

function scoreTone(score) {
  if (score === null || score === undefined) return "";
  if (score >= 80) return styles.scoreGood;
  if (score >= 60) return styles.scoreWarn;
  return styles.scoreBad;
}

function AssistantSheet({ titleId, suggestions, qualityScore, status, onChoose, onClose, onRerun, onUndo }) {
  const ref = useRef(null);
  // Unmounted on close, never close()d — the browser's own return of focus
  // never runs then, so the opener gets it back here (192 AV-05).
  useRestoreFocus();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  }, []);

  const groups = ["critical", "fixes", "opportunities"]
    .map(sec => ({ sec, items: suggestions.filter(s => getSection(s) === sec) }))
    .filter(g => g.items.length > 0);

  return (
    <dialog
      ref={ref}
      className={styles.sheet}
      aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === ref.current) onClose(); }}
    >
      <div className={styles.head}>
        <span className={styles.headIcon} aria-hidden="true"><Icon name="sparkle" size={20} /></span>
        <div className={styles.headText}>
          <h2 id={titleId} className={styles.title}>עוזר חכם</h2>
          <p className={styles.sub}>
            {qualityScore !== null && qualityScore !== undefined && (
              <span className={[styles.scoreChip, scoreTone(qualityScore)].join(" ")}>
                ציון ההושבה {qualityScore} מתוך 100
              </span>
            )}
            <span className={[styles.statusChip, styles["status_" + status.tone]].join(" ")}>{status.text}</span>
          </p>
        </div>
        <button type="button" className={styles.close} onClick={onClose} aria-label="סגירת העוזר">
          <Icon name="close" size={18} />
        </button>
      </div>

      <div className={styles.body}>
        {suggestions.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon} aria-hidden="true"><Icon name="check" size={18} /></span>
            <span>לא נמצאו הצעות — ההושבה נראית תקינה.</span>
          </div>
        ) : (
          groups.map(({ sec, items }) => {
            const meta = SECTION_META[sec] || SECTION_META.opportunities;
            return (
              <section key={sec} className={styles.group} aria-label={meta.label}>
                <div className={[styles.groupHeader, styles["groupHeader_" + meta.style]].join(" ")}>
                  <span className={styles.groupIcon} aria-hidden="true"><Icon name={meta.icon} size={15} /></span>
                  <span className={styles.groupLabel}>{meta.label}</span>
                  <span className={styles.groupCount}>{items.length}</span>
                </div>
                <ul className={styles.list}>
                  {items.map(s => (
                    <li key={s.id} className={[styles.row, styles["row_" + s.severity]].join(" ")}>
                      <span className={styles.rowIcon} aria-hidden="true">
                        <Icon name={SEVERITY_ICON[s.severity]} size={14} />
                      </span>
                      <div className={styles.rowContent}>
                        <span className={styles.rowText}>{s.explanation}</span>
                        {s.whyMatters && <span className={styles.rowWhy}>{s.whyMatters}</span>}
                        {s.recommendedAction && <span className={styles.rowAction}>{s.recommendedAction}</span>}
                        {(s.score > 2 || s.violationDelta < 0) && (
                          <div className={styles.rowChips}>
                            {s.score > 2 && <span className={styles.scoreImpactChip}>+{s.score} ציון</span>}
                            {s.violationDelta < 0 && (
                              <span className={styles.violDeltaChip}>
                                {Math.abs(s.violationDelta) === 1 ? "הפרה אחת פחות" : `${Math.abs(s.violationDelta)} הפרות פחות`}
                              </span>
                            )}
                            {s.confidence === "high" && <span className={styles.confidenceChip}>ביטחון גבוה</span>}
                          </div>
                        )}
                      </div>
                      {s.canApply && onChoose && (
                        <button
                          type="button"
                          className={styles.applyBtn}
                          onClick={() => onChoose(s)}
                          // Eleven buttons all named "החילו" (192 AV-13):
                          // the name says WHICH recommendation it applies.
                          aria-label={`החילו: ${s.recommendedAction || s.explanation}`}
                        >
                          החילו
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </div>

      {(onRerun || onUndo) && (
        <div className={styles.foot}>
          {onRerun && (
            <button type="button" className={styles.footBtn} onClick={onRerun}>
              <Icon name="refresh" size={15} /> חשבו מחדש
            </button>
          )}
          {onUndo && (
            <button type="button" className={styles.footBtn} onClick={onUndo}>
              <Icon name="undo" size={15} /> בטלו את השינוי האחרון
            </button>
          )}
        </div>
      )}
      <p className={styles.disclaimer}>כל הצעה מבקשת את אישורכם לפני שהיא מתבצעת, ו&quot;בטלו&quot; מחזיר אותה.</p>
    </dialog>
  );
}

/**
 * @param {object[]}    suggestions   Output of generateSuggestions() — all of it,
 *                                    the violations' own fixes included
 * @param {number|null} qualityScore  Output of computeQualityScore()
 * @param {function}    onApply       async (suggestion) → true when it was applied
 * @param {number}      [problems]    violations on the board right now
 * @param {number}      [waiting]     unseated active rows (0 before any run)
 * @param {function}    [onRerun]     "חשבו מחדש", when a run can help
 * @param {function}    [onUndo]      "בטלו", when there is something to undo
 * @param {boolean}     [busy]        the engine is running: nothing to press
 * @param {boolean}     [hidden]      a drag is in progress: out of the way
 */
export default function SuggestionsPanel({
  suggestions = [], qualityScore = null, onApply, problems = 0, waiting = 0,
  onRerun, onUndo, busy = false, hidden = false,
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();

  if (!suggestions) return null;

  const status = assistantStatus({ suggestions, problems, waiting });
  const hasScore = qualityScore !== null && qualityScore !== undefined;
  const name = ["עוזר חכם", status.text, hasScore ? `ציון ${qualityScore} מתוך 100` : null].filter(Boolean).join(" — ");

  // The confirm that follows lives outside this modal (it would be inert
  // under it), so the panel closes first; a "no" brings it back.
  const choose = async (s) => {
    setOpen(false);
    const applied = await onApply?.(s);
    if (applied === false) setOpen(true);
  };
  const closeThen = (fn) => fn && (() => { setOpen(false); fn(); });

  return (
    <>
      <button
        type="button"
        className={[styles.fab, styles["fab_" + status.tone], hidden ? styles.fabHidden : ""].filter(Boolean).join(" ")}
        data-tour="seating.assistant"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={name}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        <span className={styles.fabIcon} aria-hidden="true">
          <Icon name={status.tone === "bad" || status.tone === "warn" ? "alert" : "sparkle"} size={18} />
        </span>
        <span className={styles.fabLabel}>עוזר חכם</span>
        <span className={styles.fabStatus}>{status.text}</span>
        {hasScore && <span className={[styles.fabScore, scoreTone(qualityScore)].join(" ")}>{qualityScore}</span>}
      </button>
      {/* Never over a run in progress: the panel is modal, so a run can only
          start from outside it, and its options would be stale meanwhile. */}
      {open && !busy && (
        <AssistantSheet
          titleId={titleId}
          suggestions={suggestions}
          qualityScore={qualityScore}
          status={status}
          onChoose={onApply ? choose : undefined}
          onClose={() => setOpen(false)}
          onRerun={closeThen(onRerun)}
          onUndo={closeThen(onUndo)}
        />
      )}
    </>
  );
}
