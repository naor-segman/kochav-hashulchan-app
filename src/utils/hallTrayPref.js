/**
 * The hall tray open or closed — the host's last choice, on this device
 * (owner, 30.12 — 195 round 3: "מגש שנפתח ונסגר"). A convenience like the
 * records notice's ✕: kept in localStorage, never on the event, so nothing
 * crosses the cloud mappers and nothing is lost if it is not kept (private
 * mode, blocked storage — the tray just opens, as it did before).
 */
const KEY = "unica_hall_tray_v1";

/** true = closed, false = open, null = never chosen on this device. */
export function readTrayCollapsed() {
  try {
    const v = localStorage.getItem(KEY);
    return v === "closed" ? true : v === "open" ? false : null;
  } catch {
    return null;
  }
}

export function writeTrayCollapsed(collapsed) {
  try {
    localStorage.setItem(KEY, collapsed ? "closed" : "open");
  } catch { /* storage blocked: the choice holds for this visit only */ }
}

/**
 * Closed or open now. Open while the map has no table on it and the host has
 * not chosen on this screen — placing is the only thing to do there, and a
 * closed tray would hide the tables to place. Otherwise the last choice on
 * this device (open when there is none). A tray with nothing in it has no
 * toggle and is never closed.
 */
export function trayCollapsed({ waiting, onMap, choice, chosenHere }) {
  if (!(waiting > 0)) return false;
  if (onMap === 0 && !chosenHere) return false;
  return choice === true;
}
