/* 159/160 — what a table's seating preference says, in words. */
import { getSideLabels } from "./eventHelpers.js";
import { preferenceOf } from "../logic/seating.js";

/* Said once, behind an ⓘ (owner, 8.12: "שיהיה ברור אבל לא בולט מדי"):
   a wish, not a placement; no table has to have one; two examples. */
export const PREFERENCE_HELP =
  "זו העדפה, לא שיבוץ: ההושבה האוטומטית תושיב כאן קודם את מי שבחרתם, ותשלים את שאר המקומות. " +
  "לא צריך לסמן בכל שולחן — רק איפה שחשוב לכם. למשל: \"חברים מהצבא\" בשולחן האבירים, " +
  "או \"משפחה קרובה\" בשולחן שליד הרחבה.";

/** A short line for the hall: what a table prefers ("חברים · צד דנה"), or null. */
export function preferenceText(table, ev) {
  const p = preferenceOf(table);
  if (!p) return null;
  const side = p.side ? getSideLabels(ev)[p.side] : null;
  return [p.group, side].filter(Boolean).join(" · ");
}
