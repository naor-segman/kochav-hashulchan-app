import { serviceById } from "../../data/services.js";
import ServiceLayout from "./ServiceLayout.jsx";
import { VAPID_PUBLIC_KEY } from "../../utils/pushSubscription.js";

/* 166 — the evening summary exists only in a build that carries the VAPID
 * public key (pushSubscription.js offers nothing without it). The note says
 * what THIS build does: "no notifications" was true until 166, and stays the
 * sentence wherever the summary is not offered. */
const SUMMARY_OFFERED = !!VAPID_PUBLIC_KEY;

/**
 * Service page 3 of 6 — תכנון האירוע: לוח משימות, תקציב, ספקים. 87; 173.
 *
 * ── Audited before it was written (87); what 173 kept ───────────────────────
 *   • TASKS HAVE NO REMINDERS and no assignees — said in notes. A host who
 *     expects the phone to buzz per task has bought the wrong thing. Since 166
 *     there is ONE notification: the evening summary, opt-in on the account
 *     screen, at most once a day and only when something is new — the note
 *     says exactly that, and only in a build that offers it (SUMMARY_OFFERED).
 *   • The starter list is offered once, on an empty board, by event type —
 *     described as a starting point. Its dates count back from the event; a
 *     date already past is dropped, so "עם תאריכים" is not "every task dated".
 *   • The vendor `payment` tag is chosen by hand, not derived from price/paid
 *     — never called automatic.
 *   • WhatsApp only; there is no tel: link in the app.
 *   • The numbers in the screenshots are a seeded example, not statistics.
 * 173 dropped the counts (15 tasks for a wedding, seven budget categories,
 * eleven vendor types) from the copy: every number on a page is one more thing
 * to keep true, and none of them was what sells the screen.
 */

const SERVICE = serviceById("planning");

export default function PlanningServiceScreen({ user = null }) {
  return (
    <ServiceLayout
      user={user}
      active={SERVICE.id}
      hero={{
        eyebrow: "תכנון האירוע",
        title: "חודשים של הכנות.",
        soft: "רשימה אחת שזוכרת הכל.",
        lead: "משימות מוכנות לסוג האירוע שלכם, תקציב מתוכנן מול בפועל, וספקים עם מה שנשאר לשלם.",
        cta: { to: "/app", label: "התחילו לתכנן ←" },
        ghost: { href: "#how", label: "מה יש בפנים" },
        /* With no account the data is on ONE device; sync needs the (free) account. */
        note: "הכל נשמר תוך כדי — ועם חשבון חינמי גם מסתנכרן בין המחשב לטלפון.",
        picture: {
          src: "/shots/tasks.jpg", width: "2400", height: "1520",
          alt: "לוח המשימות — שלוש עמודות לביצוע, בתהליך והושלם, עם תאריכי יעד ותג עדיפות לכל משימה",
        },
      }}
      /* The one humorous line (owner 13.12) — from the recognition list the
         night of 173 cut. */
      quip={{ line: "מה סוכם עם הקייטרינג?", tail: "מישהו זוכר. לא אתם." }}
      stepsTitle="במקום פתקים, צ׳אטים ואקסל"
      steps={[
        {
          title: "תקציב שאומר את האמת",
          body: "מתוכנן מול בפועל בכל שורה, עלות לאורח, וחריגה שנצבעת מיד.",
          picture: {
            src: "/shots/costs.jpg", width: "2400", height: "1520",
            alt: "מסך תכנון התקציב — תקציב מתוכנן מול בפועל, עלות לאורח, ופירוט לפי קטגוריה עם ההפרש בכל שורה",
          },
        },
        {
          title: "כל ספק בשורה אחת",
          body: "מה סוכם, כמה שולם וכמה נשאר. מי שלא ממשיכים איתו — לא נספר.",
          picture: {
            src: "/shots/vendors.jpg", width: "2400", height: "1520",
            alt: "מסך הספקים — סיכום של סך מחויב, שולם ונותר לשלם, ורשימת ספקים עם סטטוס ומחיר לכל אחד",
          },
        },
      ]}
      factsTitle="בקטנה"
      facts={[
        { title: "לא מתחילים מדף ריק", body: "רשימת משימות לפי סוג האירוע, עם תאריכים שנספרים אחורה." },
        { title: "מה שבאיחור — באדום", body: "ומונה \"באיחור\" בראש הלוח." },
        { title: "עדיפות והערה", body: "טלפון, סכום, מה סוכם — ליד המשימה." },
        { title: "בדיקה לקייטרינג", body: "השורה מתפרקת למנה: אורחים כפול מחיר." },
        { title: "ארבעה מצבים לספק", body: "בבירור · קיבלנו הצעה · סגור · לא ממשיכים." },
        { title: "וואטסאפ בלחיצה", body: "הטלפון של הספק הופך לקישור." },
      ]}
      notes={[
        SUMMARY_OFFERED
          ? "אין צלצול על כל משימה: זה לוח שפותחים כשרוצים לדעת מה נשאר. מי שרוצים, מפעילים ב\"החשבון שלי\" סיכום אחד בערב לטלפון, רק כשיש משהו חדש."
          : "אין התראות: זה לוח שפותחים כשרוצים לדעת מה נשאר, לא אפליקציה שמצלצלת.",
      ]}
      close={{ title: "מתחילים לתכנן, עוד הערב." }}
    />
  );
}
