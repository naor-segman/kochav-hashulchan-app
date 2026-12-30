import { useEffect, useMemo, useRef, useState } from "react";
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
import { clampView, fitView, wheelFactor, zoomAt, TAP_SLOP, ZOOM_MIN, ZOOM_STEP } from "./zoomPan.js";
import { followPointer, arrowStep, clampPos, emptiestSpot, dragOnto } from "./mapDrag.js";
import { readTrayCollapsed, writeTrayCollapsed, trayCollapsed } from "../../utils/hallTrayPref.js";

/**
 * 158 — the hall as the venue's own map draws it, in our symbols (owner 9.12:
 * "בונה מפה מדויקת, אחד לאחד… הסימנים, הצורות… המספור… זה שלנו").
 *
 * Every table where the map has it, at the map's size and angle; the dance
 * floor, the stage, the bar where they are. The photograph is not shown —
 * this IS the map. A table the map does not place (added from the tray later,
 * or taken off the map) waits in the tray under the room (195 decision 4).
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

export default function HallMap({ ev, seatedAt, onOpen, onOpenFixture, onPlace, onMove, onMoveFixture, photo, flagged, fitHeight, canExpand = false, overview = false }) {
  const frameRef = useRef(null);
  const roomRef = useRef(null);
  // 195.3 — a table or a fixture moved on the map: a drag (a finger rests on
  // it first), or the arrow keys on it. A drag is not a tap: the click that
  // ends it is swallowed here (mapDrag.js).
  const drag = useRef({ dragged: false });
  const roomSize = () => {
    const r = roomRef.current?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? r : null;
  };
  const moveBy = (fn, x, y) => (dx, dy) => {
    const r = roomSize();
    if (r) fn(clampPos(x + dx / r.width), clampPos(y + dy / r.height));
  };
  const swallowDrag = () => { if (!drag.current.dragged) return false; drag.current.dragged = false; return true; };
  // 192 T-06: a table the map does not place yet (added from the tray, or on
  // another device) is put on the map here — "מקמו", then a tap where it
  // stands. It waited under the room with no way onto it but re-uploading the
  // sketch, which lives only on the device that uploaded it.
  const [placing, setPlacing] = useState(null);
  // A drag from the tray of waiting tables is not a tap on its chip.
  const dockDrag = useRef({ dragged: false });
  const dockRef = useRef(null);
  // Round 3 (owner 30.12): the tray opens and closes — closed, a thin bar
  // with the count, so the bottom of the map is not under it. The last
  // choice is kept on this device (hallTrayPref.js).
  const [trayChoice, setTrayChoice] = useState(readTrayCollapsed);
  const [trayChosenHere, setTrayChosenHere] = useState(false);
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
  const collapsed = trayCollapsed({ waiting: unplaced.length, onMap: placed.length, choice: trayChoice, chosenHere: trayChosenHere });
  const toggleTray = () => {
    setTrayChosenHere(true);
    setTrayChoice(!collapsed);
    writeTrayCollapsed(!collapsed);
  };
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
  const tableButton = (t, i, size, angle, pos = null) => {
    const name = `${t.name}${isReserve(t) ? ", רזרבה" : ""}, ${seatedAt(t.id)} מתוך ${t.capacity}${flagged?.has(t.id) ? " — כדאי לבדוק" : ""}`;
    const Tag = onOpen ? "button" : "span";
    const movable = !!(onOpen && onMove && pos);
    const moveProps = movable ? {
      onPointerDown: (e) => { if (!placingTable) followPointer(e, { node: e.currentTarget.parentElement, state: drag.current, onDrop: moveBy((x, y) => onMove(t.id, x, y), pos.x, pos.y) }); },
      onKeyDown: (e) => {
        const d = arrowStep(e);
        if (!d) return;
        e.preventDefault();
        onMove(t.id, clampPos(pos.x + d[0]), clampPos(pos.y + d[1]));
      },
    } : null;
    return (
    <Tag key={t.id} {...(onOpen ? { type: "button", onClick: () => { if (!swallowDrag()) onOpen(t.id); },
        "aria-label": `${name} — ${movable ? "לחצו לעריכה, גררו או הזיזו בחצים" : "לחצו לעריכה"}` } : { role: "img", "aria-label": name })}
      {...moveProps}
      className={[styles.table, flagged?.has(t.id) ? styles.flag : "", onOpen ? "" : styles.still, movable ? styles.movable : ""].filter(Boolean).join(" ")}>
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
    // …and of the tray, where it is stuck to the bottom of the screen (a
    // mouse, 195 d4): the marker on the room's emptiest spot — often its
    // bottom — was under it (measured, qa/tables192.mjs at 1440×900).
    const dock = dockRef.current;
    c.style.scrollMarginBlockEnd = (dock && getComputedStyle(dock).position === "sticky" ? dock.offsetHeight : 0) + 8 + "px";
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
          {/* 195.3 — the venue's photo under our map, when the host wants
              it there to place tables by hand (it is never sent anywhere). */}
          {photo && <img className={styles.photo} src={photo} alt="" aria-hidden="true" draggable={false} />}
          {elements.map((el, n) => (
            <Fixture key={el.id} el={el} place={fixturePlaces[n]}
              onOpen={onOpenFixture ? (id => { if (!swallowDrag()) onOpenFixture(id); }) : undefined}
              onPointerDown={onMoveFixture && !placingTable ? (e => followPointer(e, { node: e.currentTarget, state: drag.current,
                onDrop: moveBy((x, y) => onMoveFixture(el.id, x, y), el.x, el.y) })) : undefined}
              onKeyDown={onMoveFixture ? (e => {
                const d = arrowStep(e);
                if (!d) return;
                e.preventDefault();
                onMoveFixture(el.id, clampPos(el.x + d[0]), clampPos(el.y + d[1]));
              }) : undefined} />
          ))}
          {placingTable && cursor && (
            <button type="button" ref={cursorRef} className={styles.placeCursor} data-place-cursor onKeyDown={cursorKey}
              style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
              aria-label={`המקום של ${placingTable.name}: הזיזו בחצים, Enter מניח אותו כאן, Escape מבטל`}>
              <Icon name="plus" size={18} />
            </button>
          )}
          {placed.map(({ t, i, pos }) => (
            <div key={t.id} data-table-id={t.id} className={styles.spot} style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}>
              {tableButton(t, i, sizeOf(t, pos), pos.angle || 0, pos)}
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
      {onPlace ? tables.length > 0 && (
        // 195 decision 4 (owner 29.12): the tables not on the map yet wait in
        // a tray under it — dragged onto it with a mouse, or tapped and then
        // their spot tapped (a phone). "הורידו מהמפה" in a table's sheet
        // puts it back here. Nothing is spread onto the map for the host.
        <section ref={dockRef} className={[styles.dock, unplaced.length > 0 && !collapsed ? styles.dockFloat : "", collapsed ? styles.dockCollapsed : ""].filter(Boolean).join(" ")}
          data-tour="tables.dock" data-tray={unplaced.length > 0 ? (collapsed ? "closed" : "open") : undefined} aria-labelledby="hall-dock-title">
          <div className={styles.dockHead}>
            {/* Closed, the title and the counter stay for a screen reader (the
                section's name, and the counter still announces) — the bar
                shows the count on its button. */}
            <h3 className={collapsed ? "sr-only" : styles.dockTitle} id="hall-dock-title">שולחנות שמחכים למקום במפה</h3>
            <span className={collapsed ? "sr-only" : styles.dockCount} role="status">
              {unplaced.length === 0 ? `כל ${tables.length === 1 ? "השולחן" : `${tables.length} השולחנות`} במפה ✓`
                : `עוד ${unplaced.length === 1 ? "שולחן אחד" : unplaced.length} מתוך ${tables.length}`}
            </span>
            {unplaced.length > 0 && (
              <button type="button" className={styles.dockToggle} aria-expanded={!collapsed} aria-controls="hall-dock-body" onClick={toggleTray}>
                <span>{collapsed ? `${unplaced.length === 1 ? "שולחן אחד" : `${unplaced.length} שולחנות`} במגש` : "הסתרת המגש"}</span>
                <Icon name={collapsed ? "chevronUp" : "chevronDown"} size={18} />
              </button>
            )}
          </div>
          {unplaced.length > 0 && (
            <div id="hall-dock-body" hidden={collapsed}>
              <p className={styles.dockHint}>
                <span className={styles.mouseOnly}>גוררים שולחן אל המפה — או לוחצים עליו, ואז על המקום שלו.</span>
                <span className={styles.touchOnly}>לוחצים על שולחן, ואז על המקום שלו במפה.</span>
              </p>
              <div className={styles.dockChips}>
                {unplaced.map(({ t, i }) => (
                  <button key={t.id} type="button" className={styles.chip} aria-pressed={placing === t.id}
                    aria-label={`מקמו את ${t.name} במפה`} title={t.name} data-place-for={t.id}
                    onPointerDown={e => dragOnto(e, { source: e.currentTarget, target: () => roomRef.current, state: dockDrag.current,
                      ghostClass: styles.ghost, onDrop: (fx, fy) => { setPlacing(null); placedFocus.current = t.id; onPlace(t.id, clamp(fx), clamp(fy)); } })}
                    onClick={(e) => { if (dockDrag.current.dragged && e.detail !== 0) { dockDrag.current.dragged = false; return; } startPlacing(t.id); }}>
                    <MapTable shape={t.shape} capacity={t.capacity} label={glyphLabel(t.name, i)} size={40}
                      reserve={isReserve(t)} showCount={false} />
                    <small>{t.capacity} מקומות</small>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      ) : unplaced.length > 0 && (
        <div className={styles.waiting}>
          <p className={styles.waitingTitle}>עוד לא על המפה</p>
          <div className={styles.waitingRow}>
            {unplaced.map(({ t, i }) => tableButton(t, i, 60, 0))}
          </div>
        </div>
      )}
    </>
  );
}

/** The whole hall in one window (189). A native <dialog>: Escape closes it,
 *  focus goes in, the page behind is inert and — on a phone — locked
 *  (global.css). The room opens fitted to the window's height and width.
 *
 *  192 T-12 (owner 12.12: "אפשר זום וגלילה"): in a dense hall a fitted table
 *  is smaller than a finger (44×26 on an iPhone), so the room zooms and pans
 *  inside the window — two fingers, a drag, the mouse wheel, or "+" / "−" /
 *  "התאמה למסך". A drag is never a tap: a table under it does not open. The
 *  view is a CSS transform written straight to the element, not React state —
 *  a pinch re-rendering 150 tables on every frame would stutter. */
// The content's padding, top and bottom (HallMap.module.css .zoomContent).
const WHOLE_PAD_Y = 16;
// The most zoom: at least 4×, and enough for the smallest table's drawing to
// reach ZOOM_TARGET_PX (a finger's 44 with room to spare), at most 10×.
const ZOOM_MAX_FLOOR = 4, ZOOM_MAX_CEIL = 10, ZOOM_TARGET_PX = 64;
function HallWhole({ onClose, children }) {
  const ref = useRef(null);
  // Unmounted, not close()d — focus back to what opened it (192 AV-05).
  useRestoreFocus();
  const bodyRef = useRef(null);
  const contentRef = useRef(null);
  // Without ResizeObserver (old browsers, tests) a fixed height, not nothing.
  const [h, setH] = useState(() => (typeof ResizeObserver === "function" ? 0 : 600));
  const view = useRef({ s: 1, x: 0, y: 0 });
  // Only for the buttons' state; the view itself lives in `view`.
  const [scale, setScale] = useState(1);
  const maxRef = useRef(ZOOM_MAX_FLOOR);
  const [maxZoom, setMaxZoom] = useState(ZOOM_MAX_FLOOR);
  const dims = () => {
    const b = bodyRef.current, c = contentRef.current;
    // A table drawn past the room's edge (a position over 1, seen in a seed)
    // still counts (`extent`), or it could never be panned into view.
    return { vw: b?.clientWidth || 0, vh: b?.clientHeight || 0,
      cw: Math.max(c?.offsetWidth || 0, extent.current.w), ch: Math.max(c?.offsetHeight || 0, extent.current.h) };
  };
  const apply = (v, commit = true) => {
    view.current = v;
    const c = contentRef.current;
    if (c) {
      c.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
      c.dataset.scale = String(Math.round(v.s * 100) / 100);
      // A table's least tap area (36 / a finger's 44) is in screen px: drawn
      // at 1/s, so the zoom does not blow it up over its neighbours — at ×5
      // a 44px box became 220 and a tap on one table opened the next (seen).
      c.style.setProperty("--zoom", String(v.s));
    }
    if (commit) setScale(v.s);
  };
  // How far the tables reach, at scale 1 — with the content's own padding
  // (8px) past the furthest one, as on the other sides.
  const extent = useRef({ w: 0, h: 0 });
  const measureExtent = () => {
    const c = contentRef.current;
    if (!c) return;
    const o = c.getBoundingClientRect(), k = view.current.s;
    let w = 0, h = 0;
    c.querySelectorAll("[data-table-id] > button").forEach(btn => {
      const r = btn.getBoundingClientRect();
      w = Math.max(w, (r.right - o.left) / k); h = Math.max(h, (r.bottom - o.top) / k);
    });
    extent.current = { w: Math.ceil(w), h: Math.ceil(h) + 8 };
  };
  // Enough zoom for the smallest table drawn to be a finger's size and more.
  const measureMax = () => {
    const c = contentRef.current;
    let min = Infinity;
    c?.querySelectorAll("svg").forEach(s => { const r = s.getBoundingClientRect(); if (r.width > 0) min = Math.min(min, r.width / view.current.s, r.height / view.current.s); });
    maxRef.current = Number.isFinite(min) ? Math.min(ZOOM_MAX_CEIL, Math.max(ZOOM_MAX_FLOOR, ZOOM_TARGET_PX / min)) : ZOOM_MAX_FLOOR;
    setMaxZoom(maxRef.current);
  };
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver !== "function") return undefined;
    // The window resized (the phone turned): back to the whole room.
    const ro = new ResizeObserver(([entry]) => setH(Math.floor(entry.contentRect.height)));
    ro.observe(el);
    // The room drawn (or redrawn at a new size): fitted again.
    const rc = new ResizeObserver(() => { measureMax(); measureExtent(); apply(fitView(dims(), maxRef.current)); });
    if (contentRef.current) rc.observe(contentRef.current);
    return () => { ro.disconnect(); rc.disconnect(); };
  }, []);

  // ── Fingers and the mouse ──
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const dragged = useRef(false);
  const local = (e) => { const r = bodyRef.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const startGesture = () => {
    const pts = [...pointers.current.values()];
    const v = view.current;
    if (pts.length >= 2) {
      const [a, b] = pts;
      gesture.current = { pinch: true, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, v };
    } else if (pts.length === 1) {
      gesture.current = { pinch: false, x: pts[0].x, y: pts[0].y, v };
    } else gesture.current = null;
  };
  const onPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (pointers.current.size === 0) dragged.current = false;
    pointers.current.set(e.pointerId, local(e));
    // Two fingers are a pinch, never a tap.
    if (pointers.current.size >= 2) { dragged.current = true; bodyRef.current.setPointerCapture?.(e.pointerId); }
    startGesture();
  };
  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, local(e));
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (g.pinch && pts.length >= 2) {
      const [a, b] = pts;
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      // The spot under the fingers' midpoint at the start follows the midpoint.
      const z = zoomAt(g.v, g.mx, g.my, g.v.s * (d / g.d), dims(), maxRef.current);
      apply(clampView({ s: z.s, x: z.x + (mx - g.mx), y: z.y + (my - g.my) }, dims(), maxRef.current), false);
    } else if (!g.pinch) {
      const dx = pts[0].x - g.x, dy = pts[0].y - g.y;
      if (!dragged.current && Math.hypot(dx, dy) > TAP_SLOP) {
        dragged.current = true;
        bodyRef.current.setPointerCapture?.(e.pointerId);
      }
      if (dragged.current) apply(clampView({ s: g.v.s, x: g.v.x + dx, y: g.v.y + dy }, dims(), maxRef.current), false);
    }
  };
  const onPointerEnd = (e) => {
    if (!pointers.current.delete(e.pointerId)) return;
    // One finger left of a pinch goes on panning from where it is.
    startGesture();
    if (pointers.current.size === 0) setScale(view.current.s);
  };
  // A drag or a pinch that ends over a table is not a tap on it. A click with
  // no pointer (Enter, Space) is always the table's.
  const onClickCapture = (e) => {
    if (dragged.current && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); dragged.current = false; return; }
    dragged.current = false;
    // A tap opens the table the finger is ON. Fitted, a dense hall's tap
    // boxes (a finger's 44 around a 25px drawing) overlap, and the later
    // table's box covered the centre of its neighbour's drawing — on seed-big
    // a tap on almost any table opened the one next to it (measured, 192
    // T-12). So: the table whose drawing is under the point, else the nearest.
    const btn = e.detail !== 0 && e.target.closest?.("[data-table-id] > button");
    if (!btn) return;
    const want = tableAt(contentRef.current, e.clientX, e.clientY);
    if (want && want !== btn) { e.preventDefault(); e.stopPropagation(); want.click(); }
  };
  // The wheel and a trackpad's pinch zoom about the mouse. Not React's onWheel:
  // that one is passive and cannot keep the page from scrolling. Safari's own
  // pinch (gesturestart) would zoom the whole page instead of the room.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return undefined;
    const wheel = (e) => {
      e.preventDefault();
      const p = local(e);
      apply(zoomAt(view.current, p.x, p.y, view.current.s * wheelFactor(e), dims(), maxRef.current));
    };
    const stop = (e) => e.preventDefault();
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", stop);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("gesturestart", stop); };
  }, []);
  // Tab onto a table outside the window: the room moves to show it. Only a
  // keyboard's focus (:focus-visible) — a tap focuses a button too, and moving
  // the room under the finger then would send the click elsewhere. The window
  // clips (overflow: clip), but a browser that scrolls it anyway is undone.
  const onFocus = (e) => {
    const b = bodyRef.current;
    if (!b || !e.target.matches?.(":focus-visible")) return;
    b.scrollTop = 0; b.scrollLeft = 0;
    const r = e.target.getBoundingClientRect(), br = b.getBoundingClientRect();
    if (r.left >= br.left && r.right <= br.right && r.top >= br.top && r.bottom <= br.bottom) return;
    const v = view.current;
    apply(clampView({ s: v.s, x: v.x + (br.left + br.width / 2) - (r.left + r.width / 2), y: v.y + (br.top + br.height / 2) - (r.top + r.height / 2) }, dims(), maxRef.current));
  };
  const byStep = (k) => {
    const d = dims();
    apply(zoomAt(view.current, d.vw / 2, d.vh / 2, view.current.s * k, d, maxRef.current));
  };
  const atMax = scale >= maxZoom - 0.001, atFit = scale <= ZOOM_MIN + 0.001;
  // Not re-drawn when only the zoom buttons' state changes.
  const room = useMemo(() => (h > 0 ? children(h - 4 - WHOLE_PAD_Y) : null), [h, children]);

  return (
    <dialog ref={ref} className={styles.whole} aria-label="האולם כולו" onClose={onClose} onCancel={onClose}>
      <div className={styles.wholeHead}>
        <h2 className={styles.wholeTitle}>האולם כולו</h2>
        <button type="button" className={styles.wholeClose} onClick={onClose} aria-label="סגירה וחזרה לעריכה">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className={[styles.wholeBody, atFit ? "" : styles.zoomed].filter(Boolean).join(" ")} ref={bodyRef}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
        onClickCapture={onClickCapture} onFocus={onFocus}>
        <div className={styles.zoomContent} ref={contentRef} data-scale="1">{room}</div>
      </div>
      <div className={styles.wholeFoot}>
        {/* aria-disabled, not disabled: a disabled button drops the keyboard's
            focus to nowhere on the press that reaches the limit. */}
        <div className={styles.zoomBar} role="group" aria-label="גודל המפה">
          <button type="button" className={styles.zoomBtn} aria-label="הגדלה" aria-disabled={atMax || undefined}
            onClick={() => { if (!atMax) byStep(ZOOM_STEP); }}><Icon name="plus" size={20} /></button>
          <button type="button" className={styles.zoomBtn} aria-label="הקטנה" aria-disabled={atFit || undefined}
            onClick={() => { if (!atFit) byStep(1 / ZOOM_STEP); }}><Icon name="minus" size={20} /></button>
          <button type="button" className={[styles.zoomBtn, styles.zoomFit].join(" ")} aria-disabled={atFit || undefined}
            onClick={() => apply(fitView(dims(), maxRef.current))}>התאמה למסך</button>
        </div>
        <p className={styles.wholeHint}>
          נגיעה בשולחן — חוזרים לעריכה שלו.
          <span className={styles.touchHint}> מגדילים בשתי אצבעות או בכפתור ההגדלה, ומזיזים בגרירה.</span>
          <span className={styles.mouseHint}> מגדילים בגלגלת העכבר או בכפתור ההגדלה, ומזיזים בגרירה.</span>
          <span className={styles.turnHint}> לתמונה גדולה יותר — סובבו את הטלפון לרוחב.</span>
        </p>
      </div>
    </dialog>
  );
}

/** The table button at a point of the whole-hall window: the one whose drawing
 *  holds it, else the one whose centre (its .spot, a 0×0 box on the table's
 *  point) is nearest. */
function tableAt(root, x, y) {
  let best = null, bestD = Infinity;
  for (const spot of root?.querySelectorAll("[data-table-id]") || []) {
    const btn = spot.querySelector(":scope > button");
    if (!btn) continue;
    const d = btn.querySelector("svg")?.getBoundingClientRect();
    // Not laid out (no layout engine): no basis to choose — leave the tap be.
    if (!d || d.width === 0) continue;
    if (x >= d.left && x <= d.right && y >= d.top && y <= d.bottom) return btn;
    const c = spot.getBoundingClientRect();
    const dist = Math.hypot(c.left - x, c.top - y);
    if (dist < bestD) { bestD = dist; best = btn; }
  }
  return best;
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

function Fixture({ el, place, onOpen, onPointerDown, onKeyDown }) {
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
    <Tag data-fixture-id={el.id} {...(onOpen ? { type: "button", onClick: () => onOpen(el.id),
                         "aria-label": `${label} — ${onPointerDown ? "לחצו לעריכה, גררו או הזיזו בחצים" : "לחצו לעריכה"}`,
                         onPointerDown, onKeyDown }
                     : { role: compact ? "img" : undefined, "aria-label": compact ? label : undefined })}
      className={[cls, onOpen && onPointerDown ? styles.movable : ""].filter(Boolean).join(" ")} style={style} title={label}>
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
