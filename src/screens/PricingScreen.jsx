import { Link } from "react-router-dom";
import SiteHeader from "../components/layout/SiteHeader.jsx";
import Footer from "../components/layout/Footer.jsx";
import SectionMark from "../components/ui/SectionMark.jsx";
import PackagePicker from "../components/marketing/PackagePicker.jsx";
import HelpChoose from "../components/marketing/HelpChoose.jsx";
import { COMPANY } from "../data/company.js";
import { HUMAN_SERVICES, GUESTS_MAX, GUESTS_MIN } from "../data/pricingCurve.js";
import { PLAN_LIMITS } from "../admin/lib/planConfig.js";
import { PRICING_FOOTNOTE } from "../data/pricing.js";
import styles from "./PricingScreen.module.css";
import { useHashScroll } from "../hooks/useHashScroll.js";

/**
 * The pricing page — 136/139, the model the owner approved on 5.10:
 * free to try · two self-serve packages priced by your guest count · people at
 * the event by quote. Every number comes from src/data/pricingCurve.js.
 */

const quoteHref = () => `https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent("היי, אשמח להצעת מחיר לשירות באירוע")}`;

const FAQ = [
  { q: "למה המחיר לפי מספר הרשומות?",
    a: "כי כל רשומה — אורח או משפחה עם טלפון אחד — מקבלת הודעות בוואטסאפ, תזכורת, מספר שולחן, ובחבילה המלאה גם שיחה. משפחה של ארבעה עם טלפון אחד היא רשומה אחת, ואתם רואים את המחיר המדויק שלכם לפני שמשלמים. כל רשומה ברשימה נספרת, גם מי שלא מגיע." },
  { q: "ואם מספר הרשומות משתנה?",
    a: "משדרגים בכל רגע ומשלמים רק את ההפרש. מה שכבר בניתם — הרשימה, האישורים וההושבה — נשאר בדיוק כמו שהוא. כשהרשימה מגיעה למספר הרשומות בחבילה, אפשר להמשיך לערוך ולהושיב — ורק כדי להוסיף רשומות חדשות מגדילים את החבילה." },
  { q: "זה מנוי?",
    a: "לא. תשלום אחד לאירוע, פעם אחת. אחרי האירוע הרשימה וההושבה נשארות אצלכם." },
  { q: "מה מקבלים בחינם?",
    a: `הזמנה דיגיטלית, אתר לאירוע, אישורי הגעה בקישור, רשימת אורחים עד ${GUESTS_MIN} רשומות, והושבה אוטומטית עד ${PLAN_LIMITS.free.maxSeatedSeats} מוזמנים — כדי שתרגישו איך זה עובד לפני שמחליטים.` },
  { q: "מי מתקשר לאורחים בחבילה המלאה?",
    a: "נציג AI שלנו מתקשר למי שלא ענה בוואטסאפ, והתשובה נכנסת לרשימה שלכם לבד. אתם לא מתקשרים לאף אחד." },
  /* The gift answer has to match /services/gifts — card payment is not live
     (WORKPLAN 90). serviceClaims.test.js pins the two pages to one answer. */
  { q: "מה קורה עם המתנות?",
    a: "באפליקציה האורח מצהיר על המתנה וכותב ברכה. הברכות עולות לקיר ברכות שמוקרן על מסך באולם — בלי סכומים — ואצלכם נשמרת רשימה של מי בירך ומה. הכסף עצמו עובר ביום האירוע, כמו תמיד. תשלום המתנה בכרטיס אשראי מהטלפון נמצא בפיתוח ועוד לא זמין." },
  /* "גם במכשיר וגם בענן" stood here with no condition (192 MP-05), on a
     site that invites starting without an account — where the event lives in
     that browser only, and another device shows nothing. Same condition as
     the help page. */
  { q: "הנתונים שלי מוגנים?",
    a: "הנתונים נשמרים במכשיר שלכם, ובענן מרגע שפתחתם חשבון — ואז הם נפתחים מכל מכשיר. ההעברה מוצפנת. אנחנו לא מוכרים מידע לצד שלישי. אפשר בכל רגע להוריד את הרשימה וההושבה לאקסל, וגם למחוק את העותק המקומי מהמכשיר." },
  { q: "אפשר לבטל ולקבל החזר?",
    a: "כן. בתוך 14 יום מהרכישה אפשר לבטל ולקבל את הכסף בחזרה. כל הפרטים בעמוד ״ביטול עסקה והחזרים״." },
];

export default function PricingScreen({ user }) {
  useHashScroll();   // /pricing#human, /services/…#how — links shared from outside (review 5.10)
  return (
    <div className={styles.root}>
      <SiteHeader user={user} active="pricing" />
      <main id="main" tabIndex={-1} className={styles.main}>

        <section className={styles.top}>
          <div className={styles.inner}>
            <p className={styles.eyebrow}>מחירים</p>
            <h1 className={styles.h1}>המחיר של האירוע שלכם. בדיוק.</h1>
            <p className={styles.lede}>
              בוחרים כמה רשומות — ורואים כמה זה עולה. בלי מחירים כלליים, בלי תוספות
              בהמשך ובלי לחשב לבד.
            </p>
          </div>
        </section>

        <section className={styles.pick}>
          <div className={styles.inner}>
            <PackagePicker initial={300} />
          </div>
        </section>

        {/* The long "מה בדיוק נכנס בכל חבילה" fold and the separate free card
            that sat under it are gone (owner, 8.12: "רשימה מסורבלת וארוכה"):
            the free package is the first of the three cards above, and each
            card opens its full list in a window. */}
        <p className={[styles.small, styles.footnote, styles.center].join(" ")}>{PRICING_FOOTNOTE}</p>

        {/* 181 (owner, 8.12): help choosing, under the cards. */}
        <section className={styles.helpBand}>
          <div className={styles.inner}><HelpChoose /></div>
        </section>

        <section className={styles.human} id="human">
          <div className={styles.inner}>
            <p className={styles.eyebrow}>אנשים באירוע</p>
            <h2 className={styles.h2}>מה שדורש מישהו בדלת — בהצעת מחיר</h2>
            <p className={styles.text}>
              את כל השאר עושים לבד, מהטלפון. שירות שבו מישהו שלנו מגיע לאירוע מתומחר
              לפי האולם, התאריך וכמות האורחים. גם אירוע של יותר מ-{GUESTS_MAX.toLocaleString("en-US")} רשומות — דברו איתנו.
            </p>
            <div className={styles.humanGrid}>
              {HUMAN_SERVICES.map(h => (
                <div key={h.title} className={styles.humanItem}>
                  <SectionMark name={h.mark} size={28} />
                  <h3>{h.title}</h3>
                  <p>{h.body}</p>
                </div>
              ))}
            </div>
            <a href={quoteHref()} className={styles.btnPrimary} target="_blank" rel="noreferrer">בקשת הצעת מחיר בוואטסאפ ←</a>
          </div>
        </section>

        <section className={styles.faq}>
          <div className={styles.inner}>
            <h2 className={[styles.h2, styles.center].join(" ")}>שאלות שכולם שואלים</h2>
            <div className={styles.faqList}>
              {FAQ.map(f => (
                <details key={f.q} className={styles.faqItem}>
                  <summary>{f.q}</summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
            <p className={styles.small}>
              אפשר לבטל בתוך 14 יום — הפרטים ב<Link to="/refunds">מדיניות הביטול וההחזרים</Link>.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
