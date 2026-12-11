import { memo, useEffect, useRef, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { whatsappLink } from "../../data/messageSequence.js";
import { guestCompanionNames } from "../../utils/eventHelpers.js";
import CapBar from "../ui/CapBar.jsx";
import Icon from "../ui/Icon.jsx";
import SideDot from "../ui/SideDot.jsx";
import TableGlyph from "../ui/TableGlyph.jsx";
import TypeTag from "../ui/TypeTag.jsx";
import { isReserve } from "../../utils/tableOrder.js";
import DraggableGuestRow from "./DraggableGuestRow.jsx";
import SeatSelect from "./SeatSelect.jsx";
import { refocusAfterRemoval } from "./useDeferredSelect.js";
import base from "../../styles/screenBase.module.css";
// See the note in DraggableGuestRow.jsx — the card's classes stay in the
// seating screen's module because the drag-state selectors are written there.
import styles from "../../screens/SeatingScreen.module.css";

const waUrl = (phone) => whatsappLink(phone, "");

/* Placeholder geometry for an expanded body that has not been rendered yet.
   The placeholder exists so the page is the right length while its content is
   still off-screen, so being wrong here is not cosmetic: the scrollbar keeps
   growing under the host's thumb as the real bodies swap in.

   These numbers are a FALLBACK for the first estimate of a session, not the
   answer. The real heights are measured off the first body that actually
   renders (measureBody below) and cached, because no hardcoded number can be
   right at two viewport widths: a single-line row is 56px everywhere, but a row
   that carries a companions line is 96-114px at 1280 and 258-312px at 390,
   where that line wraps. The fallbacks below are the 1280px measurements, and
   `node qa/seatingPerf.mjs` prints both them and the live placeholder-vs-real
   error, so the comment is checkable instead of being a promise.

   Every value is the element's full layout footprint — border box plus its own
   margins — because that is what the placeholder has to stand in for. */
const FALLBACK_GEOM = {
  border:   1,    // .tGuestList border-top (box-sizing is border-box)
  padding:  16,   // .tGuestList padding
  actions:  30,   // .tGuestListActions
  empty:    36,   // .emptyInline, the "table is empty" line (35.5 measured)
  add:      62,   // the "add a guest to this table" row, incl. its 6px margin
  row:      56,   // .tGuestRow, single line
  rowSeats: 100,  // .tGuestRow that also carries the named-companions line
};

let geom = FALLBACK_GEOM;
const geomListeners = new Set();
const subscribeGeom = (fn) => { geomListeners.add(fn); return () => geomListeners.delete(fn); };

const outerHeight = (el) => {
  const cs = getComputedStyle(el);
  return el.getBoundingClientRect().height
    + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
};
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/** Read the real geometry off a body that HAS rendered, and tell the
 *  placeholders about it. Cheap, and called from a ResizeObserver callback,
 *  where layout is already clean — so these reads force nothing. */
function measureBody(el) {
  const cs   = getComputedStyle(el);
  const next = { ...geom };
  next.border  = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
  next.padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);

  const rows = [], rowsSeats = [];
  for (const ch of el.children) {
    // .tAddGuestRow first — it also carries .tGuestRow.
    if      (ch.classList.contains(styles.tAddGuestRow))      next.add     = outerHeight(ch);
    else if (ch.classList.contains(styles.tGuestListActions)) next.actions = outerHeight(ch);
    else if (ch.classList.contains(styles.emptyInline))       next.empty   = outerHeight(ch);
    else if (ch.classList.contains(styles.tGuestRow)) {
      (ch.getElementsByClassName(styles.seatNames).length ? rowsSeats : rows).push(outerHeight(ch));
    }
  }
  if (rows.length)      next.row      = mean(rows);
  if (rowsSeats.length) next.rowSeats = mean(rowsSeats);

  // Publish only on a real change, so a resize storm does not re-render the
  // whole board for a rounding difference.
  if (Object.keys(next).some(k => Math.abs(next[k] - geom[k]) > 0.5)) {
    geom = next;
    geomListeners.forEach(fn => fn());
  }
}

function estimateBodyHeight(guests, canAdd) {
  let h = geom.border + geom.padding + (guests.length > 0 ? geom.actions : geom.empty);
  // The tall-row test has to be the SAME test the render uses. It used to be
  // `count > 1`, and the render's is now "does this row have named companions" —
  // a party of four with nobody named renders one line, so estimating it at
  // rowSeats would promise a placeholder ~44px too tall at 1280 and ~230px too
  // tall at 390, on every such card. qa/seatingPerf.mjs measures that error.
  for (const g of guests) h += guestCompanionNames(g).length > 0 ? geom.rowSeats : geom.row;
  return h + (canAdd ? geom.add : 0);
}

/**
 * One table card on the seating screen.
 *
 * Two things this component exists for:
 *
 * 1. **memo.** Expansion is per-table now, so a click on one card must not cost
 *    a re-render of the other 39. Every prop is either a primitive or a value
 *    the screen memoises, so the untouched cards bail out of rendering.
 *
 * 2. **The body is only built when it is near the viewport.** Measured at 400
 *    guests / 40 tables, opening every card built 24,900 DOM nodes in one go
 *    and took 2.4 s to paint. An expanded card that is 3,000px down the page
 *    renders a placeholder of its computed height instead, and swaps in the
 *    real rows when the scroll gets close. The swap is ONE-WAY: once a body has
 *    been built it stays, so scrolling back up never re-runs the work and never
 *    moves content the host is looking at.
 */
function TableCard({
  table, cardKey, guests, seats, expanded, locked, hasViolation, runKey,
  // `anyWaiting` and two getters, not the waiting list and the seat map
  // themselves: both change on every seat, and as props they re-rendered
  // every card on the board for each one (192 P-02). The pickers read them
  // through the getters when they are touched.
  tables, anyWaiting, getWaiting, getSeats, lockedGuests,
  activeId, draggedSeats,
  sideLabel,
  onToggle, onRename, onClearTable, onToggleTableLock, onToggleGuestLock, onAssign,
}) {
  const { setNodeRef, isOver: isDragOver } = useDroppable({ id: "table-" + table.id });

  const [draft, setDraft] = useState(null);        // null = not renaming
  const isRenaming = draft !== null;

  const commitRename = () => {
    if (draft === null) return;
    if (onRename(table.id, draft)) setDraft(null);
  };

  const isCapOver    = seats > table.capacity;
  const pct          = table.capacity > 0 ? seats / table.capacity : 0;
  const staticBorder = isCapOver ? "var(--red)" : hasViolation ? "var(--warn)" : "var(--border)";
  const isDragSame    = !!activeId && guests.some(g => g.id === activeId);
  const wouldOverflow = !!activeId && !isDragSame && (seats + draggedSeats > table.capacity);
  const canAddGuest   = anyWaiting && seats < table.capacity;

  // ── Deferred body ───────────────────────────────────────────────────────
  // Initial value covers a runtime without IntersectionObserver: there the body
  // simply renders, rather than never appearing.
  const [bodyBuilt, setBodyBuilt] = useState(() => typeof IntersectionObserver !== "function");
  const [, redrawPlaceholder]     = useState(0);
  const placeholderRef = useRef(null);
  const bodyRef        = useRef(null);

  useEffect(() => {
    if (!expanded || bodyBuilt) return;
    const el = placeholderRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some(e => e.isIntersecting)) setBodyBuilt(true); },
      // A screen's worth of lead time, so the rows exist before they are looked at.
      { rootMargin: "800px 0px" }
    );
    io.observe(el);
    // Only a card standing in for a body it has not built cares that the
    // geometry was measured better, so only that card listens — and it listens
    // from the effect it already has. A useSyncExternalStore on every card
    // costs 200 ms of the "פתחו הכל" click at 40 tables, measured; this costs
    // nothing on the cards that are collapsed or already built.
    const stopListening = subscribeGeom(() => redrawPlaceholder(v => v + 1));
    return () => { io.disconnect(); stopListening(); };
  }, [expanded, bodyBuilt]);

  // A card that HAS a body is the only honest source for what a row costs, so
  // every open one reports its geometry back to the placeholders. Re-reading it
  // on resize is the point: the same row is 56px tall on a desktop and 300px on
  // a phone, where the companions line wraps.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    measureBody(el);
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => measureBody(el));
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, bodyBuilt]);

  const stop = (e) => e.stopPropagation();
  // Moving a guest off this card removes their row, and focus fell to <body>.
  // It goes to the next row's select, or to this card's header (AX2).
  const toggleRef = useRef(null);

  return (
    <div
      ref={setNodeRef}
      className={[
        styles.tCard,
        activeId && !isDragSame && !wouldOverflow && !isDragOver ? styles.tCardDragReady : "",
        activeId && !isDragSame && wouldOverflow  && !isDragOver ? styles.tCardDragBlocked : "",
        isDragOver && !wouldOverflow ? styles.tCardDropOver : "",
        isDragOver && wouldOverflow  ? styles.tCardDropBlocked : "",
      ].filter(Boolean).join(" ")}
      style={{
        borderColor: activeId ? undefined : staticBorder,
        background:  activeId ? undefined : (isCapOver ? "var(--red-bg)" : undefined),
      }}
    >
      <div className={styles.tCardHead}>
        {/* The whole header stays one big expand/collapse target, but the name
            inside it is now its own control and a button cannot nest a button.
            So the toggle is a sibling stretched under the header content; the
            content is pointer-transparent and only the rename control opts in. */}
        <button
          ref={toggleRef}
          type="button"
          className={styles.tCardToggle}
          aria-expanded={expanded}
          aria-label={(expanded ? "סגרו את " : "פתחו את ") + table.name}
          /* The CARD's key, not the table's id — see tableCardKeys(). Everything
             else on this card still addresses the table by table.id. */
          onClick={() => onToggle(cardKey)}
        />
        <div className={styles.tCardLeft}>
          {/* The table drawn as it is, with a seat per place and the taken ones
              filled — so the card answers "how full is this" before any number
              is read. */}
          <TableGlyph
            key={runKey}
            shape={table.shape}
            capacity={table.capacity}
            taken={seats}
            size={46}
            animate={runKey > 0}
            className={styles.tCardGlyph}
          />
          <div className={styles.tCardMeta}>
            <div className={styles.tCardName}>
              {isRenaming ? (
                <input
                  className={styles.tCardNameInput}
                  value={draft}
                  autoFocus
                  aria-label="שם השולחן"
                  maxLength={40}
                  onPointerDown={stop}
                  onChange={e => setDraft(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={e => {
                    if (e.key === "Enter")  { e.preventDefault(); commitRename(); }
                    if (e.key === "Escape") { e.preventDefault(); setDraft(null); }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className={styles.tCardNameBtn}
                  title="לחצו לשינוי שם השולחן"
                  onPointerDown={stop}
                  onClick={(e) => { e.stopPropagation(); setDraft(table.name); }}
                >
                  <span className={styles.tCardNameText}>{table.name}</span>
                  <Icon name="edit" size={13} className={styles.tCardNamePencil} />
                </button>
              )}
              {!isCapOver && seats >= table.capacity && table.capacity > 0 && (
                <span className={styles.tCardStar} title="שולחן מלא">✦</span>
              )}
              {table.type !== "regular" && <TypeTag type={table.type} />}
              {isReserve(table) && <TypeTag type="reserve" />}
              {locked                 && <span className={styles.tCardBadgeLock}><Icon name="lock" size={13} /></span>}
              {isCapOver              && <span className={styles.tCardBadgeRed}>חריגה!</span>}
              {hasViolation && !isCapOver && <span className={styles.tCardBadgeViol}>הפרה</span>}
            </div>
            {guests.length === 0 && (
              <div className={styles.tCardEmpty}>{table.capacity} מקומות פנויים</div>
            )}
            {guests.length > 0 && (
              <div className={styles.tChipRow}>
                {["bride", "groom"].map(side => {
                  const n = guests.filter(g => g.side === side).length;
                  if (!n) return null;
                  // The side in words, not by colour alone (192 AV-11): the
                  // two dots are ΔE 7 apart for a protan or deutan host. The
                  // name without "צד", which the chip has no room for.
                  const label = sideLabel(side);
                  return (
                    <span
                      key={side}
                      className={[styles.tChip, side === "bride" ? styles.tChipBride : styles.tChipGroom].join(" ")}
                      title={`${label}: ${n}`}
                    >
                      <SideDot side={side} /> {label.replace(/^צד\s+/, "")} {n}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <div className={styles.tCardRight}>
          <CapBar filled={seats} capacity={table.capacity} isOver={isCapOver} />
          <span
            className={styles.tCardCount}
            style={{
              color: isCapOver ? "var(--red)" : pct >= 0.85 ? "var(--warn)" : seats > 0 ? "var(--text)" : "var(--muted)"
            }}
          >
            {seats}/{table.capacity}
            <span className={styles.tCardCapLabel}> מקומות</span>
          </span>
          {pct >= 0.8 && pct < 1 && !isCapOver && (
            <span className={styles.tCardNearCap}>
              {table.capacity - seats} נותרו
            </span>
          )}
          <span className={styles.tCardChevron}><Icon name={expanded ? "chevronUp" : "chevronDown"} size={13} /></span>
        </div>
      </div>

      {expanded && !bodyBuilt && (
        <div
          ref={placeholderRef}
          className={styles.tGuestListPending}
          style={{ height: estimateBodyHeight(guests, canAddGuest) }}
          aria-hidden="true"
        />
      )}

      {expanded && bodyBuilt && (
        <div className={styles.tGuestList} ref={bodyRef}>
          {guests.length > 0 && (
            <div className={styles.tGuestListActions}>
              <button
                className={styles.tClearTableBtn}
                onPointerDown={stop}
                onClick={e => { e.stopPropagation(); onClearTable(table.id); }}
              >
                <Icon name="close" size={13} /> פנו שולחן
              </button>
              <button
                className={[styles.tTableLockBtn, locked ? styles.tTableLockBtnActive : ""].filter(Boolean).join(" ")}
                onPointerDown={stop}
                onClick={e => { e.stopPropagation(); onToggleTableLock(table.id); }}
                title={locked ? "בטלו נעילת שולחן — יוכל לקבל הצעות מהעוזר החכם" : "נעלו שולחן — לא יוצעו שינויים לשולחן זה"}
              >
                {locked ? <><Icon name="lock" /> שולחן נעול</> : <><Icon name="unlock" /> נעלו שולחן</>}
              </button>
            </div>
          )}
          {guests.length === 0 && (
            <span className={styles.emptyInline}>שולחן ריק — גררו אורח לכאן, או בחרו מהממתינים</span>
          )}
          {guests.map(g => {
            const isLockedGuest = lockedGuests.has(g.id);
            const wa = g.phone ? waUrl(g.phone) : null;
            return (
              <DraggableGuestRow key={g.id} guestId={g.id} className={styles.tGuestRow}>
                <SideDot side={g.side} label={sideLabel(g.side)} />
                {/* A basis, not `flex: 1`. With flex-basis 0 this block's scaled
                    shrink factor is 0, so it soaked up every pixel the row was
                    short and collapsed to 6px — see the note on .tGuestRow. */}
                <div className={base.gInfo} style={{ flex: "1 1 140px" }}>
                  <span className={base.gName}>
                    {g.name}
                    {isLockedGuest && (
                      <span className={styles.tGuestLockedBadge} title="אורח נעול — לא יוצע להזזה"><Icon name="lock" size={12} /></span>
                    )}
                  </span>
                  <span className={base.gMeta}>
                    {g.group}{(g.count || 1) > 1 ? " · " + g.count + " מקומות" : ""}
                  </span>
                  {/* Companions by their own names. guestSeatNames() — which
                      the print and place-card paths still use — would repeat
                      "טל שוורץ" inside every entry of a row whose first line
                      IS "טל שוורץ". See guestCompanionNames(). */}
                  {guestCompanionNames(g).length > 0 && (
                    <span className={styles.seatNames}>
                      {guestCompanionNames(g).join("  ·  ")}
                    </span>
                  )}
                </div>
                {/* One actions line, the same slots in every row (192 SEAT-12,
                    M-10): picker, lock, WhatsApp, remove. The WhatsApp link
                    only exists for a guest with a phone, and without it the
                    others shifted — a thumb on the lock's place in one row
                    took the next guest off the table. Its slot stays. */}
                <div className={styles.tGuestActions}>
                  <SeatSelect
                    className={[base.select, base.selectInline].join(" ")}
                    value={table.id}
                    aria-label={"השולחן של " + g.name}
                    onPointerDown={stop}
                    // Every other table, built when the picker is touched —
                    // 150 options per seated guest on an open card (192 P-01).
                    options={() => (
                      <optgroup label="העבירו לשולחן אחר">
                        {tables.filter(ot => ot.id !== table.id).map(ot => {
                          const otSeats = getSeats(ot.id);
                          const full    = otSeats + (g.count || 1) > ot.capacity;
                          return (
                            <option key={ot.id} value={ot.id} disabled={full}>
                              {`${ot.name} (${otSeats} מתוך ${ot.capacity})${full ? " — מלא" : ""}`}
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                    onCommit={(val, el) => {
                      refocusAfterRemoval(el, bodyRef.current, "select[data-seat-select]", toggleRef.current);
                      if (val === "__remove__")   onAssign(g.id, null);
                      else if (val !== table.id)  onAssign(g.id, val);
                    }}
                  >
                    <option value={table.id}>{table.name} (כאן)</option>
                    <option value="__remove__">הסירו מהשולחן</option>
                  </SeatSelect>
                  <button
                    type="button"
                    className={[styles.tGuestLockBtn, isLockedGuest ? styles.tGuestLockBtnActive : ""].filter(Boolean).join(" ")}
                    onPointerDown={stop}
                    onClick={e => { e.stopPropagation(); onToggleGuestLock(g.id); }}
                    aria-pressed={isLockedGuest}
                    aria-label={(isLockedGuest ? "בטלו את הנעילה של " : "נעלו את ") + g.name}
                    title={isLockedGuest ? "בטלו נעילה — האורח יוכל לקבל הצעות" : "נעלו אורח — לא יוצע להזזה על-ידי העוזר החכם"}
                  >
                    <Icon name={isLockedGuest ? "lock" : "unlock"} size={14} />
                  </button>
                  {wa ? (
                    <a
                      href={wa}
                      className={styles.tGuestWaBtn}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={"WhatsApp ל" + g.name}
                      title={"WhatsApp: " + g.phone}
                      onPointerDown={stop}
                    ><Icon name="chat" size={16} /></a>
                  ) : (
                    <span className={styles.tGuestWaSlot} aria-hidden="true" />
                  )}
                  {/* Words and an x, not the ↶ of the main "בטלו" (SEAT-12). */}
                  <button
                    type="button"
                    className={styles.tGuestRemoveBtn}
                    onPointerDown={stop}
                    onClick={e => { e.stopPropagation(); onAssign(g.id, null); }}
                    aria-label={"החזירו את " + g.name + " לרשימת הממתינים"}
                    title="החזירו לרשימת הממתינים"
                  ><Icon name="close" size={13} /><span>הסירו</span></button>
                </div>
              </DraggableGuestRow>
            );
          })}

          {canAddGuest && (
            <div className={[styles.tGuestRow, styles.tAddGuestRow].join(" ")}>
              <span className={base.gMeta} style={{ flex: 1, color: "var(--text2)" }}>הוסיפו אורח לשולחן זה:</span>
              <SeatSelect
                className={[base.select, base.selectInline].join(" ")}
                value=""
                aria-label={"הוסיפו אורח ל" + table.name}
                options={() => getWaiting().map(g => {
                  const full = seats + (g.count || 1) > table.capacity;
                  return (
                    <option key={g.id} value={g.id} disabled={full}>
                      {`${g.name} (${sideLabel(g.side)}${(g.count || 1) > 1 ? ` · ${g.count}` : ""})${full ? " — לא נכנס" : ""}`}
                    </option>
                  );
                })}
                onCommit={(v, el) => {
                  if (!v) return;
                  // The table can fill up, and then this row goes away too.
                  refocusAfterRemoval(el, bodyRef.current, "select[data-seat-select]", toggleRef.current);
                  onAssign(v, table.id);
                }}
              >
                <option value="">— בחרו מהממתינים —</option>
              </SeatSelect>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* Shallow, except `guests`, compared row by row: the screen regroups the
   guests by table on every seat change, so every card was handed a NEW array
   with the same rows in it — and every card on the board re-rendered for one
   guest seated somewhere else (192 P-02). */
function sameProps(a, b) {
  for (const k in a) {
    if (k === "guests") {
      const x = a.guests, y = b.guests;
      if (x !== y && (x.length !== y.length || x.some((g, i) => g !== y[i]))) return false;
    } else if (a[k] !== b[k]) return false;
  }
  return Object.keys(a).length === Object.keys(b).length;
}

export default memo(TableCard, sameProps);
