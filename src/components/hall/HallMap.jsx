import { useEffect, useRef, useState } from "react";
import MapTable from "../floorplan/MapTable.jsx";
import Icon from "../ui/Icon.jsx";
import { glyphLabel } from "../../utils/glyphLabel.js";
import { preferenceText } from "../../utils/tablePreference.js";
import { venueElement } from "../../data/constants.js";
import { hallLayout } from "./hallLayout.js";
import styles from "./HallMap.module.css";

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

export default function HallMap({ ev, seatedAt, onOpen, flagged, fitHeight }) {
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

  const tableButton = (t, i, size, angle) => (
    <button key={t.id} type="button" className={[styles.table, flagged?.has(t.id) ? styles.flag : ""].filter(Boolean).join(" ")}
      aria-label={`${t.name}, ${seatedAt(t.id)} מתוך ${t.capacity}${flagged?.has(t.id) ? " — כדאי לבדוק" : ""} — לחצו לעריכה`}
      onClick={() => onOpen(t.id)}>
      <MapTable shape={t.shape} capacity={t.capacity} taken={seatedAt(t.id)} label={glyphLabel(t.name, i)}
        size={size} angle={angle} showCount={size >= 72} />
      {preferenceText(t, ev) && <span className={styles.prefer} title="העדפה להושבה">{preferenceText(t, ev)}</span>}
    </button>
  );

  return (
    <>
      <div className={styles.frame} ref={frameRef}>
        <div className={styles.room} role="group" aria-label="מפת האולם"
          style={{ width: roomW, aspectRatio: String(aspect) }}>
          {(fp.elements || []).map(el => <Fixture key={el.id} el={el} roomW={roomW} />)}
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
 *  small marker when it did not (one placed by hand on the sketch). */
function Fixture({ el, roomW }) {
  if (!Number.isFinite(el.x) || !Number.isFinite(el.y)) return null;
  const meta = venueElement(el.kind);
  const label = el.label || meta?.label || "אחר";
  const icon = meta?.icon;
  // An area only when it is big enough to hold its own name; a sliver would
  // break the word letter by letter ("פסנת ר", measured at 390px).
  const area = el.len > 0 && el.wid > 0 && el.len * roomW >= 64 && el.wid * roomW >= 22;
  const style = { left: `${el.x * 100}%`, top: `${el.y * 100}%` };
  if (area) {
    Object.assign(style, {
      width: Math.max(28, el.len * roomW), height: Math.max(18, el.wid * roomW),
      transform: `translate(-50%, -50%)${el.angle ? ` rotate(${el.angle}deg)` : ""}`,
    });
  }
  return (
    <div className={[styles.fixture, area ? styles.area : styles.marker,
                     el.kind === "dancefloor" || el.kind === "stage" ? styles.solid : ""].filter(Boolean).join(" ")}
      style={style} title={label}>
      <span className={styles.fixtureText} style={el.angle && area ? { transform: `rotate(${-el.angle}deg)` } : undefined}>
        {icon && <Icon name={icon} size={14} />}
        <span>{label}</span>
      </span>
    </div>
  );
}
