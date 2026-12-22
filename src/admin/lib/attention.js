/* "מחכה לכם" — the home screen's queue (WORKPLAN 176, spec §4.1, goal 1:
   three seconds to "does anything need me?").

   Built ONLY from real conditions in admin_overview(). Nothing here is a
   reminder, a tip or a number shown for its own sake: every row is something
   that is true right now and has a screen where it is dealt with. On a quiet
   day the list is empty and the screen says "הכל בסדר".

   Pure, so the rules are tested without a browser. Severity is a word, not a
   colour: "red" = something is broken or money is stuck, "warn" = needs a
   look soon. The sentence carries the meaning; the dot only repeats it. */

import { purgeHealth } from "./health.js";
import { israelWhen } from "./noticeForm.js";

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const he = (v) => Number(v).toLocaleString("he-IL");

/** AI calls today at or above this share of the daily cap → a row. */
export const AI_NEAR_CAP = 0.8;

/**
 * `extra` (spec night2 §2.4), both optional:
 *   health  admin_health() — the nightly purge, orphaned files, the notice
 *           (absent while the migration waits: those rows are simply skipped)
 *   whoami  the guard's session — { mfaEnrolled } (null = unknown, no row)
 */
export function buildAttentionItems(overview, { health = null, whoami = null, now = Date.now() } = {}) {
  if (!overview || typeof overview !== "object") return [];
  const q = overview.queue ?? {};
  const items = [];

  if (health && typeof health === "object") {
    const v = purgeHealth(health, now).verdict;
    if (v === "failed") items.push({ id: "purge", severity: "red", to: "/admin/health", text: "הניקוי הלילי של התמונות נכשל" });
    if (v === "stale") items.push({ id: "purge", severity: "red", to: "/admin/health", text: "הניקוי הלילי לא רץ יותר מיממה" });
  }
  if (whoami?.mfaEnrolled === false) {
    items.push({ id: "mfa", severity: "red", to: "/admin/settings#mfa",
      text: "הכניסה לפאנל לא מוגנת בשני שלבים — מפעילים בהגדרות (2 דקות)" });
  }

  const errors = n(q.errors_unseen_groups);
  if (errors > 0) {
    items.push({ id: "errors", severity: "red", to: "/admin/errors",
      text: errors === 1 ? "סוג שגיאה חדש אחד באתר — כדאי להציץ" : `${he(errors)} סוגי שגיאות חדשים באתר — כדאי להציץ` });
  }

  const pastDue = n(overview.purchases?.past_due);
  if (pastDue > 0) {
    items.push({ id: "past_due", severity: "red", to: "/admin/purchases?f=past_due",
      text: pastDue === 1 ? "רכישה אחת שהתשלום עליה נכשל" : `${he(pastDue)} רכישות שהתשלום עליהן נכשל` });
  }

  const feedback = n(q.feedback_unseen);
  if (feedback > 0) {
    items.push({ id: "feedback", severity: "warn", to: "/admin/feedback",
      // "פתוחות" since 195.7b: not done yet — לא טופלה or בטיפול.
      text: feedback === 1 ? "תקלה או פנייה אחת עוד לא טופלה" : `${he(feedback)} תקלות ופניות עוד לא טופלו` });
  }

  const cap = n(q.ai_cap);
  const today = n(q.ai_today);
  if (cap > 0 && today >= cap * AI_NEAR_CAP) {
    items.push({ id: "ai_today", severity: today >= cap ? "red" : "warn", to: "/admin/limits",
      text: today >= cap
        ? `זיהויי ה־AI היום הגיעו למגבלה היומית: ${he(today)} מתוך ${he(cap)}`
        : `זיהויי ה־AI היום קרובים למגבלה היומית: ${he(today)} מתוך ${he(cap)}` });
  }

  const capped = n(q.ai_capped_events_7d);
  if (capped > 0) {
    items.push({ id: "ai_capped", severity: "warn", to: "/admin/events?flag=ai_capped",
      text: capped === 1 ? "אירוע אחד הגיע למגבלת ה־AI בשבוע האחרון" : `${he(capped)} אירועים הגיעו למגבלת ה־AI בשבוע האחרון` });
  }

  const near = n(q.near_cap_accounts);
  if (near > 0) {
    items.push({ id: "near_cap", severity: "warn", to: "/admin/customers?f=near_cap",
      text: near === 1 ? "חשבון אחד קרוב למגבלת השימוש" : `${he(near)} חשבונות קרובים למגבלת השימוש` });
  }

  if (health && typeof health === "object") {
    const orphans = n(health.orphans?.objects);
    if (orphans > 0) {
      items.push({ id: "orphans", severity: "warn", to: "/admin/health",
        text: orphans === 1 ? "קובץ אחד שלא שייך לאף אירוע" : `${he(orphans)} קבצים שלא שייכים לאף אירוע` });
    }
    if (health.notice?.active_now) {
      const end = israelWhen(health.notice.ends_at);
      items.push({ id: "notice", severity: "warn", to: "/admin/notice",
        text: `הודעה מוצגת ללקוחות${end ? ` עד ${end.date} בשעה ${end.time}` : ""}` });
    }
  }

  return items;
}
