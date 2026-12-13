import { serviceById } from "../../data/services.js";
import { ALBUM_ENABLED } from "../../data/features.js";
import ServiceLayout from "./ServiceLayout.jsx";

/**
 * Service page 2 of 6 — אתר לאירוע והזמנה דיגיטלית. Checklist 87; 173.
 *
 * ── The pictures are the guest pages themselves ─────────────────────────────
 * invitation.jpg and site-guest.jpg are the REAL guest pages at the sample
 * token — the pages /sample-invitation shows — captured by
 * qa/marketingShotsPortrait.mjs. Not drawings.
 *
 * ── Written against a verified inventory (87), kept through 173 ─────────────
 *   • NOT "one link": /save-the-date/, /invitation/ and /invite/ are three
 *     URLs. What is true is that each address is permanent and the content
 *     behind it changes without resending (ShareLinksScreen says the same).
 *   • No custom domain (dead — WORKPLAN נ). Not mentioned.
 *   • The album is hidden (172, data/features.js); with it off the page
 *     neither shows nor counts it (features.test.jsx). When it comes back, its
 *     honest limit comes back with it: no approval before a photo appears
 *     (WORKPLAN ע forbids "אתם שולטים במה שמתפרסם").
 *   • WhatsApp previews work for /invite/ only. Not claimed for the others.
 *   • Personal per-guest QR cards are not promised; QR SCANNING at the door
 *     belongs to page 5.
 *   • The links need an account (ShareLinksScreen withholds them) — in notes.
 */

const SERVICE = serviceById("site");

export default function EventSiteServiceScreen({ user = null }) {
  return (
    <ServiceLayout
      user={user}
      active={SERVICE.id}
      hero={{
        eyebrow: "אתר לאירוע והזמנה דיגיטלית",
        title: "הזמנה שכיף לפתוח.",
        soft: "אתר שעונה במקומכם.",
        lead: "שמרו את התאריך, הזמנה ואתר אירוע — כל אחד בכתובת קבועה. שלחתם בוואטסאפ? ממשיכים לערוך, בלי לשלוח שוב.",
        cta: { to: "/start?next=site", label: "בנו אתר בחינם ←" },
        ghost: { to: "/sample-invitation", label: "צפו בהזמנה לדוגמה" },
        note: "עשר ערכות עיצוב, ותבנית מוכנה לכל סוג אירוע.",
        picture: {
          src: "/shots/invitation.jpg", width: "780", height: "1440", portrait: true,
          alt: "ההזמנה הדיגיטלית בטלפון — שמות בני הזוג, תאריך, מקום, ספירה לאחור, וכפתורי הוספה ליומן ואישור הגעה",
        },
      }}
      /* The one humorous line (owner 13.12) — from the recognition list the
         night of 173 cut. */
      quip={{ line: '"יש חניה שם?"', tail: "יש. כתוב בהזמנה." }}
      stepsTitle="ממלאים טופס. מקבלים אתר."
      steps={[
        {
          title: "בוחרים עיצוב וממלאים",
          body: "ערכת צבעים, גופן, ומה שרלוונטי לאירוע. בלי בונה אתרים ובלי גרירה.",
          picture: {
            src: "/shots/site-editor.jpg", width: "2400", height: "1520",
            alt: "עורך אתר האירוע — בחירת ערכת עיצוב וגופן, שדות לכתובת, ללוז ולהסעות, ומתגים לכל חלק בעמוד",
          },
        },
        {
          title: "האורחים מוצאים הכל",
          body: "לוז, ניווט ב-Waze, הסעות, קוד לבוש ושאלות נפוצות. כל חלק הוא מתג — מה שלא רלוונטי לא מופיע.",
          picture: {
            src: "/shots/site-guest.jpg", width: "780", height: "1440", portrait: true,
            alt: "אתר האירוע בטלפון של אורח — לוז הערב, כתובת עם הערת חניה, וכפתורי ניווט ב-Waze והוספה ליומן",
          },
        },
        {
          title: "והברכות עולות למסך באולם",
          body: "האורחים כותבים ברכה מהטלפון, והיא מופיעה על המסך. בלי סכומים.",
          picture: {
            src: "/shots/gift-wall.jpg", width: "2400", height: "1520",
            alt: "קיר הברכות מוקרן על מסך — כרטיסים עם שם המברך, הברכה והזמן שעבר מאז, בלי אף סכום",
          },
        },
      ]}
      factsTitle="מה עוד יש"
      facts={[
        { title: "שמרו את התאריך", body: "שמות, תאריך וספירה לאחור — עוד לפני שיש אולם." },
        { title: "הוסיפו ליומן", body: "קובץ יומן אמיתי, לא קישור לגוגל." },
        { title: "Waze גם בלי קישור", body: "הכפתור נבנה לבד מהכתובת." },
        { title: "מתג פרסום לכל דף", body: "אתם מחליטים מתי כל אחד עולה." },
        {
          title: "קישור לכל דבר",
          body: ALBUM_ENABLED
            ? "שמרו את התאריך, הזמנה, כרטיס הזמנה, אתר, אישור הגעה, מתנה ואלבום — שבעה קישורים, בלי הרשמה."
            : "שמרו את התאריך, הזמנה, כרטיס הזמנה, אתר, אישור הגעה ומתנה — שישה קישורים, בלי הרשמה.",
        },
        { title: "קוד QR לכל קישור", body: "להדפסה על שילוט או על ההזמנה." },
      ]}
      notes={[
        "הקישורים לאורחים נפתחים אחרי פתיחת חשבון. החשבון חינם.",
        ...(ALBUM_ENABLED ? ["האלבום פתוח: מי שיש לו את הקישור מעלה ורואה הכל, ואין אישור לפני שתמונה מופיעה. אפשר להוריד תמונה אחרי שעלתה."] : []),
      ]}
      close={{ title: "ההזמנה שלכם יכולה לצאת עוד היום." }}
    />
  );
}
