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

export default function HallMap({ ev, seatedAt, onOpen, onOpenFixture, flagged, fitHeight }) {
  const frameRef = useRef(null);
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

  // Every table's px box, so a fixture's name can keep off them (9.12).
  const roomH = roomW / aspect;
  const tableBoxes = placed.map(({ t, pos }) => {
    const size = sizeOf(t, pos);
    const b = bounds(t.shape, Math.max(1, Math.round(t.capacity) || 1), pos.angle || 0);
    const w = (b.w * size) / 100, h = (b.h * size) / 100;
    return { left: pos.x * roomW - w / 2, top: pos.y * roomH - h / 2, w, h };
  });
  const elements = (fp.elements || []).filter(el => Number.isFinite(el.x) && Number.isFinite(el.y));
  const fixturePlaces = placeFixtures(elements.map(el => ({
    ...el, label: el.label || venueElement(el.kind)?.label || "אחר", icon: venueElement(el.kind)?.icon,
  })), tableBoxes, roomW, roomH);

  const tableButton = (t, i, size, angle) => (
    <button key={t.id} type="button" className={[styles.table, flagged?.has(t.id) ? styles.flag : ""].filter(Boolean).join(" ")}
      aria-label={`${t.name}${isReserve(t) ? ", רזרבה" : ""}, ${seatedAt(t.id)} מתוך ${t.capacity}${flagged?.has(t.id) ? " — כדאי לבדוק" : ""} — לחצו לעריכה`}
      onClick={() => onOpen(t.id)}>
      <MapTable shape={t.shape} capacity={t.capacity} taken={seatedAt(t.id)} label={glyphLabel(t.name, i)}
        size={size} angle={angle} reserve={isReserve(t)} shortCount />
      {preferenceText(t, ev) && <span className={styles.prefer} title="העדפה להושבה">{preferenceText(t, ev)}</span>}
    </button>
  );

  return (
    <>
      <div className={styles.frame} ref={frameRef}>
        <div className={styles.room} role="group" aria-label="מפת האולם"
          style={{ width: roomW, aspectRatio: String(aspect) }}>
          {elements.map((el, n) => <Fixture key={el.id} el={el} place={fixturePlaces[n]} onOpen={onOpenFixture} />)}
          {placed.map(({ t, i, pos }) => (
            <div key={t.id} className={styles.spot} style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}>
              {tableButton(t, i, sizeOf(t, pos), pos.angle || 0)}
            </div>
          ))}
        </div>
      </div>
      {frameW > 0 && roomW > frameW + 4 && (
        <p className={styles.scrollHint}>האולם רחב מהמסך — גוללים אותו הצידה</p>
      )}
      {unplaced.length > 0 && (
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
  const { area, box, compact, labelAt } = place;
  const style = area && el.angle
    ? { left: box.left + box.w / 2, top: box.top + box.h / 2, width: box.w, height: box.h,
        transform: `translate(-50%, -50%) rotate(${el.angle}deg)` }
    : { left: box.left, top: box.top, width: box.w, height: box.h };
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
