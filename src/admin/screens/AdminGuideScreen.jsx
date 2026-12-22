import { Link } from "react-router-dom";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import ModeTag from "../components/ModeTag.jsx";
import { QUICK_LINKS } from "../lib/adminUrls.js";
import { COMPANY } from "../../data/company.js";
import { GUIDE_SECTIONS } from "../lib/guideSections.js";
import SupportGuide from "../components/SupportGuide.jsx";
import s from "./adminScreen.module.css";
import styles from "./AdminGuideScreen.module.css";

const HELP = {
  see: ["הסבר קצר לכל מה שעושים בפאנל, עם קישור למסך המתאים"],
  change: ["אין כאן מה לשנות — רק לקרוא וללחוץ על הקישורים"],
  code: ["מה שעוד לא בנוי, ולמה — בסוף העמוד"],
};

const USERS_URL = QUICK_LINKS.find((l) => l.key === "users")?.url;

function Section({ id, children }) {
  const title = GUIDE_SECTIONS.find((x) => x.id === id).title;
  return (
    <section className={s.section} aria-labelledby={`g-${id}`} id={id}>
      <h2 id={`g-${id}`} className={s.sectionTitle}>{title}</h2>
      <div className={styles.body}>{children}</div>
    </section>
  );
}

/**
 * מדריך (spec night2 §2.8, D19) — static. The owner is one non-developer
 * person and the panel's first real use is the morning after it was built:
 * every answer he would otherwise ask in the chat is here, short, with a link
 * to the screen that does it. No SQL anywhere in it (spec §5.4: the runbook
 * with SQL is for the lead, in WORKPLAN, not in the panel).
 */
export default function AdminGuideScreen() {
  return (
    <>
      <AdminPageHeader title="מדריך" modes="view"
        explainer={`איך עובדים עם הפאנל של ${COMPANY.name} — בקצרה, עם קישור לכל מסך.`} help={HELP} />

      <nav className={s.section} aria-labelledby="g-toc">
        <h2 id="g-toc" className={styles.tocTitle}>בעמוד הזה</h2>
        <ul className={styles.toc}>
          {GUIDE_SECTIONS.map((x) => <li key={x.id}><a href={`#${x.id}`} className={styles.tocLink}>{x.title}</a></li>)}
        </ul>
      </nav>

      <div className={styles.sections}>
        <Section id="first">
          <ol className={styles.steps}>
            <li>מפעילים <Link to="/admin/settings#mfa" className={styles.link}>כניסה בשני שלבים</Link> — בשני מכשירים: הטלפון, ועוד מכשיר אחד (טלפון נוסף או מנהל הסיסמאות במחשב). שתי דקות.</li>
            <li>עוברים על <Link to="/admin/dashboard" className={styles.link}>"מחכה לכם"</Link> בסקירה. שורה אדומה קודם.</li>
            <li>מסמנים את השגיאה הישנה ואת המשוב כטופלו — במסכי <Link to="/admin/errors" className={styles.link}>שגיאות</Link> ו<Link to="/admin/feedback" className={styles.link}>תקלות ופניות</Link>.</li>
            <li>בודקים שזה מופיע ב<Link to="/admin/audit" className={styles.link}>יומן הפעולות</Link> — כל שינוי בפאנל נרשם שם: מי, מתי ומה היה לפני.</li>
            <li>מציצים ב<Link to="/admin/health" className={styles.link}>מצב המערכת</Link> — האם הניקוי הלילי רץ, וכמה מקום תופסים הקבצים.</li>
          </ol>
        </Section>

        <Section id="morning">
          <ul className={styles.bullets}>
            <li><Link to="/admin/dashboard" className={styles.link}>סקירה</Link> → "מחכה לכם". אין שורות? אין מה לעשות.</li>
            <li><Link to="/admin/health" className={styles.link}>מצב המערכת</Link> → "ניקוי התמונות הלילי" אומר "רץ הלילה … והצליח".</li>
            <li><Link to="/admin/customers" className={styles.link}>לקוחות</Link> → מי נרשם מאתמול. לחיצה על לקוח מראה "מה קרה בחשבון".</li>
          </ul>
        </Section>

        <Section id="support">
          <SupportGuide />
        </Section>

        <Section id="delete">
          <p className={styles.p}>לפי החוק מוחקים בתוך 30 יום — וזה גם מה שכתוב במדיניות הפרטיות. הכי פשוט: באותו יום.</p>
          <ol className={styles.steps}>
            <li>מוצאים את הלקוח (החיפוש למעלה, לפי מייל) וכותבים לו <strong>הערה פנימית</strong>: "בקשת מחיקה התקבלה ב־…, דרך …". אם אי אפשר למחוק מיד — ההערה מזכירה.</li>
            <li>"מחיקת חשבון" → בשדה "למה" כותבים שוב את תאריך הבקשה. השדה הזה נשמר ביומן הפעולות גם אחרי המחיקה (ההערה הפנימית נמחקת יחד עם החשבון).</li>
            <li>מקלידים את המייל של הלקוח לאישור, ומוחקים. לא ניתן לבטל.</li>
          </ol>
          <ul className={styles.bullets}>
            <li><strong>נמחק:</strong> החשבון, האירועים (גם אלה שבסל המחזור — מיד, בלי 30 יום), רשימות האורחים, האישורים, המתנות, הקבצים והפניות של הלקוח.</li>
            <li><strong>נשמר:</strong> רכישות — בלי פרטים מזהים (הנהלת חשבונות). ביומן הפעולות נשמר מי נמחק, מתי ועל ידי מי.</li>
            <li>הלקוח יכול גם למחוק לבד, במסך "החשבון שלי" → "מחיקת החשבון". ביומן זה מופיע כ"הלקוח מחק את החשבון בעצמו".</li>
            <li>לקוח עם רכישה פעילה בתשלום לא נמחק — הפאנל אומר למה. מנהל לא נמחק: קודם מורידים אותו מניהול במסך <Link to="/admin/admins" className={styles.link}>מנהלים</Link>.</li>
          </ul>
        </Section>

        <Section id="block">
          <ul className={styles.bullets}>
            <li><strong>מה זה עושה:</strong> הלקוח לא יכול להתחבר. מי שכבר מחובר יוצא תוך שעה לכל היותר.</li>
            <li><strong>מה זה לא עושה:</strong> דפי האורחים של האירועים שלו ממשיכים לעבוד (הזמנה, אישור הגעה, אלבום). שום דבר לא נמחק.</li>
            <li>מבטלים באותו מקום — "ביטול חסימה" בדף הלקוח. אישור אחד, בלי להקליד.</li>
          </ul>
        </Section>

        <Section id="notice">
          <ol className={styles.steps}>
            <li>במסך <Link to="/admin/notice" className={styles.link}>הודעה ללקוחות</Link>: מפעילים, בוחרים סוג — מידע, אזהרה או עבודות תחזוקה.</li>
            <li>כותבים עד 240 תווים. קישור — לא חובה. אפשר לקבוע מתי מתחילה ומתי נגמרת (שעון ישראל).</li>
            <li>התצוגה המקדימה מראה בדיוק מה הלקוחות יראו. שומרים — ויש 10 שניות לביטול.</li>
          </ol>
          <ul className={styles.bullets}>
            <li><strong>עבודות תחזוקה</strong> היא שורה שאי אפשר לסגור. היא לא חוסמת כלום — מה שהלקוחות עושים נשמר.</li>
            <li>ההודעה לא מופיעה בדפי האורחים — שם נשאר העיצוב של בעלי האירוע.</li>
            <li>כשמסיימים — מכבים, או קובעים מראש שעת סיום. כל עוד הודעה מוצגת, "מחכה לכם" מזכיר.</li>
          </ul>
        </Section>

        <Section id="lost">
          <ol className={styles.steps}>
            <li>נכנסים עם <strong>המכשיר השני</strong> — בגלל זה מפעילים בשניים.</li>
            <li>ב<Link to="/admin/settings#mfa" className={styles.link}>הגדרות</Link> מסירים את המכשיר שאבד, ומוסיפים את החדש.</li>
          </ol>
          <p className={styles.p}>אין מכשיר שני? כתבו בצ'אט — זה שלב טכני של כמה דקות, והכניסה חוזרת בסיסמה עד שמפעילים מחדש.</p>
          <details className={styles.details}>
            <summary className={styles.summary}>פרטים טכניים</summary>
            <ol className={styles.steps}>
              <li>
                בלוח הבקרה של השרת (Supabase) → Authentication → Users
                {USERS_URL && <> (<a href={USERS_URL} target="_blank" rel="noopener noreferrer" className={styles.link}>פתיחה בלשונית חדשה</a>)</>}.
              </li>
              <li>בוחרים את המשתמש שלכם → Multi-factor authentication → מוחקים את הגורם.</li>
              <li>נכנסים לפאנל בסיסמה בלבד, ומפעילים מחדש כניסה בשני שלבים — בשני מכשירים.</li>
            </ol>
          </details>
        </Section>

        <Section id="modes">
          <dl className={styles.modes}>
            <div className={styles.modeRow}><dt><ModeTag mode="control" /></dt><dd>אפשר לשנות מכאן. כל שינוי נרשם ביומן הפעולות, ורובם אפשר לבטל מיד.</dd></div>
            <div className={styles.modeRow}><dt><ModeTag mode="view" /></dt><dd>רק לראות. שום דבר לא משתנה מהמסך הזה.</dd></div>
            <div className={styles.modeRow}><dt><ModeTag mode="code" /></dt><dd>אי אפשר לשנות מהפאנל — מבקשים בצ'אט. למשל המחירים ותוכן החבילות.</dd></div>
          </dl>
        </Section>

        <Section id="missing">
          <ul className={styles.bullets}>
            <li><strong>תשלומים (41)</strong> — ספק הסליקה עוד לא מחובר. בינתיים חבילות ניתנות ידנית מדף הלקוח.</li>
            <li><strong>כיבוי דפי האורחים של אירוע (186)</strong> — נוגע בכל דפי האורחים, ועוד לא אושר.</li>
            <li><strong>ייצוא רשימת לקוחות לקובץ</strong> — אין עדיין אישור דיוור מהלקוחות, והחוק דורש אותו לפני פרסום במייל.</li>
            <li><strong>מייל לכל הלקוחות, וסיכום התראות</strong> — אין עדיין שירות לשליחת מיילים. בינתיים: ההודעה ללקוחות, "מחכה לכם" ומצב המערכת.</li>
            <li><strong>גרפים של שימוש</strong> — עם מעט לקוחות הם רק רעש. יתווספו כשיהיו עשרות אירועים בחודש.</li>
          </ul>
        </Section>
      </div>
    </>
  );
}
