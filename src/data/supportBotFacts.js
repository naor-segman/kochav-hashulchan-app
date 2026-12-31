/**
 * What the support assistant ("שאלו את העוזר", WORKPLAN 195 — 16c/16d, owner
 * 30.12) is allowed to know.
 *
 * It answers signed-in customers from the app's OWN help content and nothing
 * else: the help page's questions and answers (HelpScreen.jsx's FAQ, read by
 * qa/lib/helpFaq.mjs and passed in), the screens of an
 * event as the app names them (eventAreas.js), how each thing is done, button
 * by button (supportHowTo.js, 31.12), what a customer can do alone
 * (the customer-facing half of the panel's "איך מטפלים בפנייה",
 * src/admin/components/SupportGuide.jsx — "מה מסבירים בטלפון"), and the
 * package/price facts the package chat already uses (advisorFacts.js, read by
 * the edge function from its own generated copy). Prices and features are
 * never typed here.
 *
 * The edge function cannot import from src/ (Supabase deploys
 * supabase/functions only): `node qa/genSupportFacts.mjs` writes this object
 * into supabase/functions/_shared/supportFacts.js, and
 * supabase/tests/supportFacts.test.js fails the moment the two differ (bug
 * class 6).
 */
import { COMPANY, supportEmail } from "./company.js";
import { AREAS } from "./eventAreas.js";
import { HOW_TO } from "./supportHowTo.js";

/* "מה מסבירים בטלפון (הלקוח עושה לבד)" — SupportGuide.jsx, in the customer's
   words (plural, as the app speaks). When that section changes, change this
   list and run the generator. Things only the team can do are in TEAM_ONLY. */
export const SELF_SERVE = [
  { q: "שכחתי סיסמה", a: "במסך הכניסה לוחצים \"שכחתם סיסמה?\" ומקבלים קישור לאיפוס במייל." },
  { q: "עבדתי בטלפון ולא רואה במחשב", a: "פותחים את האפליקציה בטלפון, עם אינטרנט, ומחכים רגע — היא שומרת לענן. מה שעוד לא נשמר בענן נמצא רק בטלפון. מצב השמירה מופיע בסרגל העליון באירוע." },
  { q: "אישורי הגעה לא נכנסו לרשימה", a: "פותחים את מסך \"אישורי הגעה\" באירוע — שם התשובות נקלטות לרשימה." },
  { q: "אורח אומר שהקישור לא עובד", a: "שולחים לו שוב את הקישור ממסך \"קישורים לאורחים\" (ייתכן שהוחלף). קישור אישי מחליפים בטופס העריכה של האורח, ב\"החליפו קישור\"." },
  { q: "נמחק לי משהו באירוע", a: "במסך \"פרטי האירוע\": \"לגרסאות הקודמות\" — בוחרים גרסה מלפני המחיקה ומשחזרים. אירוע שלם שנמחק — \"אירועים שנמחקו\" מתחת לרשימת האירועים, עד 30 יום מהמחיקה." },
  { q: "רוצה למחוק את החשבון", a: "במסך \"החשבון שלי\": \"מחיקת החשבון\", ומקלידים \"מחיקה\" לאישור. אם יש בחשבון רכישה פעילה — זה נעשה דרכנו, בפנייה לתמיכה." },
];

/* What only the team can do (SupportGuide.jsx, "מה משנים מרחוק") — the
   assistant offers to pass these on, it never explains a way to do them alone. */
export const TEAM_ONLY = [
  "אישור מייל ידנית (\"לא קיבלתי מייל אישור\")",
  "שינוי כתובת המייל של החשבון",
  "העברת אירוע לחשבון אחר",
  "שליחת רשימת האורחים כקובץ מטעמנו",
  "רכישה, תשלום, החזר כספי, ביטול או הגדלת חבילה",
  "מחיקת אירוע ששולם",
];

/** The screens of an event, as the app names them — so "where is X" has an answer. */
function screens() {
  return AREAS.map(a => ({
    area: a.label,
    screens: a.items.map(i => ({ name: i.label, what: i.hint || "" })),
  }));
}

/** @param {{q: string, a: string}[]} faq  the help page's FAQ (qa/lib/helpFaq.mjs) */
export function buildSupportFacts(faq) {
  return {
    brand: COMPANY.name,
    supportEmail: supportEmail(),
    screens: screens(),
    howTo: HOW_TO,
    faq: faq.map(({ q, a }) => ({ q, a })),
    selfServe: SELF_SERVE,
    teamOnly: TEAM_ONLY,
    // The way to a person — in the chat's own header.
    reachUs: "\"פנייה לתמיכה\" בראש החלון הזה — או להעביר את השיחה הזו לצוות, ונחזור אליכם למייל של החשבון.",
  };
}
