import { Fragment, memo, useMemo, useState } from "react";
import SideDot from "../ui/SideDot.jsx";
import DraggableGuestRow from "./DraggableGuestRow.jsx";
import SeatSelect from "./SeatSelect.jsx";
import base from "../../styles/screenBase.module.css";
// The seating screen's stylesheet — see the note in DraggableGuestRow.jsx.
import styles from "../../screens/SeatingScreen.module.css";

/** How many waiting rows are on the page before "הציגו עוד" (8 on a phone). */
export const WAITING_PAGE = 12;

/**
 * The "ממתינים לשיבוץ" rows (192).
 *
 * A page at a time, in the page's own scroll. It used to be every waiting row
 * inside a box that scrolled by itself with overscroll-behavior: contain —
 * 352-365px of a 664px phone screen in which a swipe moved the list and never
 * the page (SEAT-02, M-05), showing ~2 rows of 156px each (SEAT-03), and each
 * row carried a 151-option <select>: 39,109 <option>s on a 1,000-row event
 * (P-01). Twelve compact rows, then a button for the next twelve; seating one
 * pulls the next one up, so the list being worked stays where the thumb is.
 *
 * @param {object[]} unassigned   rows with no table (active only)
 * @param {object[]} tablesShown  tables in number order
 * @param {Map}      seatsByTable chairs taken per table
 * @param {(side:string)=>string} sideLabel
 * @param {(guest:object, tableId:string, el:HTMLSelectElement)=>void} onSeat
 */
function WaitingList({ unassigned, tablesShown, seatsByTable, sideLabel, onSeat, pageSize = WAITING_PAGE }) {
  const [extra, setExtra] = useState(0);
  const limit = pageSize + extra;

  // normalizeEvent does not normalise guest rows, so a legacy or hand-edited
  // guest can arrive with no `side` and no `name`. localeCompare on undefined
  // threw and took the whole seating screen down with it.
  const sorted = useMemo(() => [...unassigned].sort((a, b) =>
    (a.side || "") !== (b.side || "")
      ? (a.side || "").localeCompare(b.side || "")
      : (a.name || "").localeCompare(b.name || "", "he")
  ), [unassigned]);

  // Per side, over the whole list — the separator says how many are waiting
  // on that side, not how many are on screen.
  const sideCounts = useMemo(() => {
    const m = new Map();
    for (const g of unassigned) m.set(g.side, (m.get(g.side) || 0) + 1);
    return m;
  }, [unassigned]);

  const shown = sorted.slice(0, limit);
  const hidden = sorted.length - shown.length;

  return (
    <>
      <div className={[base.gList, styles.unassignedList].join(" ")}>
        {shown.map((g, i) => {
          const showSep = i === 0 || shown[i - 1].side !== g.side;
          const meta = [g.group, (g.count || 1) > 1 ? g.count + " מקומות" : ""].filter(Boolean).join(" · ");
          return (
            <Fragment key={g.id}>
              {showSep && (
                <div className={styles.unassignedSideLabel}>
                  <SideDot side={g.side} />
                  <span>{sideLabel(g.side)}</span>
                  <span className={styles.unassignedSideCount}>{sideCounts.get(g.side) || 0}</span>
                </div>
              )}
              <DraggableGuestRow guestId={g.id} className={[base.gRow, styles.waitRow].join(" ")}>
                <span className={styles.waitDot}><SideDot side={g.side} /></span>
                <div className={[base.gInfo, styles.waitInfo].join(" ")}>
                  <span className={base.gName} title={g.name}>{g.name}</span>
                  {meta && <span className={base.gMeta}>{meta}</span>}
                </div>
                {/* Commits on a deliberate choice, not on ArrowDown; focus
                    then goes to the next waiting guest instead of <body>
                    (AX2). */}
                <SeatSelect
                  className={[base.select, base.selectInline, styles.waitSelect].join(" ")}
                  value=""
                  aria-label={`שבצו את ${g.name} לשולחן`}
                  onPointerDown={e => e.stopPropagation()}
                  onCommit={(v, el) => { if (v) onSeat(g, v, el); }}
                  options={() => tablesShown.map(t => {
                    const seats = seatsByTable.get(t.id) || 0;
                    const full  = seats + (g.count || 1) > t.capacity;
                    // One string, not six text nodes per option.
                    return (
                      <option key={t.id} value={t.id} disabled={full}>
                        {`${t.name} (${seats} מתוך ${t.capacity})${full ? " — מלא" : ""}`}
                      </option>
                    );
                  })}
                >
                  <option value="">שבצו לשולחן…</option>
                </SeatSelect>
              </DraggableGuestRow>
            </Fragment>
          );
        })}
      </div>
      {hidden > 0 && (
        <button
          type="button"
          className={styles.waitMore}
          onClick={() => setExtra(x => x + pageSize)}
        >
          {`הציגו עוד ${Math.min(hidden, pageSize)} (מוצגים ${shown.length} מתוך ${sorted.length})`}
        </button>
      )}
    </>
  );
}

/* memo (192 P-02): the screen re-renders for a confirm dialog, a card opened,
   a drag starting — none of which changes a waiting row. Every prop is
   memoised or a primitive in SeatingScreen, so those renders stop here. */
export default memo(WaitingList);
