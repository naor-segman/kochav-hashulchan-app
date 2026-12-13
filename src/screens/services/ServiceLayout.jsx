import { Link } from "react-router-dom";
import SiteHeader from "../../components/layout/SiteHeader.jsx";
import Footer from "../../components/layout/Footer.jsx";
import ProductShot from "../../components/marketing/ProductShot.jsx";
import LoopVideo from "../../components/marketing/LoopVideo.jsx";
import { useHashScroll } from "../../hooks/useHashScroll.js";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import styles from "./ServicePage.module.css";

/**
 * The one shape every service page has (173, owner 7.12: "יותר נגיש, פחות
 * מלל, יותר תמונות").
 *
 *   hero    — what it does, in one sentence, beside the product itself
 *   extra   — anything one page alone needs (the seating page's measured run)
 *   quip    — ONE humorous line, the setup the steps answer: { line, tail }.
 *             The night of 173 cut the old "recognition" lists whole; the
 *             owner (13.12) asked for one line per page back. One, not four:
 *             the budget below still holds.
 *   steps   — how it goes: a picture and one line per step
 *   facts   — short cards, a title and a line each
 *   notes   — "חשוב לדעת": the honest limits, said once, short
 *   children / after — a section one page alone has, after the steps / after
 *             the facts (the RSVP packages; the gifts "in development")
 *   close   — one line and the button
 *
 * The six pages were six hand-built layouts of the same parts, 450–610 words
 * each and one to five pictures (measured by qa/servicePagesCopy.mjs). One
 * layout means one place to keep them short and consistent — a duplicate
 * maintained by hand drifts (CLAUDE.md, bug class 6).
 *
 * A step marked `ai` carries the "✦ AI" tag — the owner's rule (164, 8.12):
 * where people want work done fast for them, say it is AI.
 *
 * Pictures: { src, alt, width, height, portrait? } — a product screenshot
 * (ProductShot swaps in its phone twin under 600px), or { video, mp4, poster,
 * phone } — a loop on a wide screen, `phone` (a picture) on a narrow one,
 * where a 1200px film is unreadable (192 MP-13).
 */

function Picture({ pic, eager = false }) {
  const narrow = useMediaQuery("(max-width: 599px)");
  if (pic.video) {
    if (narrow && pic.phone) return <Picture pic={pic.phone} eager={eager} />;
    return (
      <figure className={[styles.figure, styles.videoFigure].join(" ")}>
        <LoopVideo className={styles.shot} src={pic.video} mp4={pic.mp4} poster={pic.poster} label={pic.alt} />
      </figure>
    );
  }
  return (
    <figure className={[styles.figure, pic.portrait ? styles.figurePortrait : ""].filter(Boolean).join(" ")}>
      <ProductShot className={styles.shot} src={pic.src} alt={pic.alt}
        width={pic.width} height={pic.height} loading={eager ? "eager" : "lazy"} />
    </figure>
  );
}

const AiTag = () => <span className={styles.aiTag}>✦ AI</span>;

export default function ServiceLayout({
  user, active, hero, extra = null, quip = null, stepsTitle, stepsId = "how", steps = [],
  factsTitle, facts = [], notes = [], children = null, after = null, close,
}) {
  useHashScroll();   // /services/…#how — links shared from outside (review 5.10)
  return (
    <div className={styles.root}>
      <SiteHeader user={user} active={active} />

      {/* The page's one landmark (38a). SiteHeader's skip link focuses it. */}
      <main id="main" tabIndex={-1} className={styles.main}>

        <section className={styles.hero}>
          <div className={styles.heroGrid}>
            <div className={styles.heroText}>
              <p className={styles.eyebrow}>{hero.eyebrow}</p>
              <h1 className={styles.h1}>
                {hero.title}<br />
                <span className={styles.h1Soft}>{hero.soft}</span>
              </h1>
              <p className={styles.lead}>{hero.lead}</p>
              <div className={styles.heroActions}>
                <Link to={hero.cta.to} className={styles.cta}>{hero.cta.label}</Link>
                {hero.ghost && (hero.ghost.to
                  ? <Link to={hero.ghost.to} className={styles.ghost}>{hero.ghost.label}</Link>
                  : <a href={hero.ghost.href} className={styles.ghost}>{hero.ghost.label}</a>)}
              </div>
              {hero.note && <p className={styles.heroNote}>{hero.note}</p>}
            </div>
            <div className={styles.heroMedia}>
              <Picture pic={hero.picture} eager />
            </div>
          </div>
        </section>

        {extra}

        {steps.length > 0 && (
          <section className={styles.how} id={stepsId}>
            <div className={styles.sectionInner}>
              {quip && (
                <p className={styles.quip}>
                  <span className={styles.quipLine}>{quip.line}</span>{" "}
                  <span className={styles.quipTail}>{quip.tail}</span>
                </p>
              )}
              <h2 className={styles.h2}>{stepsTitle}</h2>
              <ol className={styles.steps}>
                {steps.map((s, i) => (
                  <li key={s.title} className={styles.step}>
                    <div className={styles.stepText}>
                      <span className={styles.stepNum} aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                      <h3 className={styles.h3}>{s.title}{s.ai && <> <AiTag /></>}</h3>
                      <p className={styles.stepBody}>{s.body}</p>
                    </div>
                    <div className={styles.stepMedia}>
                      <Picture pic={s.picture} />
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        )}

        {children}

        {facts.length > 0 && (
          <section className={styles.depth}>
            <div className={styles.sectionInner}>
              <h2 className={styles.h2}>{factsTitle}</h2>
              <ul className={styles.facts}>
                {facts.map(f => (
                  <li key={f.title} className={styles.fact}>
                    {f.tag && <span className={styles.factTag}>{f.tag}</span>}
                    <h3 className={styles.factTitle}>{f.title}{f.ai && <> <AiTag /></>}</h3>
                    <p className={styles.factBody}>{f.body}</p>
                  </li>
                ))}
              </ul>
              {notes.length > 0 && (
                <aside className={styles.notes} aria-label="חשוב לדעת">
                  <p className={styles.notesTitle}>חשוב לדעת</p>
                  <ul className={styles.notesList}>
                    {notes.map(n => <li key={n}>{n}</li>)}
                  </ul>
                </aside>
              )}
            </div>
          </section>
        )}

        {after}

        <section className={styles.close}>
          <div className={styles.closeInner}>
            <span className={styles.closeMark} aria-hidden="true">✦</span>
            <h2 className={styles.closeTitle}>{close.title}</h2>
            <Link to={close.to || "/app"} className={styles.closeCta}>{close.label || "התחילו חינם ←"}</Link>
          </div>
        </section>

      </main>

      <Footer />
    </div>
  );
}
