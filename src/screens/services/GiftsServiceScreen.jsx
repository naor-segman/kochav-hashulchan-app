import { serviceById } from "../../data/services.js";
import ServiceLayout from "./ServiceLayout.jsx";
import styles from "./ServicePage.module.css";

/**
 * Service page 6 of 6 — מתנות וברכות. Checklist 87; reworked for 173.
 *
 * ⚠️ NO CARD IS CHARGED, ANYWHERE. `submit_gift_by_token` hardcodes
 * `paid = false`; there is no clearing agreement (checklist 46, 90). The page
 * sells what is built — the blessing, the declared amount, the projected wall
 * and the host's list — and says in the hero that card payment is in
 * development (serviceClaims.test.js pins that sentence; pricing says the
 * same). The unbuilt half lives only in `COMING` and the section that renders
 * it: delete both and every unbuilt claim leaves the page. Grep
 * COMING_NOT_BUILT.
 *
 * ── Verified against the code (87). What is NOT claimed ─────────────────────
 *   • No Bit, no PayBox (decision 11.8), no transfer instructions.
 *   • No per-guest attribution: `public.gifts` has the typed name only.
 *   • The wall is NOT private — anyone with the gift link can open /wall.
 *   • Moderation is HIDE, not delete, and it is reversible.
 *   • Without an account the links do not resolve — said in notes.
 */

const SERVICE = serviceById("gifts");

/* ── COMING_NOT_BUILT ─── card charging → 90 (needs clearing first, 46);
   the gift link in the day-of message → rides on automatic sending, 47–51. */
const COMING = [
  { title: "תשלום בכרטיס אשראי", body: "שהאורח יעביר את המתנה עצמה מהטלפון. תלוי בהסדר סליקה, לא רק בקוד." },
  { title: "יוצא עם הודעת יום האירוע", body: "קישור המתנה באותה הודעה שמזכירה את מספר השולחן." },
];

const COMING_SECTION = (
  <section className={styles.band}>
    <div className={styles.sectionInner}>
      <h2 className={styles.h2}>ומה שנבנה עכשיו</h2>
      <p className={styles.sub}>שניהם בפיתוח ולא זמינים היום.</p>
      <ul className={styles.cards}>
        {COMING.map(c => (
          <li key={c.title} className={styles.card}>
            <span className={styles.factTag}>בפיתוח</span>
            <h3 className={styles.factTitle}>{c.title}</h3>
            <p className={styles.factBody}>{c.body}</p>
          </li>
        ))}
      </ul>
    </div>
  </section>
);

export default function GiftsServiceScreen({ user = null }) {
  return (
    <ServiceLayout
      user={user}
      active={SERVICE.id}
      hero={{
        eyebrow: "מתנות וברכות",
        title: "הכסף עובר באולם.",
        soft: "הברכה נשארת לתמיד.",
        lead: "האורח פותח קישור, בוחר סכום, כותב ברכה וחותם. הברכה עולה למסך באולם — בלי הסכום — ואצלכם נשמרת רשימה מסודרת.",
        cta: { to: "/start?next=gift", label: "פתחו דף מתנה ←" },
        ghost: { href: "#how", label: "איך הקיר נראה" },
        note: "שקוף מראש: כרגע זו הצהרה וברכה. תשלום בכרטיס אשראי בפיתוח — למטה.",
        picture: {
          src: "/shots/gift-form.jpg", width: "1280", height: "2200", portrait: true,
          alt: "דף המתנה בטלפון — שם האירוע, ארבעה סכומים לבחירה וסכום חופשי, תיבת ברכה אישית, שם השולח וכרטיס שמסביר מה קורה בלחיצה",
        },
      }}
      /* The one humorous line (owner 13.12) — from the recognition list the
         night of 173 cut. */
      quip={{ line: "סבתא כתבה ברכה מהלב.", tail: "על מפית. שנזרקה." }}
      stepsTitle="מהטלפון של האורח, למסך באולם"
      steps={[
        {
          title: "הברכות עולות על המסך",
          body: "טלוויזיה, מקרן או לפטופ. ברכה חדשה מופיעה תוך חצי דקה, בלי לרענן — ובלי סכומים.",
          picture: {
            src: "/shots/gift-wall.jpg", width: "2400", height: "1520",
            alt: "קיר הברכות מוקרן על מסך — כרטיסים כהים ובכל אחד שם המברך, הברכה שכתב והזמן שעבר מאז, בלי אף סכום",
          },
        },
        {
          title: "וגם באתר האירוע",
          body: "כפתור למסך המתנה וקיר ברכות קטן. כל אחד מהם מתג — מדליקים או מכבים.",
          picture: {
            src: "/shots/site-editor.jpg", width: "2400", height: "1520",
            alt: "מסך עריכת אתר האירוע — בחירת עיצוב, שדות התוכן והמתגים שמחליטים אילו מקטעים יופיעו לאורחים",
          },
        },
      ]}
      factsTitle="ואצלכם, מה שהאורחים לא רואים"
      facts={[
        { title: "רשימה עם הסכומים", body: "שם וסכום, מהחדש לישן, עם סך הכל — רק אצלכם." },
        { title: "הצהרה, לא קבלה", body: "לא מתערבב ב\"הכנסה צפויה\"." },
        { title: "הסתרה בלחיצה", body: "הברכה יורדת מהקיר, והשורה נשארת אצלכם." },
        { title: "ואפשר להחזיר", body: "\"החזירו לקיר\", והיא חוזרת תוך חצי דקה." },
        { title: "סכומים מוכנים", body: "‏₪200 · ₪300 · ₪500 · ₪1,000, או סכום חופשי." },
        { title: "חותמים בשם", body: "\"משפחת לוי\", \"סבתא מרים\" — כמו בכרטיס ברכה." },
      ]}
      notes={[
        "אנחנו לא נוגעים בכסף שלכם — לא מחזיקים, לא מעבירים ולא גוזרים ממנו.",
        "הקישורים נפתחים אחרי פתיחת חשבון. החשבון חינם.",
      ]}
      after={COMING_SECTION}
      close={{ title: "שהברכות ישרדו את הערב" }}
    />
  );
}
