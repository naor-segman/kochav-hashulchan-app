/* 181 — the WhatsApp message the "help choosing" form writes. */

// Owner, 8.12: WhatsApp already gives us the name and the number, and a
// package is chosen by the kind of event and its size — so those two, both
// optional. Nothing filled in still sends the greeting.
export function helpMessage({ type, records }) {
  const n = String(records ?? "").trim();
  return [
    "היי, אשמח לעזרה בבחירת חבילה.",
    type && `האירוע: ${type}`,
    n && `בערך ${n} רשומות`,
  ].filter(Boolean).join("\n");
}
