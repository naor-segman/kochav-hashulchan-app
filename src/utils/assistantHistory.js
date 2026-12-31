/* The conversation with the bot inside the app, kept on THIS device (owner,
 * 31.12: "מקפיץ את השיחה וגם את ההיסטוריה של השיחה"). The server still keeps
 * none of it. One per account; it leaves with the account at sign-out and with
 * "מחיקת נתונים מקומיים" (accountLeftovers.js), and turns older than 30 days
 * leave by themselves. */
export const HISTORY_PREFIX = "kh_assistant:";
export const HISTORY_MAX = 60;                 // turns, both sides
const MAX_AGE_MS = 30 * 24 * 60 * 60_000;      // a retention window, not a calendar date

const valid = (m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text && Number.isFinite(m.at);

export function readAssistantHistory(userId, now = Date.now()) {
  if (!userId) return [];
  try {
    const rows = JSON.parse(localStorage.getItem(HISTORY_PREFIX + userId) || "[]");
    if (!Array.isArray(rows)) return [];
    const kept = rows.filter(m => valid(m) && now - m.at < MAX_AGE_MS)
      .map(({ role, text, at, local, offer }) => ({ role, text, at, ...(local ? { local: true } : {}), ...(offer ? { offer: true } : {}) }));
    if (kept.length !== rows.length) writeAssistantHistory(userId, kept);
    return kept;
  } catch { return []; }
}

export function writeAssistantHistory(userId, chat) {
  if (!userId) return;
  try {
    if (!chat.length) localStorage.removeItem(HISTORY_PREFIX + userId);
    else localStorage.setItem(HISTORY_PREFIX + userId, JSON.stringify(chat.slice(-HISTORY_MAX)));
  } catch { /* blocked or full — the conversation still lives in the window */ }
}

/** Every account's conversation on this device. */
export function clearAssistantHistory() {
  try {
    Object.keys(localStorage).filter(k => k.startsWith(HISTORY_PREFIX)).forEach(k => localStorage.removeItem(k));
  } catch { /* blocked */ }
}

/** What goes to the server: the last `turns` questions and what lies between
 *  them — starting and ending with the customer's turn, alternating (the
 *  server refuses anything else). `local` turns never go. */
export function recentTurns(chat, turns = 6) {
  const sent = chat.filter(m => !m.local).map(({ role, text }) => ({ role, text }));
  // A pair, or nothing: a page reloaded while the bot was answering leaves a
  // question alone, and the 30 days or the cap can leave an answer alone.
  const paired = sent.filter((m, i) => i === sent.length - 1 ? m.role === "user"
    : m.role === "user" ? sent[i + 1].role === "assistant" : sent[i - 1]?.role === "user");
  return paired.slice(-(turns * 2 - 1));
}
