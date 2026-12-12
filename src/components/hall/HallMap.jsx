import { useEffect, useRef, useState } from "react";
import MapTable from "../floorplan/MapTable.jsx";
import Icon from "../ui/Icon.jsx";
import { glyphLabel } from "../../utils/glyphLabel.js";
import { preferenceText } from "../../utils/tablePreference.js";
import { venueElement } from "../../data/constants.js";
import { hallLayout } from "./hallLayout.js";
import { placeFixtures } from "./fixtureLayout.js";
import { bounds } from "../floorplan/mapTableGeometry.js";
import styles from "./HallMap.module.css";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import { isReserve } from "../../utils/tableOrder.js";

/**
 * 158 — the hall as the venue's own map draws it, in our symbols (owner 9.12:
 * "בונה מפה מדויקת, אחד לאחד… הסימנים, הצורות… המספור… זה שלנו").
 *
 * Every table where the map has it, at the map's size and angle; the dance
 * floor, the stage, the bar where they are. The photograph is not shown —
 * this IS the map. A table the map does not place (added from the tray later)
 * waits in a row under the room.
 *
 * Small screens: a dense hall drawn into 360px makes every table 20px wide and
 * every number unreadable, so the room never gets narrower than what keeps a
 * typical table at MIN_TABLE_PX — and scrolls inside its own frame instead.
 */
const MIN_TABLE_PX = 46;
// A line of text under a table (its count, "רזרבה", its preference) and the
// width of "12/12"; a table button is never under MIN_HIT on a touch screen
// (HallMap.module.css).
const LINE_PX = 14, COUNT_W = 34, MIN_HIT = 44;

export default function HallMap({ ev, seatedAt, onOpen, onOpenFixture, onPlace, flagged, fitHeight, canExpand = false, overview = false }) {
  const frameRef = useRef(null);
  const roomRef = useRef(null);
  // 192 T-06: a table the map does not place yet (added from the tray, or on
  // another device) is put on the map here — "מקמו", then a tap where it
  // stands. It waited under the room with no way onto it but re-uploading the
  // sketch, which lives only on the device that uploaded it.
  const [placing, setPlacing] = useState(null);
  // 189 (owner 11.12): a tap on an empty spot of the room opens the whole hall
  // in one window, "כמו בחלון קובץ", and ✕ goes back to editing.
  const [whole, setWhole] = useState(false);
  const [frameW, setFrameW] = useState(0);
  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof ResizeObserver !== "function") return undefined;
    const ro = new ResizeObserver(([entry]) => setFrameW(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tables = ev.tables || [];
  const fp = ev.floorPlan || {};
  const aspect = fp.aspect || 1.5;
  const { placed, unplaced, roomW, sizeOf } = hallLayout(tables, fp.tablePositions, frameW || 800, MIN_TABLE_PX,
    fitHeight ? { maxH: fitHeight, aspect } : {});

  // Every table's px box, so a fixture keeps off them (9.12) — the whole
  // button: the drawing AND the lines under it ("4/10", "רזרבה", the
  // preference), centred on the table's point as .spot centres it. The
  // drawing alone let "בר" sit under table 28's count, where a tap opened the
  // table (192 T-13, M-16, AV-22).
  const roomH = roomW / aspect;
  const tableBoxes = placed.map(({ t, pos }) => {
    const size = sizeOf(t, pos);
    const b = bounds(t.shape, Math.max(1, Math.round(t.capacity) || 1), pos.angle || 0);
    const below = (overview ? 0 : LINE_PX) + (isReserve(t) ? LINE_PX : 0) + (preferenceText(t, ev) ? LINE_PX + 2 : 0);
    const w = Math.max(MIN_HIT, (b.w * size) / 100, overview ? 0 : COUNT_W), h = Math.max(MIN_HIT, (b.h * size) / 100 + below);
    return { left: pos.x * roomW - w / 2, top: pos.y * roomH - h / 2, w, h };
  });
  const elements = (fp.elements || []).filter(el => Number.isFinite(el.x) && Number.isFinite(el.y));
  const fixturePlaces = placeFixtures(elements.map(el => ({
    ...el, label: el.label || venueElement(el.kind)?.label || "אחר", icon: venueElement(el.kind)?.icon,
  })), tableBoxes, roomW, roomH);

  // Without onOpen (the sketch tab's view of the hall) a table is a picture,
  // not a button that promises "לחצו לעריכה" and does nothing.
  const tableButton = (t, i, size, angle) => {
    const name = `${t.name}${isReserve(t) ? ", רזרבה" : ""}, ${seatedAt(t.id)} מתוך ${t.capacity}${flagged?.has(t.id) ? " — כדאי לבדוק" : ""}`;
    const Tag = onOpen ? "button" : "span";
    return (
    <Tag key={t.id} {...(onOpen ? { type: "button", onClick: () => onOpen(t.id), "aria-label": `${name} — לחצו לעריכה` } : { role: "img", "aria-label": name })}
      className={[styles.table, flagged?.has(t.id) ? styles.flag : "", onOpen ? "" : styles.still].filter(Boolean).join(" ")}>
      <MapTable shape={t.shape} capacity={t.capacity} taken={seatedAt(t.id)} label={glyphLabel(t.name, i)}
        size={size} angle={angle} reserve={isReserve(t)} shortCount
        // The whole-hall window draws a dense room small: the "0/10" under each
        // table ran into the row below (measured 11.12). Fullness stays in the
        // table's colour; a tap opens the table with its numbers.
        showCount={!overview} />
      {preferenceText(t, ev) && <span className={styles.prefer} title="העדפה להושבה">{preferenceText(t, ev)}</span>}
    </Tag>
    );
  };

  const placingTable = placing ? tables.find(t => t.id === placing) : null;
  const clamp = (v) => Math.min(0.96, Math.max(0.04, Math.round(v * 1000) / 1000));
  // The keyboard's way to choose the spot (192 T-06, verifier): "מקמו" puts a
  // marker on the room's emptiest spot and focuses it; the arrows move it
  // (2% of the room, 10% with Shift), Enter puts the table there, Escape
  // goes back. A tap anywhere on the room still places it at once.
  const [cursor, setCursor] = useState(null);
  const placedFocus = useRef(null);
  const cursorRef = useRef(null);
  const hintRef = useRef(null);
  // The marker takes focus — and is scrolled clear of the sticky top bar AND
  // of the hint, which sticks under it while a table is placed (192 r3). With
  // autoFocus alone, on an iPhone the marker sat under the top bar (its
  // centre was the breadcrumb link) and the hint was off the screen.
  useEffect(() => {
    const c = cursorRef.current;
    if (!placing || !c) return;
    c.focus({ preventScroll: true });
    c.style.scrollMarginBlockStart = (hintRef.current?.offsetHeight || 0) + 8 + "px";
    c.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [placing]);
  const startPlacing = (id) => {
    if (placing === id) { setPlacing(null); return; }
    setPlacing(id);
    setCursor(emptiestSpot(placed.map(({ pos }) => pos), aspect));
  };
  const put = (x, y) => {
    placedFocus.current = placingTable.id;
    onPlace(placingTable.id, clamp(x), clamp(y));
    setPlacing(null);
  };
  // While a table is being placed, a tap anywhere on the room puts it there —
  // over a fixture too (captured before the fixture opens). A click with no
  // pointer (Enter or Space on the marker) puts it where the marker is.
  const placeAt = (e) => {
    if (!placingTable || !roomRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.detail === 0 && cursor && e.target.closest?.("[data-place-cursor]")) { put(cursor.x, cursor.y); return; }
    const r = roomRef.current.getBoundingClientRect();
    put((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  const cursorKey = (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) { e.preventDefault(); setCursor(c => ({ x: clamp(c.x + d[0]), y: clamp(c.y + d[1]) })); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); put(cursor.x, cursor.y); }
    else if (e.key === "Escape") { e.preventDefault(); placedFocus.current = "back:" + placingTable.id; setPlacing(null); }
  };
  // Focus does not fall to <body> when the marker goes: onto the table just
  // placed, or back to its "מקמו" after Escape.
  useEffect(() => {
    const want = placedFocus.current;
    if (!want || placing) return;
    placedFocus.current = null;
    const sel = want.startsWith("back:")
      ? `[data-place-for="${CSS.escape(want.slice(5))}"]`
      : `[data-table-id="${CSS.escape(want)}"] > *`;
    frameRef.current?.parentElement?.querySelector(sel)?.focus();
  });

  return (
    <>
      {placingTable && (
        <p className={styles.placeHint} role="status" ref={hintRef}>
          <span>{`לחצו במפה איפה לשים את "${placingTable.name}"`}<span className={styles.keysHint}> — או הזיזו את הסימן בחצים ולחצו Enter</span></span>
          {/* Focus back to the table's "מקמו", as Escape does — it fell to <body>. */}
          <button type="button" className={styles.placeCancel} onClick={() => { placedFocus.current = "back:" + placingTable.id; setPlacing(null); }}>ביטול</button>
        </p>
      )}
      <div className={styles.frame} ref={frameRef}>
        <div ref={roomRef} className={[styles.room, canExpand && !placingTable ? styles.expandable : "", placingTable ? styles.placingRoom : ""].filter(Boolean).join(" ")} role="group" aria-label="מפת האולם"
          style={{ width: roomW, aspectRatio: String(aspect) }}
          onClickCapture={placingTable ? placeAt : undefined}
          // Only the floor itself — a table or a fixture keeps its own tap.
          onClick={canExpand ? (e => { if (e.target === e.currentTarget) setWhole(true); }) : undefined}>
          {elements.map((el, n) => <Fixture key={el.id} el={el} place={fixturePlaces[n]} onOpen={onOpenFixture} />)}
          {placingTable && cursor && (
            <button type="button" ref={cursorRef} className={styles.placeCursor} data-place-cursor onKeyDown={cursorKey}
              style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
              aria-label={`המקום של ${placingTable.name}: הזיזו בחצים, Enter מניח אותו כאן, Escape מבטל`}>
              <Icon name="plus" size={18} />
            </button>
          )}
          {placed.map(({ t, i, pos }) => (
            <div key={t.id} data-table-id={t.id} className={styles.spot} style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}>
              {tableButton(t, i, sizeOf(t, pos), pos.angle || 0)}
            </div>
          ))}
        </div>
      </div>
      {(canExpand || (frameW > 0 && roomW > frameW + 4)) && (
        <p className={styles.scrollHint}>
          {frameW > 0 && roomW > frameW + 4 ? "האולם רחב מהמסך — גוללים אותו הצידה. " : ""}
          {canExpand && <>נגיעה במקום ריק במפה — האולם כולו במסך אחד. <button type="button" className={styles.wholeBtn} onClick={() => setWhole(true)}>לראות את כל האולם</button></>}
        </p>
      )}
      {whole && (
        <HallWhole onClose={() => setWhole(false)}>
          {(h) => (
            <HallMap ev={ev} seatedAt={seatedAt} fitHeight={h} overview
              // A table or a fixture tapped here: back to editing, with it open.
              onOpen={id => { setWhole(false); onOpen?.(id); }}
              onOpenFixture={onOpenFixture ? (id => { setWhole(false); onOpenFixture(id); }) : undefined} />
          )}
        </HallWhole>
      )}
      {unplaced.length > 0 && (
        <div className={styles.waiting}>
          <p className={styles.waitingTitle}>עוד לא על המפה</p>
          <div className={styles.waitingRow}>
            {unplaced.map(({ t, i }) => onPlace ? (
              <div key={t.id} className={styles.waitingItem}>
                {tableButton(t, i, 60, 0)}
                <button type="button" className={styles.placeBtn} aria-pressed={placing === t.id}
                  aria-label={`מקמו את ${t.name} במפה`} data-place-for={t.id}
                  onClick={() => startPlacing(t.id)}>מקמו</button>
              </div>
            ) : tableButton(t, i, 60, 0))}
          </div>
        </div>
      )}
    </>
  );
}

/** Where on the room a new table is furthest from every placed one — the
 *  keyboard marker starts there (192 T-06). Positions are fractions of the
 *  room; distances are measured in its real proportions. */
function emptiestSpot(positions, aspect = 1.5) {
  let best = { x: 0.5, y: 0.5 }, bestD = -1;
  for (let y = 0.1; y <= 0.9001; y += 0.05) for (let x = 0.1; x <= 0.9001; x += 0.05) {
    let d = Infinity;
    for (const p of positions) d = Math.min(d, Math.hypot((p.x - x) * aspect, p.y - y));
    if (d > bestD + 1e-9) { bestD = d; best = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }; }
  }
  return best;
}

/** The whole hall in one window (189). A native <dialog>: Escape closes it,
 *  focus goes in, the page behind is inert and — on a phone — locked
 *  (global.css). The room is fitted to the window's height and width. */
function HallWhole({ onClose, children }) {
  const ref = useRef(null);
  // Unmounted, not close()d — focus back to what opened it (192 AV-05).
  useRestoreFocus();
  const bodyRef = useRef(null);
  // Without ResizeObserver (old browsers, tests) a fixed height, not nothing.
  const [h, setH] = useState(() => (typeof ResizeObserver === "function" ? 0 : 600));
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver !== "function") return undefined;
    const ro = new ResizeObserver(([entry]) => setH(Math.floor(entry.contentRect.height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <dialog ref={ref} className={styles.whole} aria-label="האולם כולו" onClose={onClose} onCancel={onClose}>
      <div className={styles.wholeHead}>
        <h2 className={styles.wholeTitle}>האולם כולו</h2>
        <button type="button" className={styles.wholeClose} onClick={onClose} aria-label="סגירה וחזרה לעריכה">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className={styles.wholeBody} ref={bodyRef}>
        {h > 0 && children(h - 4)}
      </div>
      <p className={styles.wholeHint}>
        נגיעה בשולחן — חוזרים לעריכה שלו.
        <span className={styles.turnHint}> לתמונה גדולה יותר — סובבו את הטלפון לרוחב.</span>
      </p>
    </dialog>
  );
}

/** A fixture: an area when the map gave its size (a dance floor, a stage), a
 *  marker when it did not — where fixtureLayout.js put it, its name moved off
 *  the tables, or folded into a small mark (the name in its tooltip) when the
 *  hall is too crowded for it. */
// Explicit, not `styles["k_" + kind]`: a computed class name is invisible to
// the CSS-module checks (qa/cssmod.mjs).
const KIND_TINT = {
  dancefloor: styles.kDance, stage: styles.kStage, chuppah: styles.kChuppah,
  bar: styles.kFood, buffet: styles.kFood, dj: styles.kMusic,
};

function Fixture({ el, place, onOpen }) {
  const meta = venueElement(el.kind);
  const label = el.label || meta?.label || "אחר";
  const icon = meta?.icon;
  const { area, box, compact, labelAt, reach } = place;
  const style = area && el.angle
    ? { left: box.left + box.w / 2, top: box.top + box.h / 2, width: box.w, height: box.h,
        transform: `translate(-50%, -50%) rotate(${el.angle}deg)` }
    : { left: box.left, top: box.top, width: box.w, height: box.h,
        // A small mark's finger reach stops short of the tables (fixtureLayout).
        ...(compact && reach != null ? { "--reach": reach + "px" } : null) };
  const cls = [styles.fixture, area ? styles.area : styles.marker,
    compact ? styles.compact : "",
    labelAt === "top" ? styles.labelTop : labelAt === "bottom" ? styles.labelBottom : "",
    el.kind === "dancefloor" || el.kind === "stage" ? styles.solid : "",
    KIND_TINT[el.kind] || "", onOpen ? styles.editable : ""].filter(Boolean).join(" ");
  // 187d — opened like a table when the screen lets it be edited.
  const Tag = onOpen ? "button" : "div";
  return (
    <Tag {...(onOpen ? { type: "button", onClick: () => onOpen(el.id), "aria-label": `${label} — לחצו לעריכה` }
                     : { role: compact ? "img" : undefined, "aria-label": compact ? label : undefined })}
      className={cls} style={style} title={label}>
      {compact
        ? (icon ? <Icon name={icon} size={13} /> : <span className={styles.dot} aria-hidden="true" />)
        : (
          <span className={styles.fixtureText} style={el.angle && area ? { transform: `rotate(${-el.angle}deg)` } : undefined}>
            {icon && <Icon name={icon} size={14} />}
            <span>{label}</span>
          </span>
        )}
    </Tag>
  );
}
