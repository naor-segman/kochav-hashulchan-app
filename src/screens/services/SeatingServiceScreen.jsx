import { COMPANY } from "../../data/company.js";
import { serviceById } from "../../data/services.js";
import ServiceLayout from "./ServiceLayout.jsx";
import styles from "./ServicePage.module.css";

/**
 * Service page 1 of 6 — סידורי הושבה. Checklist 87; reworked for 173/174.
 *
 * The flag: the one thing the product does that others sell as a human
 * service. 174 (owner 7.12) asked for our three advantages to stand out —
 * automatic seating, guests from the phone, and where AI works — and this
 * page is where all three meet, in the order a host meets them: guests from
 * the contacts (step 1), the hall from a photo of the venue's map, by AI
 * (step 2), and the one press (step 4).
 *
 * ── Every number on this page is measured ───────────────────────────────────
 * 58 rows, 96 seats, 14 tables, 5 constraints, 0 violations: what
 * `qa/marketingShots.mjs` read back out of the running product when it took
 * the screenshots here — it presses the host's button and refuses to emit an
 * image if the result has violations. A number appears only if it came out of
 * a run (CLAUDE.md: no invented statistics).
 *
 * ── Claims, checked against the code (12.12) ────────────────────────────────
 *   • Constraints are BEST EFFORT and the misses are flagged by name (audit
 *     3.10, C6; serviceClaims.test.js runs the engine to prove it).
 *   • Contacts: the .vcf export on every phone, the picker on Android Chrome
 *     only (components/guests/ContactsPicker.jsx) — so "מאנשי הקשר בטלפון",
 *     never "בלחיצה מכל טלפון".
 *   • Excel import exists since 153 (rules first, AI only when the columns are
 *     not recognised). The map reading needs an account (MapNeedsAccount.jsx)
 *     — said in the facts.
 *   • The AI picture is the HALL it builds (tables.jpg), not the reading
 *     itself: that needs an account and the live AI function, which a local
 *     capture does not have. The alt says what the picture shows.
 */

const SERVICE = serviceById("seating");

const STATS = (
  <section className={styles.proof}>
    <div className={styles.sectionInner}>
      <h2 className={styles.h2}>הרצה אחת. אולם שלם.</h2>
      <p className={styles.proofSub}>לא הדמיה: חתונה לדוגמה, אותו כפתור שאתם לוחצים.</p>
      <div className={styles.stats}>
        <div className={styles.stat}><b>58</b><span>רשומות אורחים</span></div>
        <div className={styles.stat}><b>96</b><span>מקומות ישיבה</span></div>
        <div className={styles.stat}><b>14</b><span>שולחנות</span></div>
        <div className={styles.stat}><b>5</b><span>אילוצים</span></div>
        <div className={[styles.stat, styles.statGood].join(" ")}><b>0</b><span>הפרות</span></div>
      </div>
    </div>
  </section>
);

export default function SeatingServiceScreen({ user = null }) {
  return (
    <ServiceLayout
      user={user}
      active={SERVICE.id}
      hero={{
        eyebrow: "סידורי הושבה",
        title: "ההושבה מסתדרת לבד.",
        soft: "גם השולחן של דודה שרה.",
        lead: <>מסמנים מי יושב יחד ומי בשום אופן לא, ולוחצים פעם אחת. {COMPANY.name} בונה את כל האולם בשניות, בלי לחרוג מהקיבולת,
          ומסמנת לכם כל אילוץ שלא הסתדר.</>,
        cta: { to: "/app", label: "נסו בחינם ←" },
        ghost: { href: "#how", label: "איך זה עובד" },
        note: "בלי כרטיס אשראי. בלי תקופת ניסיון שנגמרת.",
        picture: {
          src: "/shots/seating.jpg", width: "2400", height: "1520",
          /* The brand is never typed — company.test.js fails on a literal. */
          alt: "מסך סידור ההושבה — הודעה ירוקה שכל 56 הרשומות שובצו ל-14 שולחנות ללא הפרות",
        },
      }}
      extra={STATS}
      /* The one humorous line (owner 13.12) — from the recognition list the
         night of 173 cut. */
      quip={{ line: "דודה שרה לא תשב ליד דוד משה.", tail: "לא היום, לא בחיים." }}
      stepsTitle="ארבעה צעדים, ורק אחד מהם עבודה שלכם"
      steps={[
        {
          title: "מכניסים את האורחים",
          body: "בוחרים מאנשי הקשר בטלפון, מעלים קובץ אקסל, או מדביקים רשימה מוואטסאפ.",
          picture: {
            src: "/shots/contacts.jpg", width: "780", height: "1440", portrait: true,
            alt: "בחירת אורחים מאנשי הקשר בטלפון — כרטיס של איש קשר, כמות מוזמנים, וכפתורי מוזמן ולדלג",
          },
        },
        {
          title: "בונים את האולם",
          ai: true,
          body: "מצלמים את המפה שקיבלתם מהאולם, וה-AI בונה את האולם כמוה: שולחנות, מספרים ומקומות. בלי מפה — בונים ידנית.",
          picture: {
            src: "/shots/tables.jpg", width: "2400", height: "1520",
            alt: "מסך השולחנות — האולם עם 14 שולחנות, והקיבולת של כל אחד",
          },
        },
        {
          title: "אומרים מי עם מי",
          body: "שתי מילים לכל זוג: יחד, או בשום אופן לא. את השאר המערכת מבינה מהצדדים והקבוצות.",
          picture: {
            src: "/shots/constraints.jpg", width: "2400", height: "1520",
            alt: "מסך האילוצים וההעדפות — הקבוצות עם השולחן שבחרו להן, ומתחת הוספת אילוץ: חייבים לשבת יחד או לא",
          },
        },
        {
          title: "לוחצים פעם אחת",
          /* Best effort, and the misses are named (audit 3.10, C6). */
          body: "כל האולם מסודר וכל שולחן בקיבולת שלו. האילוצים נשמרים ככל שהאולם מאפשר — ומה שלא הסתדר מסומן לכם בשמות.",
          picture: {
            video: "/shots/seating-film.webm", mp4: "/shots/seating-film.mp4", poster: "/shots/seating-film.jpg",
            alt: "סרטון: רשימת האורחים, לחיצה על הושבה אוטומטית, וכל האורחים משובצים בשולחנות",
            phone: {
              src: "/shots-phone/seating.jpg", width: "780", height: "1688", portrait: true,
              alt: "מסך ההושבה בטלפון: 56 שובצו, ולחצן חשבון הושבה אוטומטית",
            },
          },
        },
      ]}
      factsTitle="ומה ששומר עליכם מטעויות"
      facts={[
        { title: "שולחן נעול נשאר נעול", body: "סידרתם ביד? ההרצה הבאה מסדרת סביבו." },
        { title: "אף אחד לא נדחף לשולחן מלא", body: "מי שלא נכנס מחכה ברשימה, בשמו." },
        { title: "סתירה לא נכנסת", body: "יחד ובנפרד לאותו זוג — נעצר כבר בהזנה." },
        { title: "מי שסירב לא תופס מקום", body: "\"לא מגיע\" יוצא מהחישוב לבד." },
        { title: "גוררים ידנית מתי שרוצים", body: "שום דבר לא ננעל אחרי הלחיצה." },
        { title: "יוצא לאקסל ולהדפסה", body: "רשימה לפי שולחן, וכרטיסי שם." },
      ]}
      notes={[
        "קריאת מפת האולם ב-AI עובדת באירוע ששמור בחשבון. החשבון חינם.",
        "בחירה ישירה מאנשי הקשר עובדת בכרום באנדרואיד. בשאר הטלפונים מייצאים את אנשי הקשר לקובץ ומעלים אותו — הקובץ לא נשלח אלינו.",
      ]}
      close={{ title: "את הערבים האלה תבלו במשהו אחר." }}
    />
  );
}
