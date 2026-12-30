import { Link } from "react-router-dom";
import { serviceById } from "../../data/services.js";
import { PACKAGES } from "../../data/pricingCurve.js";
import ServiceLayout from "./ServiceLayout.jsx";
import styles from "./ServicePage.module.css";

/**
 * Service page 4 of 6 — אישורי הגעה. Checklist 87; reworked for 173/174.
 *
 * 174: the guest list from the phone's contacts is advantage 2, and this is
 * the page about the list — so it is step 1, with the picker's own picture.
 *
 * ── The paid packages (COMING_NOT_BUILT) ───────────────────────────────────
 * Automatic WhatsApp sending, the in-WhatsApp reply buttons and the phone
 * rounds are SOLD on /pricing without a tag (owner, 5.10: "ליישר לדף
 * המחירים") and not built yet (47–51, 29/30, 89). They live only in the `PAID`
 * array and the one section that renders it: delete both and every unbuilt
 * claim leaves the page. Names come from pricingCurve so they cannot drift.
 * The phone round says AI (164: where people want the work done for them).
 *
 * ── Verified before writing (87). What is NOT claimed, and why ─────────────
 *   • What enters the list by itself (104; the help page's FAQ says the same):
 *     an answer from a guest's personal link, or matched by phone, and only
 *     when "אישורי הגעה" opens. Matched by name alone, or not at all, it
 *     waits there for a tap. So the page says "מגיעות", and the rule in notes.
 *   • The "sent" mark is set when WhatsApp OPENS — said in notes.
 *   • Sending on the free plan is one guest at a time, from the host's own
 *     WhatsApp — said in notes.
 *   • Without an account the links do not resolve — said in notes.
 */

const SERVICE = serviceById("rsvp");

/* ── COMING_NOT_BUILT ─── see the note above. */
const PAID = [
  { title: "ההזמנות יוצאות לבד", body: "שליחה אוטומטית בוואטסאפ, וסבב שני רק למי שלא ענה.", pkg: PACKAGES[0].name },
  { title: "עונים בכפתור, בתוך הוואטסאפ", body: "מגיע/ה, לא אוכל להגיע, עוד לא יודע/ת — והתשובה נכנסת לרשימה.", pkg: PACKAGES[0].name },
  { title: "תזכורת, תודה ומספר שולחן", body: "יוצאים לבד, כל אחד בזמן שלו.", pkg: PACKAGES[0].name },
  { title: "סבבי שיחות טלפון", body: "למי שלא ענה גם בוואטסאפ — נציג AI מתקשר, והתשובה נכנסת לרשימה.", pkg: PACKAGES[1].name, ai: true },
];

const PAID_SECTION = (
  <section className={styles.band}>
    <div className={styles.sectionInner}>
      <h2 className={styles.h2}>אין לכם זמן לשלוח? אנחנו שולחים.</h2>
      <p className={styles.sub}>
        המחיר לפי מספר הרשומות, מראש <Link to="/pricing" className={styles.inlineLink}>בדף המחירים</Link>.
      </p>
      <ul className={styles.cards}>
        {PAID.map(c => (
          <li key={c.title} className={styles.card}>
            <span className={styles.factTag}>בחבילת ״{c.pkg}״</span>
            <h3 className={styles.factTitle}>{c.title}{c.ai && <> <span className={styles.aiTag}>✦ AI</span></>}</h3>
            <p className={styles.factBody}>{c.body}</p>
          </li>
        ))}
      </ul>
    </div>
  </section>
);

export default function RsvpServiceScreen({ user = null }) {
  return (
    <ServiceLayout
      user={user}
      active={SERVICE.id}
      hero={{
        eyebrow: "אישורי הגעה",
        title: "שולחים הזמנה אחת.",
        soft: "התשובות מגיעות לבד.",
        lead: "האורח פותח קישור בוואטסאפ, בלי הרשמה ובלי אפליקציה, ועונה בדקה. אתם מקבלים מספר אמיתי במקום ספירה בראש.",
        cta: { to: "/app", label: "התחילו לאסוף אישורים ←" },
        ghost: { to: "/sample-invitation", label: "צפו בהזמנה לדוגמה" },
        note: "כולל תחזית מנות, הרשמה להסעות ומנות מיוחדות.",
        picture: {
          src: "/shots/invitation.jpg", width: "780", height: "1440", portrait: true,
          alt: "ההזמנה כפי שהאורח רואה אותה בטלפון — שמות, תאריך, מקום וכפתור אישור הגעה",
        },
      }}
      /* The one humorous line (owner 13.12) — from the recognition list the
         night of 173 cut. */
      quip={{ line: "רשימה באקסל, תשובות בוואטסאפ.", tail: "ואמא שסופרת בראש." }}
      stepsTitle="מהרשימה ועד המספר לאולם"
      steps={[
        {
          title: "הרשימה — מהטלפון",
          body: "בוחרים מאנשי הקשר, אחד-אחד בהחלקה או מרשימה. או מעלים אקסל ומדביקים מוואטסאפ.",
          picture: {
            src: "/shots/contacts.jpg", width: "780", height: "1440", portrait: true,
            alt: "בחירת אורחים מאנשי הקשר בטלפון — כרטיס של איש קשר, כמות מוזמנים, וכפתורי מוזמן ולדלג",
          },
        },
        {
          title: "שולחים בוואטסאפ",
          body: "הודעה מוכנה לכל שלב — הזמנה, תזכורת, פרטי הגעה ותודה — רק למי שצריך אותה.",
          picture: {
            src: "/shots/messages.jpg", width: "2400", height: "1520",
            alt: "מסך ההודעות לאורחים — שלבים עם מונה נשלחו, וטקסט שאפשר לערוך",
          },
        },
        {
          title: "התשובות נכנסות לרשימה",
          body: "מי אישר, מי סירב ומי עוד שותק — ליד השם, בצבע.",
          picture: {
            src: "/shots/guests.jpg", width: "2400", height: "1520",
            alt: "רשימת האורחים — לכל שורה סטטוס אישור הגעה, צד, קבוצה, מספר מקומות ושיוך לשולחן",
          },
        },
      ]}
      factsTitle="ומה עוד מגיע איתן"
      facts={[
        { title: "כמה מנות להזמין", body: "תחזית מהמאשרים, עם מקדם אי-הגעה שלכם." },
        { title: "מנה מיוחדת", body: "נשמרת על האורח ויוצאת לאקסל." },
        { title: "הסעות", body: "כמה נרשמו לכל נקודת איסוף." },
        { title: "שואלים רק מה שצריך", body: "מי שלא מגיע נשאל רק לשם." },
        { title: "התאמה לאורח", body: "לפי הטלפון, ואם אין — לפי השם." },
        { title: "רשימה לאקסל", body: "מסננים לפי סטטוס, צד וקבוצה, ומורידים." },
      ]}
      notes={[
        "בחבילה החינמית שולחים מהוואטסאפ שלכם: לחיצה פותחת את וואטסאפ עם הטקסט, ואתם לוחצים \"שלח\". הסימון \"נשלח\" נעשה כשוואטסאפ נפתח.",
        "תשובה מקישור אישי, או שזוהתה לפי הטלפון, מתעדכנת ברשימה כשנכנסים ל\"אישורי הגעה\". תשובה שזוהתה רק לפי שם, או שלא זוהתה, מחכה לכם שם ללחיצה.",
        "הקישור לאורחים נפתח אחרי פתיחת חשבון. החשבון חינם.",
      ]}
      close={{ title: "תנו לרשימה לעבוד בשבילכם." }}
    >
      {PAID_SECTION}
    </ServiceLayout>
  );
}
