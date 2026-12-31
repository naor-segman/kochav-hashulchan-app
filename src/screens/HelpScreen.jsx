import { useState } from "react";
import { Link } from "react-router-dom";
import styles from "./LegalScreen.module.css";
import Logo from "../components/brand/Logo.jsx";
import SectionMark from "../components/ui/SectionMark.jsx";
import Footer from "../components/layout/Footer.jsx";
import help from "./HelpScreen.module.css";
import { COMPANY, supportEmail, supportMailto } from "../data/company.js";

const FAQ = [
  {
    q: "איך יוצרים אירוע חדש?",
    // 192 MP-14: the start form asks for the names, not for a type and a
    // name — it builds the event's name itself, and the type is a secondary
    // choice that defaults to חתונה.
    a: "ברשימת האירועים לחצו \"אירוע חדש\" וכתבו את השמות (ואת התאריך, אם כבר יש) — שם האירוע נבנה לבד. את סוג האירוע אפשר לשנות בטופס או אחר כך, וגם את שאר הפרטים משלימים בכל שלב.",
  },
  {
    q: "איך מוסיפים שולחנות ואורחים?",
    // 11.12: four ways since 152/153, and the hall map (158).
    a: "במסך \"שולחנות\" בונים את האולם: לפי הרשימה בלחיצה, או מהמפה שקיבלתם מהאולם — מעלים צילום שלה ו-AI בונה את האולם כמוה (לזה צריך חשבון). במסך \"אורחים\" יש ארבע דרכים: להוסיף ידנית אחד-אחד, להדביק רשימה או להעלות קובץ אקסל, לבחור מאנשי הקשר בטלפון, או לשלוח קישור לטבלה שיתופית שהמשפחה ממלאת יחד מהטלפון. ברשימה שמדביקים או מעלים, מי שכבר ברשימה לא נוסף שוב, ואת ההוספה אפשר לבטל בלחיצה. אורח מוחקים מתוך טופס העריכה שלו. כשמסננים את הרשימה אפשר לעדכן את כל המסוננים יחד — אישור הגעה, צד, קבוצה, או מחיקה. את הרשימה המלאה אפשר תמיד להוריד לאקסל, עם השולחן של כל אורח.",
  },
  {
    q: "איך עובד סידור ההושבה האוטומטי?",
    a: "במסך \"הושבה\" לוחצים \"לחצו להושבה אוטומטית\". המערכת משבצת את כל האורחים: כל קבוצה יושבת יחד, בכמה שפחות שולחנות ואחד ליד השני, ואף אחד לא נשאר לבד בלי מישהו מהקבוצה שלו. היא שומרת את האילוצים (מי יושב עם מי ומי בנפרד) ככל שהאולם מאפשר — אילוץ שלא הסתדר מסומן לכם בשמות. שולחן רזרבה לא מתמלא לבד — אם חסר מקום, תישאלו אם להושיב שם או לחכות. אפשר לגרור אורחים בין שולחנות, או לבחור שולחן מהרשימה שליד השם — בטלפון זו הדרך הנוחה. הפרות מוצגות מעל השולחנות, ולצד כל אחת \"תקנו\" כשיש תיקון בלחיצה; אילוצים שסותרים זה את זה מסומנים, כי אין סידור שמקיים את כולם. העוזר החכם הוא הכפתור שבפינה השמאלית של המסך: הוא נשאר גם כשגוללים, מראה את הציון וכמה הצעות יש, ולחיצה עליו פותחת את האפשרויות. רשימת הודעות הווטסאפ נמצאת מתחת לשולחנות ונפתחת בלחיצה. כל שינוי נשמר מיד.",
  },
  {
    // 159 + 160 + 195.4: the groups' preferences are on "אילוצים והעדפות";
    // a table's own wish is still opened from the hall.
    q: "אפשר להגיד איזו קבוצה תשב איפה ועם מי?",
    a: "כן, במסך \"אילוצים והעדפות\", והכל רשות — ההושבה האוטומטית מתחשבת בזה, ומי שלא סימנתם היא מסדרת לבד. בחלק \"העדפות\" לוחצים על קבוצה: באיזה שולחן היא יושבת (המשפחה של אמא כאן, החברים ליד הבר), ועם אילו קבוצות מותר להשלים לה מקומות פנויים — למשל 14 חברים מהצבא ו-10 מהלימודים: 12 יושבים יחד, ו-2 משלימים את השולחן של הלימודים. בלי סימון, קבוצות מתערבבות רק כשחסרים שולחנות, כי כל קבוצה יושבת יחד. שם גם בוחרים לקבוצה לשבת קרוב או רחוק מהבמה, מהרחבה או מהבר — כשהאולם יודע איפה השולחנות (מהמפה במסך השולחנות) ויש בו במה, רחבה או בר. גם בלחיצה על שולחן באולם אפשר לבחור מי הייתם רוצים שישב בו. בחלק \"אילוצים\" — מי חייב לשבת יחד ומי לא. הכללים שלכם קודמים להעדפות: מי שנעול לא זז, \"יחד\" ו\"לא יחד\" נשמרים, ואף אחד לא נשאר בלי מקום בגלל העדפה.",
  },
  {
    q: "מה זה אתר האירוע ואיך בונים אותו?",
    a: "במסך \"אתר האירוע\" בונים אתר אורח יפה שנבנה אוטומטית: לוז, מיקום וניווט, הסעות, מתנה, קיר ברכות ושאלות נפוצות. בוחרים עיצוב, ממלאים פרטים, ולוחצים \"פרסמו אתר\". אז משתפים את הקישור עם האורחים בוואטסאפ. הקישור נפתח אצל האורחים רק כשיש חשבון: בלי חשבון האירוע שמור רק בדפדפן שלכם.",
  },
  {
    // 151 (owner 7.12, 12.12): an invitation made elsewhere — and the guest
    // sees only it, and the small credit line under it.
    q: "הכנתי הזמנה בעצמי (למשל בקאנבה). אפשר להעלות אותה?",
    a: `כן. במסך "יצירת הזמנה" בחרו את הדף ("שמרו את התאריך" או "הזמנה דיגיטלית") ולחצו "להעלות הזמנה מוכנה". אפשר תמונה (JPG, PNG, WEBP) או PDF עד 10MB — מקאנבה הורידו "PDF רגיל", לא "PDF להדפסה". מי שפותח את הקישור רואה רק את ההזמנה שלכם, ומתחתיה כפתור "אישור הגעה" (לא ב"שמרו את התאריך") ושורה קטנה "נבנה עם ${COMPANY.name}"; קובץ PDF נפתח בכפתור "פתחו את ההזמנה". להעלאת PDF צריך חשבון. "הסירו וחזרו לדף המעוצב" מחזיר את הדף שעיצבתם אצלנו, והקובץ נמחק.`,
  },
  {
    q: "איך אורחים מאשרים הגעה?",
    // Four things in the old answer were wrong (סב60c): the link is not under
    // "האירוע" → "שיתוף" but in "קישורים לאורחים"; the screen is "אישורי
    // הגעה", not "אישורים". An answer updates the guest list only when it
    // matches a guest already there (by phone, else a unique name), and only
    // when that screen is opened; the rest wait there (ת, 1.10).
    a: "כל אירוע מקבל קישור לאישור הגעה, במסך \"קישורים לאורחים\". שולחים אותו לאורחים והם עונים מהטלפון. תשובה מהקישור האישי של אורח, או שזוהתה לפי הטלפון, מתעדכנת ברשימה כשנכנסים למסך \"אישורי הגעה\". תשובה שזוהתה רק לפי שם, או של אורח ששיניתם ידנית, מחכה לכם שם ללחיצה אחת. שם רואים גם מי אישר, מי סירב ומי עוד לא ענה.",
  },
  {
    // 138 (owner 4.10: "חשוב מאד").
    q: "אפשר לשלוח לכל אורח קישור אישי?",
    a: "כן. כפתור הוואטסאפ ברשימת האורחים, ההודעות במסך \"הודעות\", והרשימה \"מי עוד לא ענה\" במסך \"אישורי הגעה\" שולחים לכל אורח קישור משלו. אצלו ההזמנה נפתחת עם השם שלו, טופס אישור ההגעה כבר ממולא בשם ובמספר המקומות, והתשובה נכנסת ישר לשורה שלו ברשימה — בלי כפילויות. את שורת הפתיחה (\"משפחת כהן, מחכים לכם! 🎉\") משנים ב\"פנייה אישית לאורח\", בעורך ההזמנה או האתר. ליד מי שעוד לא ענה כתוב \"צפה בהזמנה\" כשפתח את הקישור, או \"לא פתח\" אחרי שהקישור נשלח לו בוואטסאפ ועוד לא נפתח. קישור שרק העתקתם לא נספר כנשלח — הוא יסומן \"צפה בהזמנה\" כשייפתח. אם אורח העביר את הקישור שלו למישהו אחר והתשובה הגיעה בשם אחר, היא לא משנה את השורה שלו לבד — היא מחכה לכם ב\"אישורי הגעה\". קישור אישי שהגיע למקום הלא נכון מחליפים בטופס העריכה של האורח, ב\"החליפו קישור\": הקודם נפתח מאז כמו ההזמנה הכללית, בלי השם, ואת החדש שולחים שוב. הקישור הכללי ממשיך לעבוד כמו קודם, למשל לקבוצת וואטסאפ.",
  },
  {
    q: "כמה מנות כדאי להזמין מול האולם?",
    a: "במסך \"אישורי הגעה\" יש מחשבון (\"הציגו תחזית מנות\"): מזינים כמה אחוזים לדעתכם לא יגיעו, והמערכת ממליצה כמה מנות לסגור — כדי לא לשלם על מנות מיותרות.",
  },
  {
    q: "איך אפשר לקבל מתנות?",
    // The old answer sent hosts looking for a Bit number and a PayBox link in
    // event setup. Those fields were removed by decision 11.8 and the RPC
    // stopped serving them in 20260818000200 — a host following this would
    // have searched a screen that no longer has them.
    a: "שולחים לאורחים את קישור המתנה (במסך \"קישורים לאורחים\"). האורח כותב ברכה ובוחר סכום, והברכה עולה לקיר הברכות — בלי הסכום. אצלכם, במסך התקציב, מופיעה רשימה של מי הצהיר על מה. את המתנה עצמה מעניקים ביום האירוע: המערכת לא מחייבת כרטיס ולא מעבירה כסף.",
  },
  {
    // 169 (12.12): files attached to a vendor.
    q: "איך שומרים הצעות מחיר וחוזים של ספקים?",
    a: "במסכים \"הצעות מחיר\" ו\"ספקים סגורים\" יש לכל ספק כפתור \"קבצים\". שם מצרפים הצעת מחיר, חוזה או תפריט — קובץ PDF או תמונה עד 10 MB, מהטלפון (גם צילום מהגלריה) או מהמחשב — ורואים את כל הקבצים של הספק עם השם, הגודל והתאריך. לחיצה על קובץ פותחת אותו בלשונית חדשה. הקבצים פרטיים: רק אתם רואים אותם, ולכן לזה צריך חשבון. מחיקת ספק או אירוע מוחקת גם את הקבצים שלו.",
  },
  {
    q: "הנתונים שלי בטוחים? מה קורה כשמתנתקים?",
    a: "הנתונים נשמרים גם במכשיר שלכם וגם בענן (אם התחברתם לחשבון). מומלץ להוריד עותק לאקסל לפני האירוע. אנחנו לא מוכרים מידע לצד שלישי.",
  },
];

export default function HelpScreen() {
  const [open, setOpen] = useState(0);
  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <Link to="/" className={styles.logo}>
          <Logo tone="dark" className={styles.logoArt} title={COMPANY.name} />
        </Link>
      </header>

      <main className={styles.main}>
        <div className={styles.titleRow}>
          <SectionMark name="help" size={26} tile />
          <h1 className={styles.title}>מרכז עזרה</h1>
        </div>
        <p className={styles.updated}>כל מה שצריך כדי להתחיל — ולהפיק את המרב מהמערכת.</p>

        <div className={help.list}>
          {FAQ.map((item, i) => (
            <div key={i} className={help.item}>
              <button className={help.q} onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}>
                <span>{item.q}</span>
                <span className={help.chevron}>{open === i ? "−" : "+"}</span>
              </button>
              {open === i && <p className={help.a}>{item.a}</p>}
            </div>
          ))}
        </div>

        <section className={styles.section} style={{ marginTop: 28 }}>
          <h2 className={styles.sectionTitle}>עוד שאלה?</h2>
          {/* Two routes on purpose. The form is first because it reaches us
              whatever the reader's phone does with a mailto:, and it arrives
              with the screen and browser attached. The address stays for
              anyone who would simply rather write an email. */}
          <p className={styles.text}>
            אם משהו לא עובד או שיש לכם רעיון — שלחו <Link to="/feedback" className={help.keepWhole}>פנייה לתמיכה</Link>.
          </p>
          <p className={styles.text}>
            ואפשר גם במייל:
            {/* On a line of its own, unbroken and left-to-right: since 128 the
                address is plansupport@unica-events.co.il, 303px at 17px, and
                it wrapped at the hyphen into two 20px fragments — wider than
                the 272px column at 320 on one line. */}
            <a href={supportMailto()} className={help.mail} dir="ltr">{supportEmail()}</a>
          </p>
        </section>

        {/* This page's only navigation used to be a single link into /app —
            which sends a logged-out visitor arriving from the public footer
            straight into the application. The three legal pages next to it
            already go to "/", and so does this now. */}
        <div className={styles.backRow}>
          <Link to="/" className={styles.backLink}>→ חזרה לדף הבית</Link>
        </div>
      </main>

      {/* The page was a cul-de-sac: reached from the public footer, and then
          carrying no footer of its own. */}
      <Footer />
    </div>
  );
}
