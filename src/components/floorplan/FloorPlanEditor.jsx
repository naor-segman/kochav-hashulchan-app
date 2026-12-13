import { useState, useRef, useMemo, useCallback, useEffect } from "react";
import Icon from "../ui/Icon.jsx";
import AiTag from "../ui/AiTag.jsx";
import { canUseAI } from "../../utils/featureGates.js";
import { usePlan } from "../../hooks/usePlan.js";
import { useAuth } from "../../hooks/useAuth.js";
import MapNeedsAccount from "../hall/MapNeedsAccount.jsx";
import {
  DndContext, DragOverlay,
  useDraggable,
  MouseSensor, TouchSensor,
  useSensor, useSensors,
  MeasuringStrategy,
} from "@dnd-kit/core";
import { pointerThenOverlap as collisionStrategy } from "../seating/collision.js";

// Re-measure the droppables, because chips move around the sketch mid-drag.
const measuringConfig = { droppable: { strategy: MeasuringStrategy.Always } };
import { supabase, isSupabaseConfigured } from "../../lib/supabase.js";
import { uid } from "../../utils/uid.js";
import { floorPlansNotSaved } from "../../utils/storage.js";
import { aspectOf } from "../../utils/eventHelpers.js";
import { requestDetection, applyDetection } from "../../utils/venueDetection.js";
import { compressSketch, imageSizeOf } from "../../utils/sketchImage.js";
import { VENUE_ELEMENTS, venueElement } from "../../data/constants.js";
import MapTable from "./MapTable.jsx";
import { glyphLabel } from "../../utils/glyphLabel.js";
import VenueCanvas from "./VenueCanvas.jsx";
import HallMap from "../hall/HallMap.jsx";
import { arrangeGrid } from "./arrangeGrid.js";
import { hallLayout } from "../hall/hallLayout.js";
import { clampSize, sketchFit, SIZE_STEP } from "./chipSize.js";
import { floorPlanAnnouncements, FLOOR_PLAN_SCREEN_READER_INSTRUCTIONS } from "./floorPlanAnnouncements.js";
import { RowKeyboardSensor } from "../seating/rowSensors.js";
import GuidedTour from "../tour/GuidedTour.jsx";
import { TOURS } from "../../data/tours.js";
import { useScreenTour } from "../../hooks/useScreenTour.js";
import styles from "./FloorPlanEditor.module.css";

// AI table-detection reads the uploaded sketch and returns one table per shape
// it finds, WITH a position — and `handleConfirmDetection` below already creates
// those tables and places them. The whole path was built and then switched off
// behind this constant, which is why the floor plan read as a drawing toy: the
// only way to get a table onto the sketch was to place it by hand, one at a
// time, and nobody does that fourteen times.
//
// It stays honest about its dependencies: the button only appears when Supabase
// is configured and there is a sketch to read, the call is plan-gated, and if
// the Edge Function is not deployed the catch below says so in words. A feature
// that fails loudly is better than one that silently does not exist.
const ENABLE_AI_DETECT = true;
// …and only where it can run. Shown disabled with the reason in a `title`
// (which a phone never shows), under a note about sending the image to
// Anthropic, it promised a feature a device without the cloud cannot have —
// the hall's own map upload (HallDetect) already renders nothing there
// (192 T-17).
const SHOW_AI_DETECT = ENABLE_AI_DETECT && isSupabaseConfigured;

// ── Image helpers ────────────────────────────────────────────────────────────


// The sketch and chip sizes "סדרו על הסקיצה" lays out against (סב34d).
// Chips that are already on the sketch are measured (they include any resize);
// with none placed yet, the CSS max-width is used — a chip's width depends on
// the table's name, and the widest one is the one that collides.
const CHIP_MAX_W = 180, CHIP_MAX_W_PHONE = 150, CHIP_H = 72;
function measureArrangeBox(container) {
  if (!container) return {};
  const r = container.getBoundingClientRect();
  const chips = [...container.querySelectorAll("[data-table-chip]")].map(c => c.getBoundingClientRect());
  const phone = typeof window !== "undefined" && window.matchMedia?.("(max-width: 600px)")?.matches;
  return {
    width:  r.width,
    height: r.height,
    chipW:  Math.max(phone ? CHIP_MAX_W_PHONE : CHIP_MAX_W, ...chips.map(c => c.width)),
    chipH:  Math.max(CHIP_H, ...chips.map(c => c.height)),
  };
}

// ── DnD sub-components ───────────────────────────────────────────────────────

// How long a finger rests on a table or a landmark before it is picked up,
// and how far it may wander meanwhile — past that it is a scroll (192 T-04).
const TOUCH_HOLD_MS = 220, TOUCH_TOLERANCE = 6;
// How long "החזירו" stays after a landmark is removed.
const UNDO_MS = 8000;
// The size a typical table is never drawn under on the sketch — the hall
// tab's own floor (HallMap MIN_TABLE_PX).
const MIN_TABLE_PX = 46;

/**
 * A table on the sketch: its number and how full it is — nothing else (157,
 * owner 7.12: "שישאר רק המספר שולחן וכמה מתוך כמה"). The names of the people
 * at it lived here as a list of pills, which turned every marker into a card
 * and the hall into a wall of text; who sits where is the seating screen's
 * job. The full table name stays in the tooltip and the accessible name.
 *
 * "8 מתוך 10", not "8/10": two numbers joined by a bare slash paint reversed
 * in an RTL line (CLAUDE.md, bug class 7) — the chip showed "10/4" for 4.
 */
function TableChipOnImage({ table, index, seated, size = 1, fit = 1, px = null, selected, onSelect, onRemove, onResize }) {
  const { attributes, listeners, setNodeRef, isDragging } =
    useDraggable({ id: "chip-" + table.id, data: { type: "chip", tableId: table.id } });

  // Pointer-based resize (separate from dnd-kit) — drag the corner handle to
  // match the chip to the physical table size. Live-updates the stored scale.
  const startResize = (e) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, s0 = size;
    const move = (ev) => {
      const d = ((ev.clientX - x0) + (ev.clientY - y0)) / 240; // down/out → bigger
      onResize(clampSize(s0 + d));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div
      ref={setNodeRef}
      data-table-chip=""
      className={[styles.tableChip, isDragging ? styles.chipDragging : "", selected ? styles.chipSelected : ""].filter(Boolean).join(" ")}
      // `px`: drawn at the size the venue's map measured (192 T-05), times the
      // host's own resize. Without one, the old marker scaled to the sketch.
      style={{ transform: `translate(-50%, -50%) scale(${px ? 1 : size * fit})` }}
      onClick={e => { e.stopPropagation(); onSelect(); }}
    >
      <div
        className={styles.chipBody}
        {...attributes}
        {...listeners}
        title={`${table.name} — גררו כדי להזיז`}
        aria-label={`${table.name}, ${seated} מתוך ${table.capacity} — גררו כדי להזיז`}
      >
        <MapTable shape={table.shape} capacity={table.capacity} taken={seated} label={glyphLabel(table.name, index)}
          size={px ? Math.round(px * size) : undefined}>
          <button
            className={styles.chipRemove}
            onClick={(e) => { e.stopPropagation(); onRemove(); }}
            onPointerDown={(e) => e.stopPropagation()}
            title="הסירו מהסקיצה"
            aria-label={`הסירו את ${table.name} מהסקיצה`}
          >✕</button>
          <span
            className={styles.chipResize}
            onPointerDown={startResize}
            title="גררו כדי לשנות גודל"
            aria-hidden="true"
          />
        </MapTable>
      </div>
    </div>
  );
}

function UploadZone({ onClick, onDrop }) {
  const [dragging, setDragging] = useState(false);
  return (
    <div data-tour="tables.upload"
      className={[styles.uploadZone, dragging ? styles.uploadZoneDragging : ""].filter(Boolean).join(" ")}
      onClick={onClick}
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) onDrop(file);
      }}
    >
      <div className={styles.uploadIcon}><Icon name="building" size={32} /></div>
      <div className={styles.uploadTitle}>העלו סקיצת אולם</div>
      <div className={styles.uploadHint}>
        לחצו לבחירת קובץ תמונה, או גררו לכאן<br />
        (JPG, PNG — התמונה נשמרת במכשיר שלכם בלבד)
      </div>
    </div>
  );
}

// ── Main component ───────────────────────────────────────────────────────────

/**
 * A venue fixture on the sketch (chuppah, stage, bar…). It holds no guests and
 * is not a drop target, so it deliberately does NOT use dnd-kit — a plain
 * pointer drag keeps it out of the guest/table drag flow entirely.
 */
function VenueMarker({ element, containerRef, selected, onSelect, onDeselect, onMove, onRemove }) {
  // Every fixture the hall draws is drawn here too, under the name the hall
  // gives it: a kind the list does not know ("other", or one a venue map
  // read) returned null, so "פסנתר" was on the hall tab and could be neither
  // moved nor removed on the sketch (192 T-10).
  const known = venueElement(element.kind);
  const meta = { label: element.label || known?.label || "אחר", icon: known?.icon || "pin" };

  const moveTo = (clientX, clientY) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    onMove(
      Math.min(0.96, Math.max(0.04, (clientX - rect.left) / rect.width)),
      Math.min(0.96, Math.max(0.04, (clientY - rect.top)  / rect.height)),
    );
  };

  // A mouse drags at once. A finger has to rest on the marker first, as on a
  // table (192 T-04): a swipe that starts on a landmark scrolls the page.
  const startDrag = (e) => {
    e.stopPropagation();
    if (e.pointerType === "touch") { startTouchHold(e); return; }
    e.preventDefault();
    const move = (evt) => moveTo(evt.clientX, evt.clientY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const startTouchHold = (e) => {
    const x0 = e.clientX, y0 = e.clientY;
    let dragging = false;
    const timer = setTimeout(() => { dragging = true; }, TOUCH_HOLD_MS);
    // Non-passive, so a drag that has started can keep the page still.
    const touchMove = (evt) => {
      if (dragging) { evt.preventDefault(); const t = evt.touches[0]; if (t) moveTo(t.clientX, t.clientY); }
      else {
        const t = evt.touches[0];
        if (t && Math.hypot(t.clientX - x0, t.clientY - y0) > TOUCH_TOLERANCE) end();
      }
    };
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener("touchmove", touchMove);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
    window.addEventListener("touchmove", touchMove, { passive: false });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
  };

  // The keyboard moves it too (192 AV-17): a marker was a div that only a
  // pointer could drag. Focused, the arrows nudge it — a step of 1% of the
  // sketch, 5% with Shift — and Delete takes it off.
  const onKey = (e) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) {
      e.preventDefault();
      const c = (v) => Math.min(0.96, Math.max(0.04, Math.round(v * 1000) / 1000));
      onMove(c(element.x + d[0]), c(element.y + d[1]));
    } else if ((e.key === "Delete" || e.key === "Backspace") && e.target === e.currentTarget) {
      e.preventDefault();
      onRemove({ refocus: true });
    } else if (e.key === "Escape" && selected) {
      onDeselect();
    }
  };

  return (
    <div
      className={[styles.venueMarker, selected ? styles.venueSelected : ""].filter(Boolean).join(" ")}
      data-venue-id={element.id}
      style={{ left: element.x * 100 + "%", top: element.y * 100 + "%" }}
      // A tap, a click or the keyboard picks the landmark first; only then is
      // its ✕ there (192 r3, T-13). The ✕ used to be there all the time on a
      // touch screen, its finger-sized reach over the table beside it: a tap
      // aimed at table 28 removed the bar, silently.
      onClick={e => { e.stopPropagation(); onSelect(); }}
      onFocus={onSelect}
      onPointerDown={startDrag}
      onKeyDown={onKey}
      tabIndex={0}
      role="group"
      aria-label={meta.label + " — הזיזו עם החצים"}
      title={meta.label + " — גררו כדי להזיז"}
    >
      <span className={styles.venueIcon} aria-hidden="true"><Icon name={meta.icon} size={18} /></span>
      <span className={styles.venueLabel}>{meta.label}</span>
      {selected && <button
        type="button"
        // Beside the landmark, on the side with room: one near the sketch's
        // left edge puts it on its right, or a phone clipped it away.
        className={[styles.venueRemove, element.x < 0.25 ? styles.venueRemoveRight : ""].filter(Boolean).join(" ")}
        onPointerDown={e => e.stopPropagation()}
        // The keyboard's Enter (a click with no pointer, detail 0) hands focus
        // on rather than dropping it to <body> (192 AV-17). A tap or a mouse
        // click does not: a tap focuses the ✕ too, and focus handed to
        // "החזירו" would stop its clock until the next tap somewhere else.
        onClick={e => { e.stopPropagation(); onRemove({ refocus: e.detail === 0 && document.activeElement === e.currentTarget }); }}
        title={"הסירו " + meta.label}
        aria-label={"הסירו " + meta.label}
      >✕</button>}
    </div>
  );
}

export default function FloorPlanEditor({ ev, patchEvent, showToast }) {
  // This event's package. Sketch detection is sold in the ₪690 package, and
  // that package is bought per event.
  const { plan } = usePlan(ev);
  const { user } = useAuth();
  const [needsAccount, setNeedsAccount] = useState(false);
  const [placingId,  setPlacingId]  = useState(null);
  // Kind of venue fixture waiting to be dropped on the sketch (null = none).
  const [placingKind, setPlacingKind] = useState(null);
  const [detecting,  setDetecting]  = useState(false);
  const [detResult,  setDetResult]  = useState(null);
  const [activeId,   setActiveId]   = useState(null);
  const containerRef = useRef(null);
  // The markers are drawn in pixels but the sketch shrinks with the screen:
  // on a phone eight tables in a row overlapped each other and their ✕s
  // (measured at 390px). They scale with the sketch's width (chipSize.js).
  const [fit, setFit] = useState(1);
  // The table whose ✕ and resize corner are showing. On a plan of thirty
  // tables, thirty sets of handles is clutter; they belong to the one you
  // are working on (and to whichever the mouse is over).
  const [selectedId, setSelectedId] = useState(null);
  // The landmark whose ✕ is showing — one at a time, picked by a tap (192 r3).
  const [selectedElId, setSelectedElId] = useState(null);
  // The landmark just removed, kept for a few seconds so "החזירו" can put it
  // back where it was (192 r3, T-13): a removal is one tap, and it said
  // nothing and could not be taken back.
  const [removedEl, setRemovedEl] = useState(null);
  const removedTimer = useRef(null);
  useEffect(() => () => clearTimeout(removedTimer.current), []);
  // While a pointer or focus is on "החזירו" its clock stops, and it starts
  // again in full when they leave (WCAG 2.2.1, 192 r3 verifier): 8 seconds
  // ran out under a finger, and a keyboard could hardly get there in time.
  const startUndoClock = () => {
    clearTimeout(removedTimer.current);
    removedTimer.current = setTimeout(() => setRemovedEl(null), UNDO_MS);
  };
  const holdUndoClock = () => clearTimeout(removedTimer.current);
  const undoBtnRef = useRef(null);
  const removedLabel = removedEl && (removedEl.el.label || venueElement(removedEl.el.kind)?.label || "אחר");
  // The frame the sketch sits in is measured, not the sketch: a hall read off
  // a venue map draws the sketch wider than a phone and scrolls it in this
  // frame (192 T-05), as the hall tab does.
  const [frameW, setFrameW] = useState(0);
  const observer = useRef(null);
  const frameRef = useCallback((node) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node || typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      setFrameW(w);
      setFit(sketchFit(w));
    });
    observer.current.observe(node);
  }, []);
  const sketchRef = useCallback((node) => { containerRef.current = node; }, []);
  const fileInputRef = useRef(null);

  // A finger that swipes across the sketch scrolls the page; a finger that
  // rests on a table for 220ms picks it up (192 T-04). This was a
  // PointerSensor beside the TouchSensor — and pointer events fire for touch
  // too, so the PointerSensor's 6px rule won every time: a quick swipe up
  // over a table dragged it to the top edge and the page did not move. A
  // MouseSensor answers the mouse only; touch is the TouchSensor's alone.
  const sensors = useSensors(
    useSensor(MouseSensor,   { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor,   { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: TOUCH_TOLERANCE } }),
    // The chip handles and guest pills are focusable buttons (dnd-kit's
    // attributes), and dnd-kit's default instructions promised "press space
    // to pick up" with no sensor behind it — a keyboard user tabbed onto a
    // control that did nothing (AX8). Space lifts, arrows move, Space drops.
    useSensor(RowKeyboardSensor),
  );

  // Hebrew, with names — not dnd-kit's English "Draggable item chip-…".
  const dndA11y = useMemo(() => ({
    announcements: floorPlanAnnouncements(ev.guests, ev.tables, ev.seating),
    screenReaderInstructions: FLOOR_PLAN_SCREEN_READER_INSTRUCTIONS,
  }), [ev.guests, ev.tables, ev.seating]);

  const floorPlan  = ev.floorPlan ?? { image: null, tablePositions: {} };
  const hasImage   = !!floorPlan.image;
  // The sketch editor is where hosts get lost (drag, resize, fixtures), and
  // it only exists once a sketch is uploaded — so its tour opens then, the
  // first time, rather than with the tables screen's own (124).
  const sketchTour = useScreenTour(hasImage ? "floorplan" : null);
  const positions  = floorPlan.tablePositions ?? {};
  const placedIds  = new Set(Object.keys(positions));
  const seatedAt   = (tid) => ev.guests.reduce((n, g) => n + (ev.seating[g.id] === tid ? (g.count || 1) : 0), 0);
  const unplaced   = ev.tables.filter(t => !placedIds.has(t.id));
  // 192 T-05: tables the venue's map measured (`len`) are drawn at that size,
  // the way the hall tab draws them (hallLayout) — they were all drawn at one
  // default size, so a real hall of 30 became a pile of 23–127 overlapping
  // chips. A table placed by hand takes the hall's typical size. A sketch too
  // narrow to keep a typical table readable grows past the screen and scrolls
  // inside its frame.
  const measured = ev.tables.some(t => Number.isFinite(positions[t.id]?.len) && positions[t.id].len > 0);
  const sized = measured ? hallLayout(ev.tables, positions, frameW || 800, MIN_TABLE_PX) : null;
  // Only then does the frame scroll: a scrolling box clips, and a sketch that
  // fits keeps chips at its edges unclipped on a wide screen.
  const wide = !!sized && frameW > 0 && sized.roomW > frameW + 4;

  // ── Upload ────────────────────────────────────────────────────────────────

  const handleFile = async (file) => {
    if (!file || !file.type.startsWith("image/")) {
      showToast("יש לבחור קובץ תמונה (JPG, PNG)", "err");
      return;
    }
    try {
      const { dataUrl, width, height } = await compressSketch(file);
      patchEvent(e => ({
        ...e,
        // Spread the existing floorPlan: rebuilding it from scratch dropped
        // `elements`, so re-uploading a corrected venue sketch silently deleted
        // every חופה/במה/בר the host had placed.
        floorPlan: { ...e.floorPlan, image: dataUrl, tablePositions: e.floorPlan?.tablePositions ?? {},
                     aspect: aspectOf(width / height) },
      }));
      // Not before the write is known to have kept it (33b). The sketch is the
      // largest thing in storage; when the device is full persist() saves the
      // event WITHOUT it and the app says so — and this said "בהצלחה" over
      // that, about an image gone on the next reload. persist runs in an
      // effect after this render, so the answer is read a moment later.
      setTimeout(() => {
        if (floorPlansNotSaved().has(ev.id)) return;   // the app's own warning stands alone
        showToast("הסקיצה הועלתה בהצלחה ✓");
      }, 400);
    } catch {
      showToast("שגיאה בעיבוד התמונה", "err");
    }
  };

  // ── AI detection ──────────────────────────────────────────────────────────

  const handleDetect = async () => {
    if (!isSupabaseConfigured || !supabase) {
      showToast("זיהוי אוטומטי דורש חיבור לענן", "err");
      return;
    }
    // Signed out, the event has no cloud row to count the reading against —
    // "wait and try again" could never come true (192 T-03).
    if (!user) { setNeedsAccount(true); return; }
    // The one call in the product that spends the project's Anthropic key, and
    // it had no plan check at all — `canUseAI` existed, was tested, and had
    // zero call sites, so flipping PLAN_GATES_ENFORCED would have enforced
    // nothing here. While the switch is off this always allows; it is wiring,
    // not a decision about what is free.
    const aiGate = canUseAI(plan);
    if (!aiGate.allowed) {
      showToast(aiGate.upgradeNote || "הזיהוי האוטומטי אינו זמין בתוכנית הנוכחית", "warn");
      return;
    }
    if (!floorPlan.image) return;
    setDetecting(true);
    setDetResult(null);
    try {
      // The request, and the reading of its failures (rate limit, a hall too
      // big for one answer, not a hall), are shared with the hall's own
      // upload — utils/venueDetection.js.
      const res = await requestDetection(supabase, floorPlan.image, await imageSizeOf(floorPlan.image), ev.cloudId);
      if (!res.ok) { showToast(res.message, res.level); return; }
      setDetResult(res.data);
    } finally {
      setDetecting(false);
    }
  };

  // Put every unplaced table on the sketch in one action.
  //
  // Until now the ONLY way onto the sketch was: click the table in the unplaced
  // list, then click the spot — twice per table, fourteen times for a normal
  // wedding, before the map showed anything at all. That is what made this
  // screen feel like a craft exercise instead of a tool.
  //
  // The layout is a plain grid across the middle of the image in Hebrew reading
  // order (table 1 top-RIGHT), with the edges left clear, because that is where
  // the walls, the stage and the entrance are in nearly every hall. It is a
  // STARTING POINT, not an answer — dragging a chip is easy, and re-arranging
  // from something beats arranging from nothing.
  const autoArrange = () => {
    const missingNow = (ev.tables ?? []).filter(t => !positions[t.id]).length;
    const box = measureArrangeBox(containerRef.current);

    patchEvent(e => {
      const cur     = e.floorPlan?.tablePositions ?? {};
      const all     = e.tables ?? [];
      const missing = all.filter(t => !cur[t.id]);
      if (missing.length === 0) return e;

      // The grid is sized for the WHOLE room, not for the tables that happen to
      // be missing — and occupied slots are skipped.
      //
      // Sizing it by `missing.length` and writing straight into the slots put a
      // chip exactly on top of a hand-placed one: two chips render as one and
      // the host silently loses a table off the map. It bit twice, and the
      // second way is the ordinary workflow — arrange, add a table, arrange
      // again: with one table missing the grid collapses to a single slot at
      // (0.82, 0.5), which is where the sixth table of a fourteen-table grid
      // already is.
      //
      // Columns come from the sketch's measured width and a chip's width, not
      // from the table count (סב34d) — see arrangeGrid.
      const { cols, rows, dx, dy, slot } = arrangeGrid(all.length, box);
      // Comfortably under half the grid pitch, so one occupied chip can never
      // block more than the one slot it actually sits on.
      const minSep = Math.min(0.07, 0.4 * Math.min(dx, dy));

      const taken = Object.values(cur)
        .filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))
        .map(p => ({ x: p.x, y: p.y }));
      const isFree = p => taken.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= minSep);

      const next = { ...cur };
      let i = 0;
      // Bounded: at most one skip per already-placed chip, plus slack.
      const limit = cols * rows + all.length + 8;
      for (const t of missing) {
        let p = slot(i);
        while (!isFree(p) && i < limit) { i += 1; p = slot(i); }
        i += 1;
        next[t.id] = p;
        taken.push(p);
      }
      return { ...e, floorPlan: { ...e.floorPlan, tablePositions: next } };
    });

    // A sketch too small for every chip (a phone, a very wide photo) cannot
    // hold them apart; say so instead of a ✓ over a pile.
    const fits = arrangeGrid((ev.tables ?? []).length, box).fits;
    showToast(
      missingNow === 0 ? "כל השולחנות כבר על הסקיצה"
      : missingNow === 1 ? "שולחן אחד הונח על הסקיצה — גררו אותו למקום הנכון ✓"
      : !fits ? `${missingNow} שולחנות הונחו על הסקיצה, וחלקם חופפים כי היא קטנה מדי — גררו אותם למקום, או פתחו במסך רחב יותר`
      : `${missingNow} שולחנות הונחו על הסקיצה — גררו אותם למקום הנכון ✓`,
      !fits && missingNow > 1 ? "warn" : undefined
    );
  };

  const handleConfirmDetection = () => {
    const snapshot = detResult; // capture before async state clear
    // Added next to the tables already here; the venue's numbering, shapes,
    // angles and fixtures (158) — utils/venueDetection.js.
    patchEvent(e => applyDetection(e, snapshot));
    setDetResult(null);
    showToast("נוספו " + snapshot.tables.length + " שולחנות מהסקיצה ✓");
  };

  // ── Place table on image by clicking ─────────────────────────────────────

  const handleImageClick = (e) => {
    // A click on the bare sketch puts the selected table down.
    if (!placingId && !placingKind) { setSelectedId(null); setSelectedElId(null); return; }
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.min(0.94, Math.max(0.06, (e.clientX - rect.left) / rect.width));
    const y = Math.min(0.94, Math.max(0.06, (e.clientY - rect.top)  / rect.height));

    if (placingKind) {
      const kind = placingKind;
      patchEvent(ev => ({
        ...ev,
        floorPlan: {
          ...ev.floorPlan,
          elements: [...(ev.floorPlan?.elements ?? []), { id: uid(), kind, x, y, size: 1 }],
        },
      }));
      setPlacingKind(null);
      showToast("\"" + venueElement(kind).label + "\" נוסף למפה ✓");
      return;
    }

    patchEvent(ev => ({
      ...ev,
      floorPlan: {
        ...ev.floorPlan,
        tablePositions: {
          ...ev.floorPlan?.tablePositions,
          [placingId]: { x, y },
        },
      },
    }));
    setPlacingId(null);
    const t = ev.tables.find(t => t.id === placingId);
    showToast("\"" + (t?.name ?? "שולחן") + "\" מוקם על הסקיצה ✓");
  };

  // Remove a table from the sketch (unplace) — it returns to the "not placed"
  // strip. The table itself stays in the event; only its position is dropped.
  const removeFromSketch = (tableId) => {
    patchEvent(e => {
      const tp = { ...(e.floorPlan?.tablePositions ?? {}) };
      delete tp[tableId];
      return { ...e, floorPlan: { ...e.floorPlan, tablePositions: tp } };
    });
    const t = ev.tables.find(t => t.id === tableId);
    showToast("\"" + (t?.name ?? "שולחן") + "\" הוסר מהסקיצה");
  };

  const moveElement = (id, x, y) => {
    patchEvent(e => ({
      ...e,
      floorPlan: {
        ...e.floorPlan,
        elements: (e.floorPlan?.elements ?? []).map(el =>
          el.id === id ? { ...el, x, y } : el
        ),
      },
    }));
  };

  // A landmark removed while it held focus (Delete, or Enter on its ✕) hands
  // focus to the next landmark, or the one before, or the first button of
  // the landmark palette — the node it was on is gone, and focus fell to
  // <body>, back at the top of the page (192 AV-17, verifier).
  const fixturesRef = useRef(null);
  const focusAfterRemove = useRef(null);
  const focusOnly = useRef(false);
  const removeElement = (id, { refocus = false } = {}) => {
    const els = floorPlan.elements ?? [];
    const i = els.findIndex(el => el.id === id);
    if (refocus) {
      // To "החזירו" (192 r3): Enter undoes, Tab goes on into the sketch. It
      // went to the next landmark, and "החזירו" was last in the page, past
      // every table on the sketch — dozens of Tabs, in 8 seconds.
      focusAfterRemove.current = { undo: true, next: (els[i + 1] ?? els[i - 1])?.id ?? null };
    }
    if (i >= 0) {
      setRemovedEl({ el: els[i], index: i });
      startUndoClock();
    }
    setSelectedElId(null);
    patchEvent(e => ({
      ...e,
      floorPlan: {
        ...e.floorPlan,
        elements: (e.floorPlan?.elements ?? []).filter(el => el.id !== id),
      },
    }));
  };

  // "החזירו": the landmark goes back where it was, in its place in the list
  // (so the hall tab draws it the same), unless one with its id is back already.
  const undoRemove = (e) => {
    const r = removedEl;
    clearTimeout(removedTimer.current);
    setRemovedEl(null);
    if (!r) return;
    // From the keyboard, focus goes to the landmark it brought back — the
    // strip is gone, and focus would fall to <body>.
    if (e?.detail === 0) focusAfterRemove.current = { next: r.el.id };
    patchEvent(e => {
      const cur = e.floorPlan?.elements ?? [];
      if (cur.some(el => el.id === r.el.id)) return e;
      const next = [...cur];
      next.splice(Math.min(r.index, next.length), 0, r.el);
      return { ...e, floorPlan: { ...e.floorPlan, elements: next } };
    });
  };

  useEffect(() => {
    const want = focusAfterRemove.current;
    if (!want) return;
    focusAfterRemove.current = null;
    const next = (want.undo && undoBtnRef.current)
      || (want.next && containerRef.current?.querySelector(`[data-venue-id="${want.next}"]`));
    // Focus moves on; the ✕ does not come with it. Picking the next landmark
    // here put a live ✕ on it the moment the last one was removed.
    focusOnly.current = true;
    (next || fixturesRef.current?.querySelector("button"))?.focus();
    focusOnly.current = false;
  }, [floorPlan.elements]);

  // Every table on the sketch a step bigger or smaller at once (157) — a
  // sketch photographed from far away needs all of them smaller, not one.
  const resizeAll = (step) => {
    patchEvent(e => {
      const cur = e.floorPlan?.tablePositions ?? {};
      return {
        ...e,
        floorPlan: {
          ...e.floorPlan,
          tablePositions: Object.fromEntries(Object.entries(cur).map(([id, p]) =>
            [id, { ...p, size: clampSize((p.size ?? 1) + step) }])),
        },
      };
    });
  };

  // Set a table chip's size (scale) so it can match the physical table.
  const setTableSize = (tableId, size) => {
    patchEvent(e => {
      const cur = e.floorPlan?.tablePositions?.[tableId];
      if (!cur) return e;
      return {
        ...e,
        floorPlan: {
          ...e.floorPlan,
          tablePositions: { ...e.floorPlan.tablePositions, [tableId]: { ...cur, size } },
        },
      };
    });
  };

  // ── DnD ───────────────────────────────────────────────────────────────────

  const handleDragStart  = ({ active }) => setActiveId(active.id);
  const handleDragCancel = () => setActiveId(null);

  const handleDragEnd = ({ active, delta }) => {
    setActiveId(null);
    if (!active?.data?.current) return;
    const { type } = active.data.current;

    if (type === "chip") {
      // Reposition chip: apply delta relative to container size.
      // cur is read INSIDE patchEvent so we always use the latest committed
      // position, not a render-time snapshot that may have been stale.
      const { tableId } = active.data.current;
      const container = containerRef.current;
      if (!container) return;
      const { width, height } = container.getBoundingClientRect();
      patchEvent(e => {
        const cur = e.floorPlan?.tablePositions?.[tableId] ?? { x: 0.5, y: 0.5 };
        return {
          ...e,
          floorPlan: {
            ...e.floorPlan,
            tablePositions: {
              ...e.floorPlan?.tablePositions,
              [tableId]: {
                ...cur, // keep size
                x: Math.min(0.94, Math.max(0.06, cur.x + delta.x / width)),
                y: Math.min(0.94, Math.max(0.06, cur.y + delta.y / height)),
              },
            },
          },
        };
      });
      return;
    }
  };

  // Drag overlay content
  const activeTable = activeId?.startsWith("chip-")
    ? ev.tables.find(t => t.id === activeId.slice(5)) : null;

  // ── No image: show upload zone ────────────────────────────────────────────

  const hallPlaced = aspectOf(floorPlan.aspect) !== null
    && ev.tables.some(t => Number.isFinite(positions[t.id]?.x) && Number.isFinite(positions[t.id]?.y));
  const placeTable = (id, x, y) => patchEvent(e => ({ ...e, floorPlan: { ...(e.floorPlan || {}),
    tablePositions: { ...(e.floorPlan?.tablePositions || {}), [id]: { x, y } } } }));

  if (!hasImage) {
    return (
      <>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={e => { if (e.target.files[0]) handleFile(e.target.files[0]); e.target.value = ""; }}
        />
        {/* The map used to be an upload zone and nothing else, so a host who
            does not have a floor plan of their hall — which is most of them —
            saw an empty feature. The tables, their shapes and their occupancy
            are already known; the room can be drawn from them. Uploading a real
            sketch still replaces this with the real thing. */}
        {/* 192 T-06: a hall that has its places (read off the venue's map, or
            placed on a sketch on another device) is drawn as that hall — the
            hall tab's own drawing. The invented grid drew a different room
            (table 1 top-right instead of top-left, a "כניסה" that is not in
            the data, no dance floor) beside a hall tab showing the real one.
            The photo itself never leaves the device it was uploaded on. */}
        {hallPlaced ? (
          <>
            <p className={styles.mapNote}>
              זה האולם כפי שנשמר — כל שולחן במקומו. תמונת הסקיצה עצמה שמורה רק במכשיר שבו הועלתה; העלו אותה כאן כדי לערוך עליה.
            </p>
            <div className={styles.savedHall}><HallMap ev={ev} seatedAt={seatedAt} onPlace={placeTable} /></div>
          </>
        ) : <VenueCanvas tables={ev.tables} guests={ev.guests} seating={ev.seating} />}
        <UploadZone
          onClick={() => fileInputRef.current?.click()}
          onDrop={handleFile}
        />
      </>
    );
  }

  // ── Has image: show floor plan editor ─────────────────────────────────────

  const placingTableName = placingId ? (ev.tables.find(t => t.id === placingId)?.name ?? "") : "";

  return (
    <DndContext
      sensors={sensors}
      accessibility={dndA11y}
      collisionDetection={collisionStrategy}
      measuring={measuringConfig}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={e => { if (e.target.files[0]) handleFile(e.target.files[0]); e.target.value = ""; }}
      />

      {/* Toolbar */}
      <div data-tour="tables.sketchTools" className={styles.toolbar}>
        <button className={styles.toolBtn} onClick={autoArrange} type="button">
          <Icon name="sparkle" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />
          סדרו את השולחנות על הסקיצה
        </button>
        <button className={styles.toolBtn} onClick={() => fileInputRef.current?.click()}>
          החליפו תמונה
        </button>
        <span className={styles.sizeGroup} role="group" aria-label="גודל כל השולחנות">
          <span className={styles.sizeLabel}>גודל השולחנות</span>
          <button className={styles.toolBtn} type="button" onClick={() => resizeAll(-SIZE_STEP)} aria-label="הקטינו את כל השולחנות">−</button>
          <button className={styles.toolBtn} type="button" onClick={() => resizeAll(SIZE_STEP)} aria-label="הגדילו את כל השולחנות">+</button>
        </span>
        {/* The sketch tour, again (124) — the Shell's "?" explains the tables
            screen; this one explains the editor. */}
        <button className={styles.toolBtn} onClick={sketchTour.start} type="button" aria-label="סיור בעורך הסקיצה">
          <Icon name="question" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />
          סיור
        </button>
        {SHOW_AI_DETECT && (
          <button
            className={styles.toolBtnPrimary}
            onClick={handleDetect}
            disabled={detecting}
          >
            {detecting ? "מזהה..." : <><Icon name="sparkle" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />זיהוי שולחנות אוטומטי <AiTag /></>}
          </button>
        )}
        {placingId && (
          <span className={styles.toolHint}>
            לחצו על הסקיצה למקם את &ldquo;{placingTableName}&rdquo;
            <button className={styles.cancelPlace} onClick={() => setPlacingId(null)}>✕</button>
          </span>
        )}
      </div>
      {/* Said where the choice is made, not only in the privacy policy: the
          button sends the sketch to an outside AI service (Anthropic, via the
          detect-floor-plan function). Same facts as PrivacyScreen §2 and §6 —
          sent for analysis, not kept by us (audit 3.10, C24). A plain <a> in a
          new tab, so the editor's state survives the click. */}
      {SHOW_AI_DETECT && (
        <p className={styles.detectNote}>
          בזיהוי האוטומטי התמונה נשלחת לניתוח בשירות AI חיצוני (Anthropic) ולא נשמרת אצלנו.{" "}
          <a href="/privacy" target="_blank" rel="noopener noreferrer">מדיניות הפרטיות</a>
        </p>
      )}

      {/* Detection result */}
      {SHOW_AI_DETECT && detResult && (
        <div className={styles.detectionCard}>
          <div className={styles.detTitle}><Icon name="sparkle" size={16} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />זוהו {detResult.totalDetected} שולחנות בסקיצה</div>
          {detResult.note && <p className={styles.detNote}>{detResult.note}</p>}
          <div className={styles.detList}>
            {detResult.tables.map((t, i) => (
              <span key={i} className={styles.detPill}>{i + 1}: {t.seats} כיסאות</span>
            ))}
          </div>
          <div className={styles.detActions}>
            <button className={styles.toolBtnPrimary} onClick={handleConfirmDetection}>
              ✓ הוסיפו {detResult.tables.length} שולחנות
            </button>
            <button className={styles.toolBtn} onClick={() => setDetResult(null)}>בטלו</button>
          </div>
        </div>
      )}

      {/* "החזירו" after a landmark is removed. Fixed to the screen, but in the
          page it stands here, just before the sketch: a Tab from it goes on
          to the landmarks, and the keyboard is sent to it (192 r3 verifier —
          it was last in the page). "הסרתם", not "הוסר": the landmark's name
          may be feminine ("רחבת ריקודים", "חופה", "במה"). */}
      {removedEl && (
        <div className={styles.undoBar}
          onPointerEnter={holdUndoClock} onPointerLeave={startUndoClock}
          onFocus={holdUndoClock} onBlur={startUndoClock}>
          <span role="status">הסרתם את &ldquo;{removedLabel}&rdquo; מהסקיצה</span>
          <button type="button" ref={undoBtnRef} className={styles.undoBtn} onClick={undoRemove}
            aria-label={"החזירו את \u201c" + removedLabel + "\u201d לסקיצה"}>החזירו</button>
        </div>
      )}

      {/* Floor plan image with table chips */}
      <div className={wide ? styles.sketchFrame : undefined} ref={frameRef}>
      <div data-tour="tables.sketch"
        className={[styles.imageContainer, (placingId || placingKind) ? styles.placingMode : ""].filter(Boolean).join(" ")}
        ref={sketchRef}
        style={sized ? { width: sized.roomW } : undefined}
        onClick={handleImageClick}
      >
        <img
          className={styles.floorImage}
          src={floorPlan.image}
          alt="מפת אולם"
          draggable={false}
        />

        {(floorPlan.elements ?? []).map(el => (
          <VenueMarker
            key={el.id}
            element={el}
            containerRef={containerRef}
            selected={selectedElId === el.id}
            onSelect={() => { if (focusOnly.current) return; setSelectedElId(el.id); setSelectedId(null); }}
            onDeselect={() => setSelectedElId(null)}
            onMove={(x, y) => moveElement(el.id, x, y)}
            onRemove={(o) => removeElement(el.id, o)}
          />
        ))}

        {ev.tables
          .map((table, index) => ({ table, index }))
          .filter(({ table }) => positions[table.id])
          .map(({ table, index }) => {
            const pos = positions[table.id];
            return (
              <div
                key={table.id}
                style={{ position: "absolute", left: pos.x * 100 + "%", top: pos.y * 100 + "%" }}
              >
                <TableChipOnImage
                  table={table}
                  index={index}
                  seated={seatedAt(table.id)}
                  size={pos.size ?? 1}
                  fit={fit}
                  px={sized ? sized.sizeOf(table, pos) : null}
                  selected={selectedId === table.id}
                  onSelect={() => { setSelectedId(table.id); setSelectedElId(null); }}
                  onRemove={() => removeFromSketch(table.id)}
                  onResize={(s) => setTableSize(table.id, s)}
                />
              </div>
            );
          })}
      </div>
      </div>
      {wide && (
        <p className={styles.scrollHint}>הסקיצה רחבה מהמסך — גוללים אותה הצידה.</p>
      )}

      {/* Venue fixtures — chuppah, stage, bar… */}
      <div data-tour="tables.fixtures" className={styles.unplacedStrip} ref={fixturesRef}>
        <div className={styles.unplacedLabel}>
          {placingKind
            ? "לחצו על הסקיצה כדי למקם: " + venueElement(placingKind).label
            : "אלמנטים באולם — בחרו ולחצו על הסקיצה:"}
        </div>
        <div className={styles.unplacedList}>
          {VENUE_ELEMENTS.map(el => (
            <button
              key={el.value}
              className={[styles.unplacedBtn, placingKind === el.value ? styles.unplacedBtnActive : ""].filter(Boolean).join(" ")}
              onClick={e => { e.stopPropagation(); setPlacingId(null); setPlacingKind(placingKind === el.value ? null : el.value); }}
            >
              <Icon name={el.icon} size={15} /> {el.label}
            </button>
          ))}
          {placingKind && (
            <button className={styles.cancelPlace} onClick={() => setPlacingKind(null)}>ביטול</button>
          )}
        </div>
      </div>

      {/* Unplaced tables strip */}
      {unplaced.length > 0 && (
        <div className={styles.unplacedStrip}>
          <div className={styles.unplacedLabel}>
            {unplaced.length === ev.tables.length
              ? "בחרו שולחן ולחצו על הסקיצה כדי למקם אותו:"
              : unplaced.length + " שולחנות טרם מוקמו — בחרו ולחצו על הסקיצה:"}
          </div>
          <div className={styles.unplacedList}>
            {unplaced.map(t => (
              <button
                key={t.id}
                className={[styles.unplacedBtn, placingId === t.id ? styles.unplacedBtnActive : ""].filter(Boolean).join(" ")}
                onClick={e => { e.stopPropagation(); setPlacingKind(null); setPlacingId(placingId === t.id ? null : t.id); }}
              >
                <Icon name="hexagon" size={13} /> {t.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Drag overlay */}
      <DragOverlay>
        {activeTable && (
          <div className={[styles.tableChip, styles.overlayChip].join(" ")}>
            <div className={styles.chipBody}>
              <MapTable shape={activeTable.shape} capacity={activeTable.capacity}
                taken={seatedAt(activeTable.id)} showCount={false}
                label={glyphLabel(activeTable.name, ev.tables.indexOf(activeTable))} />
            </div>
          </div>
        )}
      </DragOverlay>

      {needsAccount && <MapNeedsAccount onClose={() => setNeedsAccount(false)} />}
      {sketchTour.open && <GuidedTour key="floorplan" steps={TOURS.floorplan} onClose={sketchTour.close} />}
    </DndContext>
  );
}
