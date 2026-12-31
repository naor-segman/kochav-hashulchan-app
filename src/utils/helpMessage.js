/* 181 — the WhatsApp message the package chat's links write. */

// A question the chat could not answer travels with it, so nobody types it
// twice. (Until 31.12 the window also had two fields — the kind of event and
// its size; the bot asks about them now.)
export function helpMessage({ question } = {}) {
  const q = String(question ?? "").trim();
  return ["היי, אשמח לעזרה בבחירת חבילה.", q && `השאלה שלי: ${q}`].filter(Boolean).join("\n");
}
