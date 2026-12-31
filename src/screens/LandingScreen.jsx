import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import SiteHeader from "../components/layout/SiteHeader.jsx";
import Footer from "../components/layout/Footer.jsx";
import SectionMark from "../components/ui/SectionMark.jsx";
import LaptopFrame from "../components/marketing/LaptopFrame.jsx";
import PhoneFrame from "../components/marketing/PhoneFrame.jsx";
import { ChatScene, DoorScene } from "../components/marketing/Scenes.jsx";
import { useHashScroll } from "../hooks/useHashScroll.js";
import PackageCards from "../components/marketing/PackageCards.jsx";
import HelpChoose from "../components/marketing/HelpChoose.jsx";
import { useStillOnly, useMediaQuery } from "../hooks/useMediaQuery.js";
import { COMPANY } from "../data/company.js";
import {
  HUMAN_SERVICES, PRICING_RULES,
} from "../data/pricingCurve.js";
import styles from "./LandingScreen.module.css";

/**
 * The home page, rebuilt for 136 (owner 5.10) in the order he approved after
 * walking through DIGINET's home page section by section:
 *   hero → everything we do → three feelings (on a phone) → the product moving
 *   → what are you celebrating → people at the door → price → once more.
 *
 * The rule over all of it, in his words: speak to the emotion, the need and
 * the experience — "מאד מאד מאד חשוב". Square corners, our colours, nothing
 * that pops or floats — except מיקה, the bot's character, which he asked for
 * here on 31.12 (HelpChoose). No numbers we have not earned, no press we do not have.
 * Reviews come in when there are real ones (WORKPLAN 141).
 */

const HERO_MEDIA = { video: "/hero/hero.mp4", poster: "/hero/hero.jpg", posterMobile: "/hero/hero-portrait.jpg" };

/* Every card is something that exists in the product today, in the order of
   the host's journey (owner, 6.10: "כרונולוגי ולא מעורבב"; 12.10: the guest
   list before the budget, numbered, with arrows from one step to the next). */
const EVERYTHING = [
  { mark: "guests",  t: "רשימת אורחים",      d: "מאנשי הקשר, מאקסל או מוואטסאפ", to: "/services/rsvp" },
  { mark: "budget",  t: "תקציב וספקים",      d: "כמה יצא, וכמה עוד נשאר", to: "/services/planning" },
  { mark: "site",    t: "הזמנה ואתר",        d: "הזמנה דיגיטלית, Waze והסעות", to: "/services/event-site" },
  { mark: "messages", t: "הודעות בוואטסאפ",  d: "הזמנה, תזכורת ותודה — מוכנות", to: "/services/rsvp" },
  { mark: "rsvp",    t: "אישורי הגעה",       d: "האורחים עונים בלי להירשם", to: "/services/rsvp" },
  { mark: "constraints", t: "מי ליד מי",     d: "מי חייב יחד, ומי בשום אופן לא", to: "/services/seating" },
  { mark: "seating", t: "הושבה אוטומטית",   d: "כל האולם מסודר בלחיצה", to: "/services/seating" },
  { mark: "checkin", t: "יום האירוע",        d: "עמדת כניסה וכרטיסי שם", to: "/services/event-day" },
];

/* The three advantages, right after the hero (174, owner 7.12: "להבליט את
   היתרונות שלנו: סידורי הושבה אוטומטיים, רשימות אורחים מהטלפון, ולציין איפה
   ה-AI עובד"). Each picture is the product at phone width, from the capture
   harnesses (marketingShotsPhone / marketingShotsPortrait). The AI card's
   picture is the hall the map reading BUILDS — the reading itself needs an
   account and the live AI function, so it cannot be captured locally; the alt
   says what the picture shows. "✦ AI" is the product's own tag (164). The
   contacts line says "מאנשי הקשר", not "בלחיצה מכל טלפון": the direct picker
   is Android Chrome only, everywhere else it is the exported file. */
const ADVANTAGES = [
  { t: "הושבה אוטומטית", d: "לוחצים פעם אחת, וכל האולם מסודר: לפי הצדדים, הקבוצות ומי יושב עם מי.",
    img: "/shots-phone/seating.jpg", w: 780, h: 1688, to: "/services/seating",
    alt: "מסך ההושבה בטלפון: 56 שובצו, ולחצן חשבון הושבה אוטומטית" },
  { t: "האורחים — מאנשי הקשר", d: "בוחרים מוזמנים מאנשי הקשר בטלפון, אחד-אחד בהחלקה. בלי להקליד רשימה.",
    img: "/shots/contacts.jpg", w: 780, h: 1440, to: "/services/rsvp",
    alt: "בחירת אורחים מאנשי הקשר בטלפון — כרטיס של איש קשר, כמות מוזמנים, וכפתורי מוזמן ולדלג" },
  { t: "ה-AI עושה את העבודה", ai: true, d: "מצלמים את מפת האולם, וה-AI בונה את האולם. קובץ אקסל שלא זיהינו? ה-AI מזהה את העמודות.",
    img: "/shots-phone/page/tables.jpg", w: 780, h: 1200, to: "/services/seating",
    alt: "האולם במערכת, בטלפון — השולחנות, המספרים והמקומות בכל אחד" },
];

const FEELINGS = [
  {
    // Owner, 6.10: "הלב של המוצר" was odd; the title was weak; the points had
    // to show how remarkable it is that the seating is fully automatic.
    eyebrow: "סידורי הושבה",
    title: "ההושבה מסתדרת לבד.",
    body: "מכניסים את המוזמנים, מסמנים מי חייב לשבת יחד ומי לא — ולוחצים. תוך שניות כל האורחים יושבים: לפי הצדדים, הקבוצות והקיבולת של כל שולחן, ושום משפחה לא מתפצלת.",
    points: [
      "לחיצה אחת — וכל האולם מסודר, גם במאות אורחים",
      "מי שחייבים יחד יושבים יחד. מי שאסור — רחוק",
      "ביטול ברגע האחרון? לוחצים שוב, והכל מסתדר מחדש",
      // Not "…ומדפיסים לאולם" after the map (192 MP-11): the map has no print
      // view; what prints is the seating list.
      "מפת אולם אמיתית: רואים מי יושב איפה — ואת סידור ההושבה מדפיסים לאולם",
    ],
    visual: "laptop",
  },
  {
    eyebrow: "אישורי הגעה",
    title: "יודעים מי מגיע, בלי לרדוף אחרי אף אחד",
    // Owner, 12.10: show how RSVPs really work — the decided two-way WhatsApp
    // (WORKPLAN 29): the guest answers with a button inside WhatsApp. It is
    // sold in the packages (pricing.js) and not built yet, so it says
    // "בחבילות" — the body was the button, unqualified, and a free host
    // expected it (192 MP-04). The body is what the link does today.
    body: "האורחים מקבלים בוואטסאפ קישור לאישור הגעה ועונים בלחיצה — בלי הרשמה ובלי אפליקציה. התשובה מגיעה אליכם לבד: מי מגיע וכמה.",
    points: [
      "מי אישר, מי סירב ומי עוד שותק — במבט אחד",
      "בחינם: קישור לאישור הגעה, שאתם שולחים מהוואטסאפ שלכם",
      "בחבילות: עונים בכפתור בתוך הוואטסאפ, ולמי שלא ענה — סבב נוסף, לבד",
    ],
    // The sample invitation's door, moved here from the hero (owner, 8.12).
    link: { to: "/sample-invitation", label: "צפו בהזמנה לדוגמה ←" },
    visual: "chat",
  },
  {
    // Owner, 6.10: the wording here was unclear and sold nothing. 12.10: still
    // not clear WHO uses it, whether guests type anything, what is automatic.
    // So the body says it plainly: someone at the door, with a link on their
    // phone; the guest only says a name; and in the packages each guest gets
    // the table number on WhatsApp before arriving (pricing.js — paid tiers).
    eyebrow: "ביום האירוע",
    title: "האורחים נכנסים. אתם חוגגים.",
    body: "בכניסה עומד מישהו מטעמכם — דיילת, בן משפחה, או אנשים שלנו — עם קישור בטלפון. האורח אומר את שמו, ובשנייה רואים את מספר השולחן שלו ומסמנים שהגיע. אתם לא עומדים בדלת, ורואים מכל מקום כמה כבר הגיעו.",
    points: [
      "מי שבכניסה מקבל קישור — בלי חשבון ובלי סיסמה",
      "האורח רק אומר שם, ומקבל מספר שולחן",
      "בחבילות: כל אורח מקבל בוואטסאפ את מספר השולחן שלו עוד לפני שהגיע",
      "כרטיסי שולחן וכרטיסי שם, מודפסים מהמערכת",
    ],
    visual: "door",
  },
];

/* The three steps (section 4). Screens from the product, as captured. */
const STEPS = [
  { t: "מכניסים את המוזמנים", d: "מדביקים רשימה מוואטסאפ או מאקסל — או שולחים לבני המשפחה קישור, והם ממלאים בעצמם.",
    img: "/shots/guests.jpg", alt: "רשימת המוזמנים במחשב — שמות, צדדים, קבוצות ומספר מקומות" },
  { t: "ההזמנות יוצאות, התשובות נכנסות", d: "קישור אחד בוואטסאפ, והתשובות מגיעות אליכם לבד. בחבילות, גם השליחה עצמה אוטומטית.",
    img: "/shots/messages.jpg", alt: "מסך ההודעות — הזמנה, תזכורת ותודה, מוכנות לשליחה בוואטסאפ" },
  { t: "לוחצים — וההושבה מוכנה", d: "כל האורחים משובצים לפי האילוצים שלכם. מזיזים מה שרוצים, ומדפיסים לאולם.",
    img: "/shots/seating.jpg", alt: "סידור ההושבה במחשב — כל האורחים משובצים בשולחנות" },
];

/* "Is it for me?" — the owner on DIGINET's event-type pages: it speaks to a
   need. Each type already has its own task checklist inside (taskTemplates). */
/* Owner, 6.10: a photo per event type — "זה החלק שגרם לי כנאור להיכנס… כי
   זה חיבר אותי לאירוע שלי". His photos; `pos` keeps the faces in the crop.
   Birthday left the home page by his choice (6.10) — the type stays in the app. */
/* `types`: the Hebrew strings an event stores (bug class 1). A card that names
   two celebrations offers both (192 r3): "בר ובת מצווה" opened the bar-mitzvah
   form and "ברית ובריתה" the brit's, so the other half of each card landed on
   the wrong type and had to change it in the select. */
const CELEBRATIONS = [
  { k: "wedding",  types: ["חתונה"],                t: "חתונה",        d: "התארסתם? מזל טוב. מכאן לוקחים את הרשימה, האישורים והשולחנות.", img: "/celebrate/wedding.jpg", pos: "50% 22%" },
  { k: "mitzvah",  types: ["בר מצווה", "בת מצווה"], t: "בר ובת מצווה", d: "חברים מהכיתה, דודים מכל הארץ — כולם במקום הנכון.", img: "/celebrate/mitzvah.jpg", pos: "50% 25%" },
  { k: "brit",     types: ["ברית", "בריתה"],         t: "ברית ובריתה",  d: "הכל קורה בתוך שבוע. מקימים אירוע בכמה דקות.", img: "/celebrate/brit.jpg", pos: "50% 50%" },
  { k: "henna",    types: ["חינה"],                 t: "חינה",         d: "רשימה משותפת לשתי המשפחות, ואישורים בוואטסאפ.", img: "/celebrate/henna.jpg", pos: "50% 30%" },
  { k: "business", types: ["אירוע עסקי"],           t: "אירוע עסקי",   d: "מאה עובדים או אלף — רשימה, אישורים וכניסה מסודרת.", img: "/celebrate/business.jpg", pos: "50% 60%" },
];

/** Into the start form with this type already chosen (192 MP-07). */
const startHref = (type) => `/start?type=${encodeURIComponent(type)}`;

const quoteHref = () => `https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent("היי, אשמח להצעת מחיר לשירות באירוע")}`;

export default function LandingScreen({ user = null }) {
  useHashScroll();
  /* A portrait screen gets the portrait still, not the 2 MB loop (192 P-09).
     The loop is landscape footage cropped into a phone; on an iPhone it was
     the page's largest paint at 4.8 s on Slow-4G (8.4 s on Fast-3G), behind
     the LANDSCAPE poster, and it streamed for as long as the page was open.
     The data-saver check below cannot help there: Safari has no
     navigator.connection. */
  const portrait = useMediaQuery("(max-aspect-ratio: 1/1)");
  const stillOnly = useStillOnly() || portrait;
  /* The product film is a 1440px desktop capture: in a ~350px laptop on a
     phone its rows were ~3.5px text and its pause button sat on the guest
     list (192 MP-13). A phone gets the phone capture of the same screen. */
  const narrow = useMediaQuery("(max-width: 699px)");
  const heroRef = useRef(null);
  const [heroPaused, setHeroPaused] = useState(false);
  const toggleHero = () => {
    const v = heroRef.current;
    if (!v) return;
    /* Follow the button's own state, not v.paused: a browser that has not
       started the loop yet (or cannot decode it) reports paused, and the
       button would then "play" on the press that was meant to stop it. */
    if (heroPaused) { v.play()?.catch?.(() => {}); setHeroPaused(false); }
    else { v.pause(); setHeroPaused(true); }
  };

  return (
    <div className={styles.root}>
      <SiteHeader user={user} />
      <main id="main" tabIndex={-1} className={styles.main}>

        {/* 1 · Hero — who we are, what we do, and two free ways in. */}
        <section className={styles.hero}>
          <div className={styles.heroMedia} aria-hidden="true">
            {HERO_MEDIA.video && !stillOnly ? (
              <video ref={heroRef} className={styles.heroLayer} src={HERO_MEDIA.video} poster={HERO_MEDIA.poster} autoPlay muted loop playsInline preload="metadata" />
            ) : (
              <img className={styles.heroLayer} src={HERO_MEDIA.posterMobile} alt="" fetchPriority="high" />
            )}
            <span className={styles.heroScrim} />
          </div>
          {/* A 16s loop behind the title needs a way to stop it (WCAG 2.2.2). */}
          {HERO_MEDIA.video && !stillOnly && (
            <button type="button" className={styles.heroPause} onClick={toggleHero}
                    aria-label={heroPaused ? "הפעלת סרטון הרקע" : "עצירת סרטון הרקע"}>
              <span aria-hidden="true">{heroPaused ? "▶" : "❚❚"}</span>
            </button>
          )}
          <div className={styles.heroInner}>
            {/* Owner, 6.10: the site does planning and management end to end, not
                "הושבה ואישורי הגעה"; the title has to be exact — it is the
                first thing anyone reads; and the hero is seen whole, with no
                scrolling. The second button opens a page of its own (the
                sample invitation), not a jump down this one. */}
            <p className={styles.heroEyebrow}>תכנון וניהול אירועים</p>
            <h1 className={styles.heroTitle}>מתכננים אירוע?<br /><span>מכאן הכל פשוט.</span></h1>
            <p className={styles.heroSub}>
              מערכת אחת לתכנון וניהול האירוע: ניהול רשימת מוזמנים, הזמנה דיגיטלית, אישורי הגעה בוואטסאפ,
              הושבה אוטומטית ועמדת כניסה. הכל מתעדכן לבד, ואתם נהנים מהדרך.
            </p>
            <div className={styles.heroActions}>
              <Link to="/app" className={styles.btnPrimary}>התחילו חינם ←</Link>
              {/* Owner, 8.12: an invitation is what every competitor shows —
                  not what makes someone sign up. The whole system is: the
                  "איך זה עובד" section, list to table. The sample invitation
                  moved to the RSVP part below. */}
              <a href="#how" className={styles.btnGhostDark}>ראו איך זה עובד</a>
            </div>
            <p className={styles.heroFree}>מתחילים בחינם · בלי כרטיס אשראי · בלי התחייבות</p>
          </div>
        </section>

        {/* 1b · The three advantages (174). */}
        <section className={styles.advantages} id="advantages">
          <div className={styles.inner}>
            <div className={styles.head}>
              <p className={styles.eyebrow}>מה שמיוחד אצלנו</p>
              <h2 className={styles.title}>שלושה דברים שעושים את העבודה בשבילכם.</h2>
            </div>
            <ul className={styles.advGrid}>
              {ADVANTAGES.map(a => (
                <li key={a.t}>
                  <Link to={a.to} className={styles.adv}>
                    <div className={styles.advShot}>
                      <img src={a.img} alt={a.alt} width={a.w} height={a.h} loading="lazy" />
                    </div>
                    <div className={styles.advText}>
                      <h3 className={styles.advTitle}>{a.t}{a.ai && <> <span className={styles.aiTag}>✦ AI</span></>}</h3>
                      <p className={styles.advBody}>{a.d}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 2 · Everything, before any single service (owner: one service right
            after the hero pins the visitor to it). */}
        <section className={styles.everything} id="features">
          <div className={styles.inner}>
            <div className={styles.head}>
              {/* Owner, 6.10: about the person, not the event. His wording. */}
              <h2 className={styles.title}>כל מה שתצטרכו בדרך לאירוע.</h2>
              <p className={styles.sub}>צעד אחרי צעד, לפי הסדר שבו אירוע נבנה.</p>
            </div>
            <ol className={styles.journey}>
              {EVERYTHING.map((e, i) => (
                <li key={e.t} className={styles.journeyStep}>
                  <Link to={e.to} className={styles.tile}>
                    <span className={styles.stepNo} aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                    <SectionMark name={e.mark} size={34} className={styles.tileMark} />
                    <h3 className={styles.tileTitle}>{e.t}</h3>
                    <p className={styles.tileText}>{e.d}</p>
                  </Link>
                </li>
              ))}
            </ol>
            <div className={styles.center}>
              <Link to="/app" className={styles.btnPrimary}>התחילו חינם ←</Link>
            </div>
          </div>
        </section>

        {/* 3 · Three feelings, each on a phone. */}
        {FEELINGS.map((f, i) => (
          <section key={f.title} className={[styles.feeling, i % 2 ? styles.feelingAlt : ""].join(" ")}>
            <div className={[styles.inner, styles.feelingGrid].join(" ")}>
              <div className={styles.feelingText}>
                <p className={styles.eyebrow}>{f.eyebrow}</p>
                <h2 className={styles.title}>{f.title}</h2>
                <p className={styles.body}>{f.body}</p>
                <ul className={styles.points}>
                  {f.points.map(pt => <li key={pt}><span aria-hidden="true">✓</span>{pt}</li>)}
                </ul>
                {f.link && <Link to={f.link.to} className={styles.feelingLink}>{f.link.label}</Link>}
              </div>
              <div className={styles.visual}>
                {/* The computer alone here; the phone belongs to the RSVP part
                    below, where the guest holds it (owner, 6.10). */}
                {f.visual === "laptop" && (narrow ? (
                  <PhoneFrame src="/shots-phone/seating.jpg"
                    alt="מסך ההושבה בטלפון: 56 שובצו, ולחצן חשבון הושבה אוטומטית"
                    className={styles.soloPhone} />
                ) : (
                  <LaptopFrame video="/shots/seating-film.webm" videoMp4="/shots/seating-film.mp4" poster="/shots/seating-film.jpg"
                    alt="סרטון: רשימת האורחים, לחיצה על הושבה אוטומטית, וכל האורחים משובצים בשולחנות"
                    className={styles.duoLaptop} />
                ))}
                {f.visual === "chat" && <ChatScene />}
                {f.visual === "door" && <DoorScene />}
              </div>
            </div>
          </section>
        ))}

        {/* 4 · How it goes, in three steps (owner, 6.10: the "לחיצה אחת" video
            did not say what was happening or why). One picture per step, from
            the product, and one plain sentence under it. */}
        <section className={styles.watch} id="how">
          <div className={styles.inner}>
            <div className={styles.head}>
              <p className={styles.eyebrow}>איך זה עובד</p>
              {/* Owner, 12.10: say that it is automatic — one of the strongest
                  things we have. Step 1 still needs the list, so the claim is
                  about the work, not about every click. */}
              <h2 className={styles.title}>מהרשימה ועד השולחן — אוטומטית.</h2>
              <p className={styles.sub}>בלי לרדוף אחרי תשובות ובלי ערבים על מפית: התשובות מגיעות אליכם לבד, וההושבה נבנית בלחיצה.</p>
            </div>
            <ol className={styles.steps}>
              {STEPS.map((st, i) => (
                <li key={st.t} className={styles.step}>
                  <span className={styles.stepNum} aria-hidden="true">{i + 1}</span>
                  <h3 className={styles.stepTitle}>{st.t}</h3>
                  <p className={styles.stepText}>{st.d}</p>
                  <img className={styles.stepShot} src={st.img} alt={st.alt} loading="lazy" width="2400" height="1520" />
                </li>
              ))}
            </ol>
            <div className={styles.center}>
              <Link to="/app" className={styles.btnPrimary}>התחילו חינם ←</Link>
            </div>
          </div>
        </section>

        {/* 5 · What are you celebrating? */}
        <section className={styles.celebrate}>
          <div className={styles.inner}>
            <div className={styles.head}>
              <h2 className={styles.title}>אז מה אתם חוגגים?</h2>
              <p className={styles.sub}>לכל סוג אירוע מחכה בפנים רשימת משימות מוכנה.</p>
            </div>
            <div className={styles.celebrateGrid}>
              {CELEBRATIONS.map(c => {
                /* Into the start form with this type already chosen (192
                   MP-07): every card opened the generic wedding form ("מי הזוג
                   המאושר?"), the business one included. */
                const body = (
                  <>
                    {/* The card's words name it; the photo is the feeling, not information. */}
                    <span className={styles.celebratePhoto} aria-hidden="true">
                      <img src={c.img} alt="" loading="lazy" style={{ objectPosition: c.pos }} />
                    </span>
                    <span className={styles.celebrateName}>{c.t}</span>
                    <span className={styles.celebrateText}>{c.d}</span>
                  </>
                );
                return c.types.length === 1 ? (
                  <Link key={c.k} to={startHref(c.types[0])} className={styles.celebrateCard}>
                    {body}
                    <span className={styles.celebrateGo}>מתחילים ←</span>
                  </Link>
                ) : (
                  <div key={c.k} className={[styles.celebrateCard, styles.celebrateCardPair].join(" ")}>
                    {body}
                    <span className={styles.celebratePair}>
                      {c.types.map(type => (
                        <Link key={type} to={startHref(type)} className={styles.celebratePairLink}>{type} ←</Link>
                      ))}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 6 · People at the event — by quote, never a fixed price. */}
        <section className={styles.human} id="human">
          <div className={[styles.inner, styles.humanGrid].join(" ")}>
            <div className={styles.humanPhoto}>
              <img src="/hero/hero-portrait.jpg" alt="חופה מוכנה על חוף הים, כיסאות לבנים ופנסים לאורך המעבר" loading="lazy" />
            </div>
            <div>
              <p className={styles.eyebrow}>אנחנו שם איתכם</p>
              <h2 className={styles.title}>בערב עצמו, תנו לנו לעמוד בדלת.</h2>
              <p className={styles.body}>
                כל השאר אתם עושים לבד, מהטלפון. אבל בערב עצמו — מנהל הושבה, דיילות או
                ניהול האירוע כולו. אנשים שלנו, באירוע שלכם, במחיר לפי האולם, התאריך וכמות האורחים.
              </p>
              <div className={styles.humanList}>
                {HUMAN_SERVICES.map(h => (
                  <div key={h.title} className={styles.humanItem}>
                    <SectionMark name={h.mark} size={26} />
                    <div><h3>{h.title}</h3><p>{h.body}</p></div>
                  </div>
                ))}
              </div>
              <a href={quoteHref()} className={styles.btnOutline} target="_blank" rel="noreferrer">בקשת הצעת מחיר בוואטסאפ ←</a>
            </div>
          </div>
        </section>

        {/* 7 · Price — free first, then "from". The full price lives on the
            pricing page, at the visitor's own guest count. */}
        <section className={styles.price}>
          <div className={styles.inner}>
            <div className={styles.head}>
              <h2 className={styles.title}>מתחילים בחינם. משדרגים כשרוצים.</h2>
              <p className={styles.sub}>{PRICING_RULES.join(" · ")}</p>
            </div>
            {/* The same three cards as /pricing (143, owner 8.12), "החל מ-"
                here and the exact price on the stepper there. */}
            <PackageCards />
            {/* 181: help choosing, under the cards (as on /pricing). */}
            <div className={styles.helpGap}><HelpChoose /></div>
          </div>
        </section>

        {/* 8 · Reviews — WORKPLAN 141: only real ones, and only from three. */}

        {/* 9 · Once more. */}
        <section className={styles.close}>
          <div className={[styles.inner, styles.closeInner].join(" ")}>
            <h2 className={styles.closeTitle}>האירוע שלכם מתחיל כאן.</h2>
            <p className={styles.closeText}>מתחילים בחינם — בלי הרשמה, בלי כרטיס אשראי.</p>
            <Link to="/app" className={styles.btnLight}>התחילו חינם ←</Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
