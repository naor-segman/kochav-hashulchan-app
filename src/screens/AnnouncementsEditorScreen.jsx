import { useState, useRef } from "react";
import { Link } from "react-router-dom";
import { SITE_THEME_LIST, SITE_FONTS, DEFAULT_SITE_FONT } from "../data/eventSiteTemplates.js";
import {
  ANNOUNCEMENT_KINDS, ANNOUNCEMENT_LAYOUTS,
  announcementRoute, defaultAnnouncement, normalizeReadyFile, readyKindOf,
  READY_IMAGE_MAX_BYTES, READY_PDF_MAX_BYTES, READY_IMAGE_MAX_PX, READY_PDF_TYPE,
} from "../data/announcementTemplates.js";
import Field from "../components/ui/Field.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import LivePreview from "../components/preview/LivePreview.jsx";
import lp from "../components/preview/LivePreview.module.css";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import PersonalGreetingField from "../components/guests/PersonalGreetingField.jsx";
import QrCode from "../components/ui/QrCode.jsx";
import base from "../styles/screenBase.module.css";
import Icon from "../components/ui/Icon.jsx";
import DraftText from "../components/ui/DraftText.jsx";
import LinkText from "../components/share/LinkText.jsx";
import styles from "./AnnouncementsEditorScreen.module.css";
import { useShareGate } from "../components/share/useShareGate.jsx";
import { uploadSitePhoto, deleteSitePhoto } from "../utils/sitePhotos.js";
import { compressImage, blobToDataUrl } from "../utils/imageCompress.js";
import { COMPANY } from "../data/company.js";
import { publishState } from "../utils/saveState.js";

// The local `compress`/`blobToDataUrl` pair moved to utils/imageCompress.js,
// shared with the event-site cover and gallery. Two things changed in the move,
// beyond the format:
//
//   The limit is now the LONGEST EDGE, not the width. This copy constrained
//   width alone, so a 3000×4000 portrait invitation came out 1400×1867 — taller
//   and heavier than any landscape photo the same code was meant to cap.
//
//   The decode goes through an object URL instead of a FileReader data URL,
//   which skips base64-ing a 5MB phone photo into a string just to hand it to
//   an <img>.
/* What guests get from the page's link now (107, saveState.js publishState). */
const PUBLISH_WORDS = {
  off:         "הדף עדיין לא מפורסם. אפשר לערוך בשקט; מי שייכנס לקישור יראה הודעה שהדף בהכנה.",
  live:        "הדף מפורסם — כל מי שיש לו את הקישור יכול לראות אותו.",
  opening:     "מפרסמים את הדף… השינוי נשלח עכשיו לענן, ועוד רגע אפשר יהיה להיכנס לקישור.",
  openFailed:  "הדף עוד לא עלה: השמירה בענן נכשלה, ולכן האורחים עוד לא רואים אותו. בדקו את החיבור לאינטרנט.",
  closing:     "סוגרים את הדף… עד שהשינוי יגיע לענן, האורחים עוד יכולים להיכנס.",
  closeFailed: "הדף עדיין פתוח לאורחים: השמירה בענן נכשלה, ולכן הסגירה עוד לא נכנסה לתוקף. בדקו את החיבור לאינטרנט.",
};

export default function AnnouncementsEditorScreen({ activeEvent: ev, patchEvent, showToast, saveState = null }) {
  // Sharing is the moment guest mode stops being free. A guest event has no
  // cloud row, so the link resolves to nothing for everyone it is sent to —
  // withholding it is honest; showing it and letting it be copied is not.
  const { guard, copyGuard, gate, isGuest } = useShareGate();
  const [kind, setKind] = useState("saveTheDate");
  const [copied, setCopied] = useState(false);
  const fileRef = useRef(null);

  const meta = ANNOUNCEMENT_KINDS.find(k => k.key === kind);
  const ann  = ev.announcements?.[kind] || defaultAnnouncement(kind, ev.type);

  const set = (patch) => patchEvent(e => ({
    ...e,
    announcements: {
      ...(e.announcements || {}),
      [kind]: { ...(e.announcements?.[kind] || defaultAnnouncement(kind, e.type)), ...patch },
    },
  }));

  const token = ev.tokens?.invite;
  const url   = token ? `${window.location.origin}/${announcementRoute(kind)}/${token}` : "";

  const copy = () => guard("קישור ההזמנה", doCopy);

  const doCopy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("לא הצלחנו להעתיק — סמנו והעתיקו ידנית", "err");
    }
  };

  /* A failed upload is said under the photo button (136 stage D, as on the
     event-site editor) — "saved on this device only" must not vanish in 3s. */
  const [photoErr, setPhotoErr] = useState(null);
  const pickPhoto = async (file) => {
    if (!file) return;
    setPhotoErr(null);
    try {
      const { blob, ext } = await compressImage(file, 1400, 0.82);
      const prev = ann.photo;

      // Storage when the event has a cloud row; base64 when it does not, and
      // base64 again if the upload fails — losing the photo a host just picked
      // is worse than an event that is briefly heavier. `failed` and "never
      // synced" are kept apart on purpose: guest mode is not a failure, and
      // reporting it as one raises a red alarm about nothing.
      let src, failed = false, reason = "";
      if (ev.cloudId) {
        try { src = await uploadSitePhoto(ev.cloudId, blob, ext); }
        catch (e) { src = await blobToDataUrl(blob); failed = true; reason = e?.message || String(e); }
      } else {
        src = await blobToDataUrl(blob);
      }

      set({ photo: src });
      // The photo it replaced is unreachable the moment the field changes.
      // Best effort — a host swapping an image is not made to care that the
      // old file could not be removed.
      deleteSitePhoto(prev);

      if (failed) setPhotoErr(`ההעלאה לענן התמונות נכשלה: ${reason}. היא שמורה בינתיים בתוך האירוע, ותועלה שוב אוטומטית.`);
      // "הוחלפה" only when there was one to replace (192 SI-23).
      else showToast(prev ? "התמונה הוחלפה ✓" : "התמונה נוספה ✓");
    } catch {
      setPhotoErr("לא הצלחנו לקרוא את התמונה");
    }
  };

  /* ── 151: the host's own finished invitation ─────────────────────────────
     Owner 7.12: "אפשרות להעלות משלהם אחת מוכנה (נגיד שהם מכינים בקאנבה)";
     12.12: an image AND a PDF, and the guest sees only it. Same bucket, same
     folder and the same replace-deletes-the-old rule as the photo above. */
  const readyRef = useRef(null);
  const [readyErr, setReadyErr] = useState(null);
  const [readyBusy, setReadyBusy] = useState(false);
  const isReady = ann.mode === "ready";
  const ready = normalizeReadyFile(ann.ready);

  const pickReady = async (file) => {
    if (!file) return;
    setReadyErr(null);
    const fileKind = readyKindOf(file);
    const mb = (n) => (n / 1024 / 1024).toFixed(1);
    if (!fileKind) {
      setReadyErr("אפשר להעלות תמונה (JPG, PNG או WEBP) או קובץ PDF.");
      return;
    }
    if (fileKind === "pdf" && file.size > READY_PDF_MAX_BYTES) {
      setReadyErr(`הקובץ גדול מדי (${mb(file.size)}MB). אפשר PDF עד ${mb(READY_PDF_MAX_BYTES)}MB — בקאנבה בחרו "PDF רגיל" ולא "PDF להדפסה", או הורידו את ההזמנה כתמונה.`);
      return;
    }
    if (fileKind === "image" && file.size > READY_IMAGE_MAX_BYTES) {
      setReadyErr(`התמונה גדולה מדי (${mb(file.size)}MB). אפשר עד ${mb(READY_IMAGE_MAX_BYTES)}MB.`);
      return;
    }
    // A PDF is stored as it is — it has no small embedded form to keep in
    // the event, so without a cloud row there is nowhere to put it.
    if (fileKind === "pdf" && !ev.cloudId) {
      setReadyErr(isGuest
        ? "קובץ PDF נשמר בענן, ולכן צריך חשבון. פתחו חשבון חינם, או העלו בינתיים את ההזמנה כתמונה."
        : "האירוע עוד לא נשמר בענן. נסו שוב בעוד רגע, או העלו את ההזמנה כתמונה.");
      return;
    }
    setReadyBusy(true);
    const prev = ready;
    try {
      let next, failed = false, reason = "";
      if (fileKind === "pdf") {
        // Typed explicitly: a phone that handed the file over with no type
        // would otherwise be stored as image/jpeg (uploadSitePhoto's default).
        const blob = new Blob([file], { type: READY_PDF_TYPE });
        try {
          next = { kind: "pdf", src: await uploadSitePhoto(ev.cloudId, blob, "pdf") };
        } catch (e) {
          setReadyErr(`ההעלאה נכשלה: ${e?.message || e}. ההזמנה לא נשמרה — נסו שוב.`);
          return;
        }
      } else {
        // Re-encoded at a larger size than the background photo: this IS the
        // page, and its small print has to stay sharp on a phone.
        let out;
        try { out = await compressImage(file, READY_IMAGE_MAX_PX, 0.9); }
        catch { setReadyErr("לא הצלחנו לקרוא את התמונה"); return; }
        let src;
        if (ev.cloudId) {
          try { src = await uploadSitePhoto(ev.cloudId, out.blob, out.ext); }
          catch (e) { src = await blobToDataUrl(out.blob); failed = true; reason = e?.message || String(e); }
        } else {
          src = await blobToDataUrl(out.blob);
        }
        next = { kind: "image", src, width: out.width, height: out.height };
      }
      set({ mode: "ready", ready: { ...next, name: String(file.name || "").slice(0, 120) } });
      if (prev && prev.src !== next.src) deleteSitePhoto(prev.src);
      if (failed) setReadyErr(`ההעלאה לענן נכשלה: ${reason}. התמונה שמורה בינתיים בתוך האירוע, ותועלה שוב אוטומטית.`);
      else showToast(prev ? "ההזמנה הוחלפה ✓" : "ההזמנה הועלתה ✓");
    } finally {
      setReadyBusy(false);
    }
  };

  const removeReady = () => {
    if (ready) deleteSitePhoto(ready.src);
    setReadyErr(null);
    set({ mode: "design", ready: null });
    showToast("ההזמנה המוכנה הוסרה — האורחים רואים שוב את הדף המעוצב");
  };

  return (
    <div className={[base.page, lp.page].join(" ")}>
      <PageHeader
        title="שמרו את התאריך וההזמנה"
        mark="announcements"
        sub="שני דפים מעוצבים לאותו אירוע — אחד לשמירת התאריך, אחד להזמנה עצמה."
      />

      {/* 148: the form, and the guest page live beside it (a sheet on phones). */}
      <div className={lp.layout}>
      <div className={lp.main}>

      {/* Which of the two we're editing */}
      <div data-tour="announce.kinds" className={styles.kindTabs} role="group" aria-label="בחירת סוג הדף">
        {ANNOUNCEMENT_KINDS.map(k => {
          const on = ev.announcements?.[k.key]?.enabled;
          return (
            <button
              key={k.key}
              className={[styles.kindTab, kind === k.key ? styles.kindActive : ""].filter(Boolean).join(" ")}
              onClick={() => setKind(k.key)}
              aria-pressed={kind === k.key}
              type="button"
            >
              <Icon name={k.icon} size={15} /> {k.label}
              <span className={[styles.dot, on ? styles.dotOn : ""].filter(Boolean).join(" ")} title={on ? "מפורסם" : "לא מפורסם"} />
            </button>
          );
        })}
      </div>

      {/* Publish + link */}
      <div data-tour="announce.publish" className={base.card}>
        <SectionLabel>פרסום</SectionLabel>
        {/* Without an account the page exists only in this browser — "anyone
            with the link can see it" was not true for anyone (192 SI-04). */}
        <p className={base.fieldHint} aria-live="polite">
          {ann.enabled && isGuest
            ? "הדף מוכן לפרסום, אבל עוד לא נפתח לאורחים: האירוע נשמר רק בדפדפן הזה, ולכן הקישור לא ייפתח אצלם. אחרי פתיחת חשבון הוא עולה כמו שהוא."
            : PUBLISH_WORDS[publishState({ event: ev, page: kind, on: ann.enabled, save: isGuest ? null : saveState })]}
        </p>
        <div className={styles.publishRow}>
          <button
            className={ann.enabled ? base.btnSecondary : base.btnPrimary}
            onClick={() => set({ enabled: !ann.enabled })}
          >
            {/* Guest mode: "ready, not yet open" pairs with a way back to a
                draft, not with "unpublish" (192 SI-04, verifier). */}
            {!ann.enabled ? `פרסמו ${meta.label} ←` : isGuest ? "החזירו לטיוטה" : "בטלו פרסום"}
          </button>
          {ann.enabled && isGuest && (
            <button type="button" className={base.btnSm} onClick={() => guard("קישור ההזמנה")}>לפתיחת חשבון חינם</button>
          )}
        </div>

        {token ? (
          <div className={styles.shareRow}>
            <LinkText url={url} label="קישור לדף" onCopy={copyGuard("קישור ההזמנה")} />
            <button className={[base.btnSm, styles.copyBtn].join(" ")} onClick={copy}>{copied ? "הועתק ✓" : "העתיקו"}</button>
            <QrCode url={url} label={meta.label} filename={meta.label} gate={run => guard("קוד ה-QR של הדף", run)} />
          </div>
        ) : (
          <p className={base.fieldHint}>הקישור ייווצר אחרי השמירה הראשונה של האירוע.</p>
        )}

      </div>

      {/* 151: design it here, or upload a finished one. Keyed on the kind so
          an error or a busy upload on one page does not show on the other. */}
      <div key={`src-${kind}`} data-tour="announce.source" className={base.card}>
        <SectionLabel>איך תיראה ה{kind === "saveTheDate" ? "הודעה" : "הזמנה"}</SectionLabel>
        <div className={styles.sourceTabs} role="group" aria-label="לעצב כאן או להעלות הזמנה מוכנה">
          <button type="button" aria-pressed={!isReady}
            className={[styles.sourceTab, !isReady ? styles.sourceActive : ""].filter(Boolean).join(" ")}
            onClick={() => { setReadyErr(null); set({ mode: "design" }); }}>
            <Icon name="edit" size={16} /> לעצב כאן
          </button>
          <button type="button" aria-pressed={isReady}
            className={[styles.sourceTab, isReady ? styles.sourceActive : ""].filter(Boolean).join(" ")}
            onClick={() => set({ mode: "ready" })}>
            <Icon name="cloud" size={16} /> להעלות הזמנה מוכנה
          </button>
        </div>

        {!isReady ? (
          <p className={base.fieldHint}>
            {ready
              ? "ההזמנה שהעליתם שמורה, אבל האורחים רואים את הדף שמעוצב כאן."
              : "יש לכם הזמנה מוכנה — למשל מקאנבה? בחרו \"להעלות הזמנה מוכנה\"."}
          </p>
        ) : (
          <>
            <p className={base.fieldHint}>
              תמונה (JPG, PNG, WEBP) או PDF. האורחים יראו רק אותה, ומתחתיה {kind === "invitation" ? "כפתור \"אישור הגעה\" ו" : "רק "}שורה קטנה "נבנה עם {COMPANY.name}".
              מה שעיצבתם כאן נשמר, ואפשר לחזור אליו בכל רגע.
            </p>
            <input ref={readyRef} type="file" data-ready-input
              accept="image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp"
              style={{ display: "none" }}
              onChange={e => { pickReady(e.target.files[0]); e.target.value = ""; }} />

            {ready && (
              <div className={styles.readyPreview} data-ready-preview={ready.kind}>
                {ready.kind === "image" ? (
                  <img className={styles.readyImg} src={ready.src} alt="ההזמנה שהעליתם" />
                ) : (
                  <a className={styles.readyPdf} href={ready.src} target="_blank" rel="noopener noreferrer">
                    <Icon name="mail" size={22} />
                    <span className={styles.readyName}>{ready.name || "הזמנה.pdf"}</span>
                    <span className={styles.readyOpen}>פתחו לבדיקה ←</span>
                  </a>
                )}
              </div>
            )}

            <div className={styles.photoRow}>
              <button type="button" className={ready ? base.btnSecondary : base.btnPrimary}
                disabled={readyBusy} onClick={() => readyRef.current?.click()}>
                {readyBusy ? "מעלה…" : ready ? "החליפו קובץ" : "בחרו קובץ להעלאה"}
              </button>
              {ready && !readyBusy && (
                <button type="button" className={base.btnSecondary} onClick={removeReady}>
                  הסירו וחזרו לדף המעוצב
                </button>
              )}
            </div>
            {/* The one thing of "מה להציג" that a ready invitation shows (31.12). */}
            {ready && kind === "invitation" && (
              <div className={styles.toggles}>
                <label className={styles.toggle}>
                  <input type="checkbox" checked={!!ann.showRsvp} onChange={e => set({ showRsvp: e.target.checked })} />
                  <span>כפתור אישור הגעה מתחת להזמנה</span>
                </label>
              </div>
            )}
            {readyErr && <p role="alert" className={base.fieldError}>{readyErr}</p>}
            {!ready && !readyErr && (
              <p className={base.fieldHint}>עד שתעלו קובץ, האורחים רואים את הדף שמעוצב כאן.</p>
            )}
          </>
        )}
      </div>

      {/* Content. Keyed on the kind (192 r3): a DraftText keeps what is typed
          until a pause or a blur, and a tab pressed while the field still has
          focus (assistive tech, a keyboard) switched the kind first — the
          pending words were then committed to the OTHER page, and the field
          went on showing them under it. A new kind is a new set of fields;
          the old ones flush to their own kind as they unmount. */}
      {/* With a ready file the guest sees nothing of these — they stay out of
          the way (their values are kept for a return to "design"). */}
      {!(isReady && ready) && <>
      <div key={kind} data-tour="announce.content" className={base.card}>
        <SectionLabel>תוכן</SectionLabel>
        <div className={base.grid2}>
          <Field label="כותרת ראשית" hint="מה שקופץ לעין">
            <DraftText className={base.input} value={ann.headline}
              onCommit={v => set({ headline: v })} />
          </Field>
          <Field label="כותרת עליונה" hint="שורה קטנה מעל השמות">
            <DraftText className={base.input} value={ann.subheadline}
              onCommit={v => set({ subheadline: v })} />
          </Field>
        </div>
        {/* The hint said the text is "kept to two lines"; every line is shown
            (192 SI-21). It is advice, so it says so. */}
        <Field label="הודעה אישית" hint="אופציונלי — מומלץ עד שתי שורות">
          <DraftText as="textarea" className={base.input} rows={3} value={ann.message}
            onCommit={v => set({ message: v })} />
        </Field>
        <p className={base.fieldHint}>
          השמות, התאריך והמיקום נלקחים אוטומטית מפרטי האירוע — אין צורך להקליד אותם כאן.
        </p>
        {/* 138 — the line a personal link opens with. One per event: the
            same field in the site editor. */}
        <PersonalGreetingField ev={ev} patchEvent={patchEvent} />
      </div>

      {/* Design */}
      <div data-tour="announce.design" className={base.card}>
        <SectionLabel>עיצוב</SectionLabel>

        <p className={base.fieldHint}>ערכת צבעים</p>
        <div className={styles.themeGrid}>
          {SITE_THEME_LIST.map(t => (
            <button
              key={t.key}
              className={[styles.themeSwatch, ann.themeKey === t.key ? styles.themeActive : ""].filter(Boolean).join(" ")}
              onClick={() => set({ themeKey: t.key })}
              type="button"
              aria-pressed={ann.themeKey === t.key}
            >
              <span className={styles.themeColors}>
                <span style={{ background: t.bg }} />
                <span style={{ background: t.accent }} />
                <span style={{ background: t.ink }} />
              </span>
              <span className={styles.swatchName}>{t.label}</span>
            </button>
          ))}
        </div>

        <p className={base.fieldHint} style={{ marginTop: 14 }}>גופן</p>
        <div className={styles.fontGrid}>
          {SITE_FONTS.map(f => (
            <button
              key={f.key}
              className={[styles.fontSwatch, (ann.fontKey || DEFAULT_SITE_FONT) === f.key ? styles.themeActive : ""].filter(Boolean).join(" ")}
              onClick={() => set({ fontKey: f.key })}
              type="button"
              aria-pressed={(ann.fontKey || DEFAULT_SITE_FONT) === f.key}
            >
              <span className={styles.fontSample} style={{ fontFamily: f.stack }}>{f.sample}</span>
              <span className={styles.swatchName}>{f.label}</span>
            </button>
          ))}
        </div>

        <p className={base.fieldHint} style={{ marginTop: 14 }}>פריסה</p>
        <div className={styles.fontGrid}>
          {ANNOUNCEMENT_LAYOUTS.map(l => (
            <button
              key={l.key}
              className={[styles.layoutBtn, ann.layout === l.key ? styles.themeActive : ""].filter(Boolean).join(" ")}
              onClick={() => set({ layout: l.key })}
              type="button"
              aria-pressed={ann.layout === l.key}
            >{l.label}</button>
          ))}
        </div>

        <p className={base.fieldHint} style={{ marginTop: 14 }}>תמונת רקע</p>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
          onChange={e => { pickPhoto(e.target.files[0]); e.target.value = ""; }} />
        <div className={styles.photoRow}>
          <button className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => fileRef.current?.click()}>
            {ann.photo ? "החליפו תמונה" : "העלו תמונה"}
          </button>
          {ann.photo && (
            <>
              {/* The file goes too, as it does when a photo is replaced and on
                  the site editor — it was left in the bucket (192 SI-20). */}
              <button className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => { deleteSitePhoto(ann.photo); set({ photo: null }); }}>
                הסירו
              </button>
              <img className={styles.photoThumb} src={ann.photo} alt="" />
            </>
          )}
        </div>
        {photoErr && <p role="alert" className={base.fieldError}>{photoErr}</p>}
      </div>

      {/* What to show */}
      <div data-tour="announce.show" className={base.card}>
        <SectionLabel>מה להציג</SectionLabel>
        <div className={styles.toggles}>
          {[
            ["showCountdown", "ספירה לאחור"],
            ["showLocation",  "מיקום האירוע"],
            ["showRsvp",      "כפתור אישור הגעה"],
            ["showSite",      "קישור לאתר האירוע"],
          ].map(([key, label]) => (
            <label key={key} className={styles.toggle}>
              <input type="checkbox" checked={!!ann[key]} onChange={e => set({ [key]: e.target.checked })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        {kind === "saveTheDate" && ann.showRsvp && (
          <p className={base.fieldHint}>
            <Icon name="bulb" /> &quot;שמרו את התאריך&quot; נשלח בדרך כלל חודשים מראש — שקלו אם אישורי ההגעה כבר פתוחים.
          </p>
        )}
        {/* Ticked by default, and the button only appears once the site is
            up (AnnouncementScreen) — said here, or the host asks for it and
            never sees it (192 SI-14). LAST in the card, and in the order of
            the toggles above: on a touch screen its link reaches 44px with
            padding below the text, and that padding needs room of its own —
            the RSVP hint, when it came after, painted over it (sweep 13.12). */}
        {ann.showSite && !ev.eventSite?.enabled && (
          <p className={[base.fieldHint, styles.siteHint].join(" ")}>
            הכפתור לאתר האירוע יופיע אחרי שתפרסמו את{" "}
            <Link to={`/events/${ev.id}/site`} className={styles.inlineLink}>אתר האירוע</Link>.
          </p>
        )}
      </div>
      </>}
      </div>
      <LivePreview key={kind} src={`/events/${ev.id}/preview-announce/${kind}`} title={`תצוגה חיה — ${meta.label}`} />
      </div>
      {gate}
    </div>
  );
}
