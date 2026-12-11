import { useMemo, useState } from "react";
import Icon from "../ui/Icon.jsx";
import {
  editImportRow, removeImportRow, importSummary, readyImportRows, IMPORT_WARNINGS, isFlagged,
} from "../../utils/importReview.js";
import base from "../../styles/screenBase.module.css";
import styles from "./ImportReview.module.css";

/**
 * "This is what I understood" — the step between pasting a list and having it.
 *
 * The owner's objection to the paste feature was that if it cannot match a main
 * name to a main name, companions to companions and the phone to the phone,
 * then importing a list is irrelevant and only makes a mess. The parser is now
 * measured at 19 of 19 realistic lines, up from 8 — but a parser on free text
 * is never 100%, because Israeli guest lists have no format. They are a
 * WhatsApp thread, a spreadsheet column, a note typed one-handed.
 *
 * So this screen is the actual answer. A wrong guess stops being a mess the
 * host discovers a week before the event and becomes two seconds of typing,
 * because they see it while the list is still in their hands. It also means we
 * never have to ask anyone to reformat a list they already have — which is the
 * request that would have killed the feature outright.
 *
 * A card per row rather than a table: this is read on a phone, and four columns
 * at 390px is four unreadable columns. Compact since 192 (G-03): the phone and
 * the seats share a line, the companions' box appears only for a row with
 * companions, and the list scrolls with the PAGE — it was a 398px box inside
 * the page on an iPhone, one card at a time — while the confirm bar stays at
 * the bottom of the screen.
 *
 * `onConfirm(skipDuplicates)` — whether to leave out the rows already on the
 * list (G-04), which is the default whenever there are any.
 */
export default function ImportReview({ rows, existingGuests, onChange, onConfirm, onCancel, disabled, sideLabel, note }) {
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const all = useMemo(() => importSummary(readyImportRows(rows)), [rows]);
  const summary = useMemo(() => importSummary(readyImportRows(rows, { skipDuplicates })), [rows, skipDuplicates]);

  const edit   = (id, patch) => onChange(editImportRow(rows, id, patch, existingGuests));
  // existingGuests here too: removing the first of two identical rows has to
  // clear the duplicate flag from the second, and that means re-deriving the
  // warnings against the same baseline the build used.
  const remove = (id)        => onChange(removeImportRow(rows, id, existingGuests));

  if (!rows.length) return null;

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        {/* h2: it sits under the page's h1 (PageHeader, since 108). As h3 it
            skipped a level (29.9 review). Its size is .title's. */}
        <h2 className={styles.title}>ככה הבנתי את הרשימה</h2>
        <p className={styles.sub}>
          עברו ותקנו מה שצריך — שום דבר לא נכנס לרשימת האורחים עד שתאשרו.
          {all.flagged > 0 && (
            <> {" "}<strong className={styles.flagged}>{all.flagged === 1 ? "שורה אחת מסומנת" : `${all.flagged} שורות מסומנות`}</strong> — כדאי להסתכל עליהן.</>
          )}
        </p>
        {all.missingNames > 0 && (
          <p className={styles.sub}>
            {all.missingNames === 1 ? "לשורה אחת" : `ל-${all.missingNames} שורות`} חסרים שמות של מי שמצטרף — אפשר להשלים אחר כך, בעריכת האורח.
          </p>
        )}
        {note && <p className={styles.aiNote}>{note}</p>}
        {all.duplicates > 0 && (
          <label className={styles.toggle}>
            <input type="checkbox" checked={skipDuplicates} onChange={e => setSkipDuplicates(e.target.checked)} />
            <span>לא להוסיף את מי שכבר ברשימה ({all.duplicates})</span>
          </label>
        )}
        {all.flagged > 0 && all.flagged < rows.length && (
          <label className={styles.toggle}>
            <input type="checkbox" checked={onlyFlagged} onChange={e => setOnlyFlagged(e.target.checked)} />
            <span>להציג רק את השורות המסומנות ({all.flagged})</span>
          </label>
        )}
      </div>

      <ul className={styles.rows}>
        {rows.map((r, i) => {
          if (onlyFlagged && !isFlagged(r)) return null;
          const loud = (r.warnings || []).filter(w => IMPORT_WARNINGS[w]?.tone === "warn");
          const quiet = (r.warnings || []).filter(w => IMPORT_WARNINGS[w]?.tone === "names");
          const skipped = skipDuplicates && (r.warnings || []).includes("duplicate");
          return (
            <li key={r.id} className={[styles.row, loud.length ? styles.rowWarn : "", skipped ? styles.rowSkipped : ""].filter(Boolean).join(" ")}>
              <div className={styles.rowTop}>
                <span className={styles.num} aria-hidden="true">{i + 1}</span>
                <input
                  className={[base.input, styles.nameInput].join(" ")}
                  value={r.name}
                  placeholder="שם האורח"
                  aria-label={`שם, שורה ${i + 1}`}
                  onChange={e => edit(r.id, { name: e.target.value })}
                />
                <button
                  type="button"
                  className={styles.removeBtn}
                  aria-label={`הסירו את ${r.name || "השורה"} מהייבוא`}
                  onClick={() => remove(r.id)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>

              <div className={styles.rowFields}>
                <label className={[styles.field, styles.fieldPhone].join(" ")}>
                  <span className={styles.fieldLabel}>טלפון</span>
                  {/* Shown AS TYPED while typing, read on leaving the box
                      (192, G-07); written left to right like every phone. */}
                  <input
                    className={[base.input, styles.smallInput].join(" ")}
                    value={r.phoneDraft ?? r.phone}
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    autoComplete="off"
                    placeholder="—"
                    onChange={e => edit(r.id, { phone: e.target.value, typing: true })}
                    onBlur={() => { if (r.phoneDraft !== undefined) edit(r.id, { phone: r.phoneDraft }); }}
                  />
                </label>
                <label className={[styles.field, styles.fieldSeats].join(" ")}>
                  <span className={styles.fieldLabel}>מקומות</span>
                  <input
                    className={[base.input, styles.seatsInput].join(" ")}
                    value={r.countDraft ?? r.count}
                    inputMode="numeric"
                    onChange={e => edit(r.id, { count: e.target.value, typing: true })}
                    onBlur={() => edit(r.id, { count: r.count })}
                  />
                </label>
                {/* Only for a row that has companions — a disabled "אין" box
                    on every single was a line of nothing on a phone. */}
                {r.count > 1 && (
                  <label className={[styles.field, styles.fieldWide].join(" ")}>
                    <span className={styles.fieldLabel}>
                      שמות המצטרפים
                      <span className={styles.fieldHint}> · {r.count - 1 === 1 ? "מקום אחד" : `${r.count - 1} מקומות`}</span>
                    </span>
                    <input
                      className={[base.input, styles.smallInput].join(" ")}
                      value={r.companionsText ?? (r.companions || []).join(", ")}
                      placeholder="מופרדים בפסיק"
                      onChange={e => edit(r.id, { companionsText: e.target.value })}
                    />
                  </label>
                )}
              </div>

              {/* From a spreadsheet (153): the side, group and notes the file
                  gave this row, so the host sees them before they land. */}
              {(r.side || r.group || r.notes) && (
                <p className={styles.meta}>
                  {[r.side && sideLabel ? sideLabel(r.side) : "", r.group || "", r.notes || ""].filter(Boolean).join(" · ")}
                </p>
              )}

              {(loud.length > 0 || quiet.length > 0 || skipped) && (
                <div className={styles.flags}>
                  {loud.map(w => (
                    <span key={w} className={styles.flag}>
                      <Icon name="alert" size={12} /> {IMPORT_WARNINGS[w].label}
                    </span>
                  ))}
                  {quiet.map(w => <span key={w} className={styles.flagQuiet}>{IMPORT_WARNINGS[w].label}</span>)}
                  {skipped && <span className={styles.flagQuiet}>לא יתווסף</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className={[base.formActions, styles.actions].join(" ")}>
        <button
          className={[base.btnPrimary, base.btnWrap].join(" ")}
          onClick={() => onConfirm(all.duplicates > 0 && skipDuplicates)}
          disabled={disabled || summary.rows === 0}
        >
          {/* "+ הוסיפו 1 אורחים" — one guest is singular (stage D list). */}
          {summary.rows === 0 && all.rows > 0 ? "כולם כבר ברשימה"
            : summary.rows === 1 ? "+ הוסיפו אורח אחד" : `+ הוסיפו ${summary.rows} אורחים`}
          {summary.seats > summary.rows ? ` · ${summary.seats} מקומות` : ""}
          {summary.withPhone > 0 ? ` · ${summary.withPhone} עם טלפון` : ""}
        </button>
        <button className={base.btnSecondary} onClick={onCancel}>חזרה לרשימה</button>
      </div>
    </div>
  );
}
