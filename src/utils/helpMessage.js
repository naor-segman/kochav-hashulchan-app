/* 181 — the WhatsApp message the "help choosing" form writes. */

// Owner, 8.12: WhatsApp already gives us the name and the number, and a
// package is chosen by the kind of event and its size — so those two, both
// optional. Nothing filled in still sends the greeting. 181 part 2: a question
// the chat could not answer travels with it, so nobody types it twice.
export function helpMessage({ type, records, question }) {
  const n = String(records ?? "").trim();
  const q = String(question ?? "").trim();
  return [
    "היי, אשמח לעזרה בבחירת חבילה.",
    type && `האירוע: ${type}`,
    n && `בערך ${n} רשומות`,
    q && `השאלה שלי: ${q}`,
  ].filter(Boolean).join("\n");
}
