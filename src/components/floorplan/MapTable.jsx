import { memo } from "react";
import { VB, topSize, chairSize, chairs, bounds, fullness } from "./mapTableGeometry.js";
import styles from "./MapTable.module.css";

/**
 * A table as a hall plan draws it (157, owner 8.12: "זה הלב של המוצר זה חייב
 * להיראות טוב ומקצועי"). The tabletop, a chair at every place — filled when
 * someone sits there — and the table's number set large in the middle. How
 * full it is, in words, sits under it with no box: a white halo keeps it
 * legible over any photograph of a hall.
 *
 * Pure SVG + one line of text, so the generated hall and the uploaded sketch
 * draw tables the same way.
 */
/** `size` is the px width of a 100-unit drawing: a round 10-seater comes out
    about 0.85 × size wide, a banquet table wider and shorter. */
/** `angle` (158) turns the table as the venue's map draws it — the tabletop and
    its chairs, never the number, which stays upright to be read. */
function MapTable({ shape = "round", capacity = 10, taken = 0, label, size = 100, angle = 0, showCount = true, countClassName = "", reserve = false, shortCount = false, children }) {
  const cap = Math.max(1, Math.round(capacity) || 1);
  const full = Math.max(0, Math.round(taken) || 0);
  const state = fullness(full, cap);
  const top = topSize(shape);
  const seat = chairSize(cap);
  const c = VB / 2;
  const turn = Number.isFinite(angle) ? ((Math.round(angle) % 180) + 180) % 180 : 0;
  const box = bounds(shape, cap, turn);
  const text = String(label ?? "");
  // A number fills the top; a word ("הורי") steps down so it stays inside it.
  // And never under 11px on screen (158, 9.12: a hall map fitted to a phone
  // drew a round table 34px wide and its number at 8px). Below ~42px the units
  // grow to hold 11px, up to what the tabletop can still contain.
  const base = text.length <= 2 ? 26 : text.length <= 3 ? 21 : 15;
  const fsMax = text.length <= 2 ? 38 : text.length <= 3 ? 28 : 18;
  const fs = Math.min(fsMax, Math.max(base, (11 * 100) / Math.max(1, size)));

  return (
    <span className={[styles.wrap, styles["state_" + state], full > 0 && state === "open" ? styles.partial : "", reserve ? styles.reserve : ""].filter(Boolean).join(" ")}>
      {/* `children` sit over the drawing itself (an editor's handles go on
          the table's corners, not beside the words under it). */}
      <span className={styles.drawing}>
      <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
        width={(box.w * size) / 100} height={(box.h * size) / 100}
        className={styles.svg} aria-hidden="true">
        <g transform={turn ? `rotate(${turn} ${c} ${c})` : undefined}>
        {chairs(shape, cap).map((ch, i) => (
          <rect
            key={i}
            x={ch.x - seat.w / 2} y={ch.y - seat.h / 2}
            width={seat.w} height={seat.h} rx="1.6"
            transform={`rotate(${ch.rot} ${ch.x} ${ch.y})`}
            className={i < full ? styles.chairOn : styles.chair}
          />
        ))}
        {top.kind === "rect"
          ? <rect x={c - top.hw} y={c - top.hh} width={top.hw * 2} height={top.hh * 2} rx="3" className={styles.top} />
          : <ellipse cx={c} cy={c} rx={top.hw} ry={top.hh} className={styles.top} />}
        </g>
        <text x={c} y={c} dy="0.35em" textAnchor="middle" className={styles.num} style={{ fontSize: fs }}>
          {text}
        </text>
      </svg>
      {children}
      </span>
      {/* 187a — a table the venue keeps in reserve says so on the plan. */}
      {reserve && <span className={styles.reserveTag}>רזרבה</span>}
      {showCount && (shortCount ? (
        // 187b — the venue's map, where most tables are too small for words
        // (owner 11.12: "למה הוא ציין כמה מתוך כמה רק על השולחנות של ה-24?"
        // — only tables drawn 72px and wider showed it). Every table there
        // carries the short form, isolated left-to-right so the slash cannot
        // reverse it (bug class 7, measured with Range rects in
        // qa/detectFloorPlanUi.mjs).
        <bdi dir="ltr" className={[styles.count, countClassName].filter(Boolean).join(" ")}>{full}/{cap}</bdi>
      ) : (
        // "8 מתוך 10", never "8/10" — a bare slash between numbers paints
        // reversed in an RTL line (CLAUDE.md, bug class 7).
        <span className={[styles.count, countClassName].filter(Boolean).join(" ")}>{full} מתוך {cap}</span>
      ))}
    </span>
  );
}

// A pure drawing of primitive props: a hall of 150 tables re-rendered every one
// of them — chairs, geometry — when a single table changed (11.12).
export default memo(MapTable);
