import { serviceById } from "../../data/services.js";
import { PER_PAGE } from "../../data/nameTagSizes.js";
import ServiceLayout from "./ServiceLayout.jsx";

/**
 * Service page 5 of 6 — יום האירוע: the door (EntranceScreen), the greeter
 * link, the printed cards (NameTagsScreen). Checklist 87; reworked for 173.
 *
 * ── Verified before writing (87). What is NOT claimed, and why ─────────────
 *   • ARRIVALS DO NOT SYNC LIVE TO THE HOST'S DEVICE: the greeter's phone
 *     re-reads every 25s, the owner's screen refreshes on load. So: the host
 *     "opens their screen and sees the same number" — never "watch it live".
 *   • THE GREETER LINK NEEDS A CONNECTION (no retry queue) — said in notes.
 *   • QR scanning works on every phone with a camera since 28.9 (jsQR
 *     fallback), but name search stays the main way (104 is the owner's call)
 *     — said in notes, "גם באייפון" (copy60c.test.jsx).
 *   • Adding a walk-in is OWNER-ONLY; the greeter marks arrivals only, and
 *     that is enforced on the server (20260811000000_entrance_scoped_writes).
 *   • Phone search is owner-only too: the greeter RPC never returns phones.
 *   • No gift field at the door, no record of who marked an arrival.
 *   • Sheet counts come from data/nameTagSizes.js, the table NameTagsScreen
 *     prints by — typed as words once, they went stale (audit 3.10, C8).
 */

const SERVICE = serviceById("day");

export default function EventDayServiceScreen({ user = null }) {
  return (
    <ServiceLayout
      user={user}
      active={SERVICE.id}
      hero={{
        eyebrow: "יום האירוע",
        title: "האורחים מוצאים את השולחן.",
        soft: "אתם כבר על הרחבה.",
        /* Not "you see it live" — see the note above. */
        lead: "מי שעומד בכניסה מקליד שם, רואה מספר שולחן ומסמן שהגיע. אתם פותחים את המסך שלכם ורואים כמה כבר בפנים.",
        cta: { to: "/app", label: "נסו בחינם ←" },
        ghost: { href: "#door", label: "איך זה עובד בכניסה" },
        note: "כולל כרטיסי שולחן להדפסה ודף לצוות האולם.",
        picture: {
          src: "/shots-phone/checkin.jpg", width: "780", height: "1688", portrait: true,
          alt: "עמדת הכניסה בטלפון — מונה של כמה אורחים כבר נכנסו מתוך הסך הכל, חיפוש לפי שם או לפי שולחן, וקישור לדיילת",
        },
      }}
      stepsId="door"
      /* The one humorous line (owner 13.12) — from the recognition list the
         night of 173 cut. */
      quip={{ line: "דודה שהגיעה בלי לאשר.", tail: "עם שניים." }}
      stepsTitle="שלושה דברים מוכנים מראש"
      steps={[
        {
          title: "קישור לדיילת, לא החשבון שלכם",
          body: "בלי סיסמה. היא רואה שם, מקומות ושולחן — לא טלפונים — ויכולה רק לסמן הגעה.",
          picture: {
            src: "/shots/checkin.jpg", width: "2400", height: "1520",
            alt: "עמדת הכניסה אחרי חיפוש — האורח, מספר המקומות, השולחן שלו וכפתור הגיע/ה",
          },
        },
        {
          title: "כרטיסים, ישר מהדפדפן",
          body: `כרטיס שולחן מתקפל, כרטיס מקום לכל אורח, תג שם ומדבקה. כרטיס מקום יוצא ${PER_PAGE.card} בעמוד, וכרטיס שולחן ${PER_PAGE.table}.`,
          picture: {
            src: "/shots/nametags.jpg", width: "2400", height: "1520",
            alt: "מסך כרטיסי השולחן ותגי השם — גדלים לבחירה, בחירת קהל, ומונה של כמה כרטיסים וכמה דפים יודפסו",
          },
        },
        {
          title: "דף לצוות האולם",
          body: "רשימה לפי שולחן להדפסה — שמות בלבד למלצרים, וגרסה מלאה בשבילכם.",
          picture: {
            src: "/shots/seating.jpg", width: "2400", height: "1520",
            alt: "מסך סידור ההושבה — ממנו מדפיסים את הרשימה לפי שולחן",
          },
        },
      ]}
      factsTitle="בדלת עצמה"
      facts={[
        { title: "מחפשים גם בשם המלווה", body: "והמסך אומר דרך מי נמצא." },
        { title: "הגיעו שלושה מתוך חמישה", body: "מסמנים משפחה שלמה, או שם-שם." },
        { title: "שולחן שלם בלחיצה", body: "כשחבורה שלמה מגיעה יחד." },
        { title: "סופרים אנשים, לא שורות", body: "ומי שסירב לא נספר בכלל." },
        { title: "הגיע בלי לאשר?", body: "מוסיפים מהמכשיר שלכם, עם שולחן שיש בו מקום." },
        { title: "תג שם ומדבקה", body: `${PER_PAGE.tag} תגים או ${PER_PAGE.small} מדבקות בעמוד.` },
      ]}
      notes={[
        "יש גם סריקת קוד מההזמנה, בכל טלפון עם מצלמה — גם באייפון. החיפוש בשם הוא הדרך המרכזית.",
        "הקישור לדיילת עובד מול הרשת. באולם עם קליטה גרועה בדקו מראש, והחזיקו דף מודפס בצד.",
        "את הקישור לדיילת אפשר להפוך לצפייה בלבד, או להחליף — והקודם מפסיק לעבוד.",
      ]}
      close={{ title: "שהערב יתחיל בזמן, ואתם כבר בפנים." }}
    />
  );
}
