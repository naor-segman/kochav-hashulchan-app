import { useState, useRef } from "react";
import { Link } from "react-router-dom";
import { SITE_THEME_LIST, SITE_FONTS, DEFAULT_SITE_FONT } from "../data/eventSiteTemplates.js";
import {
  ANNOUNCEMENT_KINDS, ANNOUNCEMENT_LAYOUTS,
  announcementRoute, defaultAnnouncement,
} from "../data/announcementTemplates.js";
import Field from "../components/ui/Field.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import LivePreview from "../components/preview/LivePreview.jsx";
import lp from "../components/preview/LivePreview.module.css";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import QrCode from "../components/ui/QrCode.jsx";
import base from "../styles/screenBase.module.css";
import Icon from "../components/ui/Icon.jsx";
import DraftText from "../components/ui/DraftText.jsx";
import LinkText from "../components/share/LinkText.jsx";
import styles from "./AnnouncementsEditorScreen.module.css";
import { useShareGate } from "../components/share/useShareGate.jsx";
import { uploadSitePhoto, deleteSitePhoto } from "../utils/sitePhotos.js";
import { compressImage, blobToDataUrl } from "../utils/imageCompress.js";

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
export default function AnnouncementsEditorScreen({ activeEvent: ev, patchEvent, showToast }) {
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
        <p className={base.fieldHint}>
          {!ann.enabled
            ? "הדף עדיין לא מפורסם. אפשר לערוך בשקט; מי שייכנס לקישור יראה הודעה שהדף בהכנה."
            : isGuest
              ? "הדף מוכן לפרסום, אבל עוד לא נפתח לאורחים: האירוע נשמר רק בדפדפן הזה, ולכן הקישור לא ייפתח אצלם. אחרי פתיחת חשבון הוא עולה כמו שהוא."
              : "הדף מפורסם — כל מי שיש לו את הקישור יכול לראות אותו."}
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

      {/* Content. Keyed on the kind (192 r3): a DraftText keeps what is typed
          until a pause or a blur, and a tab pressed while the field still has
          focus (assistive tech, a keyboard) switched the kind first — the
          pending words were then committed to the OTHER page, and the field
          went on showing them under it. A new kind is a new set of fields;
          the old ones flush to their own kind as they unmount. */}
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
        {/* Ticked by default, and the button only appears once the site is
            up (AnnouncementScreen) — said here, or the host asks for it and
            never sees it (192 SI-14). */}
        {ann.showSite && !ev.eventSite?.enabled && (
          <p className={base.fieldHint}>
            הכפתור לאתר האירוע יופיע אחרי שתפרסמו את{" "}
            <Link to={`/events/${ev.id}/site`} className={styles.inlineLink}>אתר האירוע</Link>.
          </p>
        )}
        {kind === "saveTheDate" && ann.showRsvp && (
          <p className={base.fieldHint}>
            <Icon name="bulb" /> &quot;שמרו את התאריך&quot; נשלח בדרך כלל חודשים מראש — שקלו אם אישורי ההגעה כבר פתוחים.
          </p>
        )}
      </div>
      </div>
      <LivePreview key={kind} src={`/events/${ev.id}/preview-announce/${kind}`} title={`תצוגה חיה — ${meta.label}`} />
      </div>
      {gate}
    </div>
  );
}
