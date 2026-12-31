import { useState, useRef, useCallback, useEffect } from "react";
import { uid } from "../utils/uid.js";
import { uploadSitePhoto, deleteSitePhoto } from "../utils/sitePhotos.js";
import { compressImage, blobToDataUrl } from "../utils/imageCompress.js";
import { SITE_THEME_LIST, SITE_FONTS, DEFAULT_SITE_FONT } from "../data/eventSiteTemplates.js";
import PhotoRetentionNotice from "../components/feedback/PhotoRetentionNotice.jsx";
import Field from "../components/ui/Field.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import LivePreview from "../components/preview/LivePreview.jsx";
import lp from "../components/preview/LivePreview.module.css";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import PersonalGreetingField from "../components/guests/PersonalGreetingField.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./EventSiteEditorScreen.module.css";
import { useShareGate } from "../components/share/useShareGate.jsx";
import { prefixed } from "../utils/hebrewPrefix.js";
import DraftText from "../components/ui/DraftText.jsx";
import LinkText from "../components/share/LinkText.jsx";
import { faqShown, scheduleShown, shuttlesShown, externalUrl } from "../utils/siteContent.js";
import { publishState } from "../utils/saveState.js";

// `compressImage` and `blobToDataUrl` moved to utils/imageCompress.js, where
// the cover, the gallery and the invitation photo now share one implementation
// — and where the output format became WebP on browsers that can encode it,
// measured at 28% smaller on real photographs (qa/webpGain.mjs).

// Six was the cap that kept a 400-guest wedding inside Safari's ~5MB per-origin
// budget, back when each photo was base64 inside the event: a full gallery
// measured 3.03MB on its own, two events overflowed, and `persist` then failed
// for the WHOLE `{events}` blob rather than the large one — every event
// silently reverting to its last good snapshot on reload.
//
// Both reasons to keep it low are gone, and the second was measured rather
// than assumed:
//
//   STORAGE — a stored photo is a URL of about 120 bytes, so the same wedding
//   is ~204KB whatever the gallery holds.
//
//   MONEY — measured against the real Supabase meters, after two wrong
//   answers. The first put a 300-guest wedding at 0.47GB of billable egress by
//   counting every guest as an origin fetch. The second corrected that to
//   ~1.6MB by noting the one-year cache header — and was also wrong, because
//   CACHED egress is metered too, on its own 5GB monthly quota. That quota is
//   the binding one: a 300-guest event with ten photos delivers ~0.94GB, so the
//   free tier carries about FIVE events a month.
//
//   It still is not a reason to keep the cap at six. On Pro's 250GB the same
//   number is ~265 events a month, and beyond that cached egress is $0.03/GB —
//   about three agorot per additional event. The photos are not what decides
//   the bill.
//
// What is left is the only thing that was ever a real trade: how heavy the
// page is for a guest opening it on mobile data. Ten photos at 271KB each is
// ~2.7MB — a few seconds on a normal connection, and enough that a gallery
// reads as a gallery. Raised at the owner's decision, with those numbers in
// front of him.
const GALLERY_MAX = 10;

/* What guests get from the link now (107, saveState.js publishState). */
const PUBLISH_WORDS = {
  off:         ["האתר עדיין לא מפורסם", "פרסמו כדי שהאורחים יראו את האתר בקישור."],
  live:        ["האתר מפורסם ✓", "האורחים שנכנסים לקישור רואים את האתר המלא."],
  opening:     ["מפרסמים את האתר…", "השינוי נשלח עכשיו לענן. עוד רגע האורחים יוכלו להיכנס."],
  openFailed:  ["האתר עוד לא עלה", "השמירה בענן נכשלה, ולכן האורחים עוד לא רואים אותו. בדקו את החיבור לאינטרנט."],
  closing:     ["סוגרים את האתר…", "עד שהשינוי יגיע לענן, האורחים עוד יכולים להיכנס."],
  closeFailed: ["האתר עדיין פתוח לאורחים", "השמירה בענן נכשלה, ולכן הסגירה עוד לא נכנסה לתוקף. בדקו את החיבור לאינטרנט."],
};

export default function EventSiteEditorScreen({ activeEvent: ev, patchEvent, showToast, saveState = null }) {
  // Sharing is the moment guest mode stops being free. A guest event has no
  // cloud row, so the link resolves to nothing for everyone it is sent to —
  // withholding it is honest; showing it and letting it be copied is not.
  const { guard, copyGuard, gate, isGuest } = useShareGate();
  const site = ev.eventSite;
  const pub = publishState({ event: ev, page: "site", on: site.enabled, save: isGuest ? null : saveState });
  const fileRef = useRef(null);
  const [copied, setCopied] = useState(false);

  /**
   * Put the bytes where they belong and return what the event should store.
   *
   * Storage when the event has a cloud row, base64 when it does not — and
   * base64 again if the upload fails, because a host on venue wifi losing the
   * photo they just picked is a worse outcome than an event that is briefly
   * heavier. Either way `src` is a string for <img src>.
   *
   * It REPORTS rather than toasts. Toasting here fired an error and then the
   * caller's success toast replaced it a few milliseconds later, so a failing
   * upload looked like a red flash the host could not read followed by a green
   * tick — reported exactly that way: "it flashes an error for a split second
   * and then uploads the photo anyway". The one message that explained what
   * went wrong was the one guaranteed to be overwritten.
   *
   * `reason` carries the server's own words. A failure here is a bucket that
   * does not exist, a policy that refused the path, or a MIME type the bucket
   * rejects — four different fixes that all look identical without it.
   */
  const storeOrEmbed = useCallback(async ({ blob, ext }) => {
    // NOT the same thing, and conflating them cried wolf: an event with no
    // cloud row has nowhere to upload to and never did — that is guest mode
    // working, not a failure — while an upload that was attempted and threw is
    // a real problem the host has to hear about. The first version of this
    // reported both as "ההעלאה לענן נכשלה", so every photo added without an
    // account raised a red alarm about a failure that never happened.
    if (!ev.cloudId) return { src: await blobToDataUrl(blob), failed: false };
    try {
      // `ext` travels with the blob so the object key matches the bytes: a
      // .jpg key holding WebP is served to every guest with the wrong content
      // type.
      return { src: await uploadSitePhoto(ev.cloudId, blob, ext), failed: false };
    } catch (e) {
      return { src: await blobToDataUrl(blob), failed: true, reason: e?.message || String(e) };
    }
  }, [ev.cloudId]);

  // Patch a shallow field on eventSite.
  const set = useCallback((patch) => {
    patchEvent(e => ({ ...e, eventSite: { ...e.eventSite, ...patch } }));
  }, [patchEvent]);

  const setSection = (key, val) =>
    patchEvent(e => ({ ...e, eventSite: { ...e.eventSite, sections: { ...e.eventSite.sections, [key]: val } } }));

  // A list edit reads the list as it is when it applies, not as it was when
  // the field rendered: text fields now hand their value over after a pause
  // (DraftText), and two of them can land in the same tick.
  const editList = (key, fn) =>
    patchEvent(e => ({ ...e, eventSite: { ...e.eventSite, [key]: fn(e.eventSite?.[key] || []) } }));

  // Schedule editing
  const addSchedule = () => editList("schedule", l => [...l, { id: uid(), time: "", title: "", icon: "•" }]);
  const editSchedule = (id, patch) => editList("schedule", l => l.map(s => s.id === id ? { ...s, ...patch } : s));
  const delSchedule = (id) => editList("schedule", l => l.filter(s => s.id !== id));

  // Shuttle editing. Adding the first shuttle switches the section on (192
  // SI-05): the host who taps "+ הוסיפו הסעה" wants it on the site, and the
  // only cue that it was off was a grey switch at the far end of the card.
  const addShuttle = () => patchEvent(e => {
    const cur = e.eventSite?.shuttles || [];
    return { ...e, eventSite: {
      ...e.eventSite,
      shuttles: [...cur, { id: uid(), direction: "הלוך", place: "", time: "" }],
      sections: cur.length ? e.eventSite.sections : { ...e.eventSite.sections, shuttles: true },
    } };
  });
  const editShuttle = (id, patch) => editList("shuttles", l => l.map(s => s.id === id ? { ...s, ...patch } : s));
  const delShuttle = (id) => editList("shuttles", l => l.filter(s => s.id !== id));

  // The dress code switches its section on when it goes from empty to
  // written (192 SI-05) — the same reason.
  const setDressCode = (v) => patchEvent(e => {
    const was = String(e.eventSite?.dressCode ?? "").trim();
    const on = !was && v.trim() ? { sections: { ...e.eventSite.sections, dressCode: true } } : {};
    return { ...e, eventSite: { ...e.eventSite, dressCode: v, ...on } };
  });

  // FAQ editing
  const addFaq = () => editList("faq", l => [...l, { id: uid(), q: "", a: "" }]);
  const editFaq = (id, patch) => editList("faq", l => l.map(f => f.id === id ? { ...f, ...patch } : f));
  const delFaq = (id) => editList("faq", l => l.filter(f => f.id !== id));

  /* Upload problems are said under the button that started them (136 stage
     D) — they were toasts, and "saved on this device only" is the one thing a
     host must not miss. Success stays a toast. */
  const [coverErr, setCoverErr]     = useState(null);
  const [galleryErr, setGalleryErr] = useState(null);

  const onCover = async (file) => {
    setCoverErr(null);
    if (!file || !file.type.startsWith("image/")) { setCoverErr("יש לבחור קובץ תמונה"); return; }
    try {
      const prev = site.coverPhoto;
      const r = await storeOrEmbed(await compressImage(file));
      set({ coverPhoto: r.src });
      // The photo it replaced is unreachable the moment the field changes, so
      // it is removed rather than left to sit in the bucket forever. Best
      // effort: a host who swaps a cover is not made to care that the old file
      // could not be reached.
      deleteSitePhoto(prev);
      if (r.failed) setCoverErr(`העלאת תמונת הרקע לענן התמונות נכשלה: ${r.reason}. היא שמורה בינתיים בתוך האירוע, ותועלה שוב אוטומטית.`);
      else showToast("תמונת הרקע הועלתה ✓");
    }
    catch { setCoverErr("שגיאה בעיבוד התמונה"); }
  };

  const onGallery = async (files) => {
    const picked = [...files].filter(f => f.type.startsWith("image/"));
    setGalleryErr(null);
    if (!picked.length) { setGalleryErr("יש לבחור קובצי תמונה"); return; }

    // Decide how many fit BEFORE uploading anything.
    //
    // This used to be decided inside the patch, with the count assigned to a
    // variable that the next line read:
    //
    //     let added = 0;
    //     patchEvent(e => { …; added = …; });
    //     if (added === 0) showToast("הגלריה מלאה");
    //
    // React only runs that updater during render, so `added` was still 0 when
    // the toast was chosen. It appeared to work because React evaluates an
    // updater eagerly WHEN THE QUEUE IS EMPTY — and the queue is empty right up
    // until something else sets state first. `storeOrEmbed` does exactly that
    // when an upload fails: it shows a toast. So on a configured account whose
    // first upload failed, the eager path was skipped, `added` stayed 0, and
    // "הגלריה מלאה" fired on an EMPTY gallery — replacing the upload-failure
    // toast that would have said what actually went wrong. Reported on the
    // first real upload.
    //
    // Deciding here also stops uploading photos that cannot fit: the old order
    // compressed and UPLOADED all six, then threw away whatever exceeded the
    // cap, leaving paid-for objects in the bucket that nothing would ever
    // reference or clean.
    const room = Math.max(0, GALLERY_MAX - (site.gallery?.length ?? 0));
    if (room === 0) { setGalleryErr(`הגלריה מלאה — אפשר עד ${GALLERY_MAX} תמונות`); return; }

    const imgs    = picked.slice(0, room);
    const dropped = picked.length - imgs.length;

    try {
      const results = await Promise.all(
        imgs.map(async f => storeOrEmbed(await compressImage(f, 1000, 0.7)))
      );
      const stored = results.map(r => r.src);
      const failed = results.filter(r => r.failed);
      // The slice stays inside the patch as the guarantee: `room` was computed
      // from the rendered gallery, and a second batch started in the same
      // render would not see it. The cap is enforced against whatever the
      // event actually holds at apply time, so the DATA is right even when the
      // count above is optimistic.
      patchEvent(e => {
        const cur = e.eventSite?.gallery || [];
        return { ...e, eventSite: {
          ...e.eventSite,
          gallery: [...cur, ...stored.slice(0, Math.max(0, GALLERY_MAX - cur.length))],
        } };
      });

      // ONE toast, after everything is known — never a success that overwrites
      // a failure. When anything fell back, that is the headline, because a
      // photo living only on this device is the thing the host has to know.
      const n = stored.length;
      if (failed.length) {
        setGalleryErr(
          `${n === 1 ? "העלאת התמונה" : failed.length === n ? `העלאת ${n} התמונות` : `העלאת ${failed.length} מתוך ${n} התמונות`} ` +
          `לענן התמונות נכשלה: ${failed[0].reason}. ` +
          (failed.length === 1 ? "היא שמורה בינתיים בתוך האירוע, ותועלה שוב אוטומטית." : "הן שמורות בינתיים בתוך האירוע, ויועלו שוב אוטומטית.")
        );
      } else {
        showToast(
          (n === 1 ? "נוספה תמונה אחת ✓" : `נוספו ${n} תמונות ✓`) +
          (dropped ? ` (${dropped} לא נכנסו — הגלריה מוגבלת ל-${GALLERY_MAX})` : "")
        );
      }
    } catch { setGalleryErr("שגיאה בעיבוד התמונות"); }
  };
  /* Removing a gallery photo can be undone for a few seconds (192 SI-12): the
     ✕ was a 24px target on a phone, and a tap deleted the file from storage
     at once. The photo leaves the gallery now; the FILE is deleted only when
     the undo is gone — the next removal, the timer, or leaving the screen. */
  const [removed, setRemoved] = useState(null);   // { src, index }
  const removedRef = useRef(null);
  const undoTimer = useRef(0);
  const finishRemoval = useCallback(() => {
    clearTimeout(undoTimer.current);
    if (removedRef.current) deleteSitePhoto(removedRef.current.src);
    removedRef.current = null;
  }, []);
  useEffect(() => finishRemoval, [finishRemoval]);
  const delGalleryPhoto = (i) => {
    const src = (site.gallery || [])[i];
    if (!src) return;
    finishRemoval();
    removedRef.current = { src, index: i };
    setRemoved(removedRef.current);
    editList("gallery", l => l.filter((_, idx) => idx !== i));
    undoTimer.current = setTimeout(() => { finishRemoval(); setRemoved(null); }, 8000);
  };
  const undoRemoval = () => {
    const r = removedRef.current;
    if (!r) return;
    clearTimeout(undoTimer.current);
    removedRef.current = null;
    setRemoved(null);
    editList("gallery", l => [...l.slice(0, r.index), r.src, ...l.slice(r.index)].slice(0, GALLERY_MAX));
  };

  const siteUrl = window.location.origin + "/invite/" + (ev.tokens?.invite || "");
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(siteUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { showToast("לא ניתן להעתיק — העתיקו ידנית", "err"); }
  };

  return (
    <div className={[base.page, lp.page].join(" ")}>
      <PageHeader
        title="אתר האירוע"
        mark="site"
        sub="האתר נבנה אוטומטית מפרטי האירוע. מלאו פרטים, בחרו עיצוב, פרסמו — ואז שלחו את הקישור לאורחים."
      />

      {/* 148: the form, and the guest page live beside it (a sheet on phones). */}
      <div className={lp.layout}>
      <div className={lp.main}>

      {/* `showPurged` only here: this is the screen where an empty gallery is
          otherwise unexplained. On the hub it would be a permanent notice about
          something already finished. */}
      <PhotoRetentionNotice ev={ev} patchEvent={patchEvent} showToast={showToast} showPurged />

      {/* ── Publish + share ── */}
      {/* Without an account the site exists only in this browser: "published"
          would be a promise the link cannot keep — every guest gets "הקישור
          אינו פעיל" (192 SI-04). Said here as the share screen says it. */}
      <div data-tour="site.publish" className={[base.card, pub === "live" && !isGuest ? "" : base.cardDirty].filter(Boolean).join(" ")}>
        <div className={styles.publishRow}>
          <div aria-live="polite">
            <div className={styles.publishTitle}>
              {site.enabled && isGuest ? "מוכן לפרסום — עוד לא נפתח לאורחים" : PUBLISH_WORDS[pub][0]}
            </div>
            <div className={styles.publishSub}>
              {site.enabled && isGuest
                ? "האירוע נשמר רק בדפדפן הזה, ולכן הקישור לא ייפתח אצל האורחים. אחרי פתיחת חשבון האתר עולה כמו שהוא."
                : PUBLISH_WORDS[pub][1]}
            </div>
            {site.enabled && isGuest && (
              <button type="button" className={[base.btnSm, styles.guestCta].join(" ")}
                onClick={() => guard("הקישור לאתר האירוע")}>לפתיחת חשבון חינם</button>
            )}
          </div>
          <button
            className={site.enabled ? [base.btnSecondary].join(" ") : base.btnPrimary}
            onClick={() => set({ enabled: !site.enabled })}
          >
            {/* Guest mode: the title says "ready, not yet open", so the way
                back is to a draft, not an "unpublish" of something that was
                never out (192 SI-04, verifier). Same action either way. */}
            {!site.enabled ? "פרסמו אתר ←" : isGuest ? "החזירו לטיוטה" : "בטלו פרסום"}
          </button>
        </div>
        <div data-tour="site.link" className={styles.shareRow}>
          <LinkText url={siteUrl} label="קישור לאתר האירוע" onCopy={copyGuard("הקישור לאתר האירוע")} />
          <button className={[base.btnSm, styles.copyBtn].join(" ")} onClick={() => guard("הקישור לאתר האירוע", copyLink)}>{copied ? "הועתק ✓" : "העתיקו"}</button>
          <button className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => window.open("/events/" + ev.id + "/preview-site", "_blank")}>פתחו בלשונית</button>
        </div>

      </div>

      {/* ── Share with guests ── */}
      {site.enabled && (
        <div data-tour="site.share" className={base.card}>
          <SectionLabel>שתפו עם האורחים</SectionLabel>
          <p className={base.fieldHint}>
            הודעות מוכנות לשליחה בוואטסאפ — עם קישור לאתר האירוע. העתיקו או שלחו ישירות.
          </p>
          {[
            { key: "invite", label: "הזמנה", text: `היי! אתם מוזמנים ${prefixed("ל", ev.name) || "לאירוע שלנו"} 💛\nכל הפרטים ואישור הגעה כאן:\n${siteUrl}` },
            { key: "remind", label: "תזכורת", text: `רק תזכורת קטנה — ${ev.name || "האירוע"} כבר ממש בקרוב! 🎉\nפרטים ואישור הגעה:\n${siteUrl}` },
            { key: "thanks", label: "תודה", text: `תודה מכל הלב שחגגתם איתנו! 💛\nהייתם חלק מהרגעים הכי מרגשים שלנו.` },
          ].map(m => (
            <div key={m.key} className={styles.msgRow}>
              <div className={styles.msgInfo}>
                <span className={styles.msgLabel}>{m.label}</span>
                <span className={styles.msgPreview}>{m.text.split("\n")[0]}</span>
              </div>
              <div className={styles.msgActions}>
                {/* Each message carries the site's link, so both go through the
                    share gate like the link itself: without an account the
                    link does not open for the guests it is sent to. */}
                <button
                  className={[base.btnSm, base.btnGhost].join(" ")}
                  onClick={() => guard("ההודעה עם הקישור לאתר", async () => {
                    try { await navigator.clipboard.writeText(m.text); showToast("ההודעה הועתקה ✓"); }
                    catch { showToast("לא ניתן להעתיק", "err"); }
                  })}
                >העתיקו</button>
                <a
                  className={[base.btnSm, base.btnGhost, styles.msgWa].join(" ")}
                  href={`https://wa.me/?text=${encodeURIComponent(m.text)}`}
                  target="_blank" rel="noopener noreferrer"
                  onClick={e => { if (!guard("ההודעה עם הקישור לאתר")) e.preventDefault(); }}
                >שלחו בוואטסאפ</a>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Theme ── */}
      <div data-tour="site.theme" className={base.card}>
        <SectionLabel>עיצוב האתר</SectionLabel>
        <p className={base.fieldHint}>בחרו ערכת צבעים לאתר האירוע שלכם.</p>
        <div className={styles.themeGrid}>
          {SITE_THEME_LIST.map(t => (
            <button
              key={t.key}
              className={[styles.themeSwatch, site.themeKey === t.key ? styles.themeActive : ""].filter(Boolean).join(" ")}
              onClick={() => set({ themeKey: t.key })}
              type="button"
              /* The chosen one is said, not only drawn (192 AV-09) — like the font buttons. */
              aria-pressed={site.themeKey === t.key}
            >
              <span className={styles.themeColors}>
                <span style={{ background: t.bg }} />
                <span style={{ background: t.accent }} />
                <span style={{ background: t.ink }} />
              </span>
              <span className={styles.themeName}>{t.label}</span>
            </button>
          ))}
        </div>

        {/* The shared album's link moved to the album screen (owner, 3.10):
            a card about colours was the last place anyone looked for it. */}
        {/* There was a "דומיין משלכם" field here, with CNAME instructions.
            Nothing in src/ or netlify/ ever read `site.customDomain`, so a host
            who bought a domain and pointed it at us got nothing (נ). The field
            is gone; the key stays in normalizeEvent/defaultEventSite so a value
            already stored still round-trips through the cloud. */}
        <p className={[base.fieldHint, styles.sectionHint].join(" ")}>גופן הכותרות באתר.</p>
        <div className={styles.fontGrid}>
          {SITE_FONTS.map(f => (
            <button
              key={f.key}
              className={[
                styles.fontSwatch,
                (site.fontKey || DEFAULT_SITE_FONT) === f.key ? styles.fontActive : "",
              ].filter(Boolean).join(" ")}
              onClick={() => set({ fontKey: f.key })}
              type="button"
              aria-pressed={(site.fontKey || DEFAULT_SITE_FONT) === f.key}
            >
              <span className={styles.fontSample} style={{ fontFamily: f.stack }}>{f.sample}</span>
              <span className={styles.themeName}>{f.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Hero ── */}
      <div data-tour="site.hero" className={base.card}>
        <SectionLabel>ראש האתר</SectionLabel>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
          onChange={e => { if (e.target.files[0]) onCover(e.target.files[0]); e.target.value = ""; }} />
        <div className={styles.coverRow}>
          <div className={styles.coverPreview} style={site.coverPhoto ? { backgroundImage: `url(${site.coverPhoto})` } : undefined}>
            {!site.coverPhoto && <span>אין תמונה</span>}
          </div>
          <div className={styles.coverActions}>
            <button className={base.btnSecondary} onClick={() => fileRef.current?.click()}>
              {site.coverPhoto ? "החליפו תמונת רקע" : "העלו תמונת רקע"}
            </button>
            {site.coverPhoto && (
              <button className={[base.btnSm, base.btnDanger].join(" ")} onClick={() => { deleteSitePhoto(site.coverPhoto); set({ coverPhoto: null }); }}>הסירו</button>
            )}
          </div>
        </div>
        {coverErr && <p role="alert" className={base.fieldError}>{coverErr}</p>}
        <div className={base.grid2}>
          <Field label="כותרת באנגלית" hint="מופיע מתחת לשמות (למשל OUR WEDDING DAY)">
            <DraftText className={base.input} value={site.heroEn} dir="ltr"
              onCommit={v => set({ heroEn: v })} />
          </Field>
        </div>
        <Field label="כמה מילים עליכם (אופציונלי)">
          <DraftText as="textarea" className={base.textarea} rows={3} value={site.story}
            placeholder="ספרו לאורחים קצת על האירוע…"
            onCommit={v => set({ story: v })} />
        </Field>
        <PersonalGreetingField ev={ev} patchEvent={patchEvent} />
      </div>

      {/* ── Gallery ── */}
      <div className={base.card}>
        <div className={styles.secToggleHead}>
          <SectionLabel>גלריית תמונות</SectionLabel>
          <Toggle label="גלריית תמונות" on={site.sections.gallery !== false} onChange={v => setSection("gallery", v)} />
        </div>
        <Fold label={`התמונות (${(site.gallery || []).length})`}>
        <OffHint off={site.sections.gallery === false} has={(site.gallery || []).length > 0} />
        <p className={base.fieldHint}>עד {GALLERY_MAX} תמונות. הראשונה תוצג גדולה יותר.</p>
        {(site.gallery || []).length > 0 && (
          <div className={styles.galleryEdit}>
            {(site.gallery || []).map((src, i) => (
              <div key={i} className={styles.galleryEditItem} style={{ backgroundImage: `url(${src})` }}>
                <button type="button" className={styles.galleryDel} onClick={() => delGalleryPhoto(i)}
                  aria-label={`הסרת תמונה ${i + 1}`} title="הסרה">✕</button>
              </div>
            ))}
          </div>
        )}
        <label className={base.btnSecondary} style={{ cursor: "pointer", display: "inline-block", marginTop: 10 }}>
          + הוסיפו תמונות
          <input type="file" accept="image/*" multiple style={{ display: "none" }}
            onChange={e => { onGallery(e.target.files); e.target.value = ""; }} />
        </label>
        {galleryErr && <p role="alert" className={base.fieldError}>{galleryErr}</p>}
        </Fold>
        <p className={styles.undoLine} role="status">
          {removed && (
            <>
              התמונה הוסרה מהגלריה.{" "}
              <button type="button" className={styles.undoBtn} onClick={undoRemoval}>ביטול</button>
            </>
          )}
        </p>
      </div>

      {/* ── Countdown + Dress code ── */}
      <div className={base.card}>
        <div className={styles.secToggleHead}>
          <SectionLabel>ספירה לאחור</SectionLabel>
          <Toggle label="ספירה לאחור" on={site.countdown !== false} onChange={v => set({ countdown: v })} />
        </div>
        <p className={base.fieldHint}>ספירת ימים לקראת מועד האירוע.</p>
        <div className={styles.secToggleHead} style={{ marginTop: 18 }}>
          <SectionLabel>קוד לבוש</SectionLabel>
          <Toggle label="קוד לבוש" on={site.sections.dressCode === true} onChange={v => setSection("dressCode", v)} />
        </div>
        <Fold label="ההנחיה לאורחים">
        <OffHint off={site.sections.dressCode !== true} has={!!String(site.dressCode ?? "").trim()} />
        <Field label="הנחיית לבוש לאורחים (אופציונלי)">
          <DraftText as="textarea" className={base.textarea} rows={2} value={site.dressCode}
            placeholder="למשל: לבוש חגיגי · צבעים בהירים מומלצים"
            onCommit={setDressCode} />
        </Field>
        </Fold>
      </div>

      {/* ── Schedule ── */}
      <div data-tour="site.sections" className={base.card}>
        <div className={styles.secToggleHead}>
          <SectionLabel>לוז האירוע</SectionLabel>
          <Toggle label="לוז האירוע" on={site.sections.schedule} onChange={v => setSection("schedule", v)} />
        </div>
        <Fold label={`שלבי הלו״ז (${site.schedule.length})`}>
        <OffHint off={!site.sections.schedule} has={scheduleShown(site.schedule).length > 0} />
        {site.schedule.map(item => (
          <div key={item.id} className={styles.scheduleRow}>
            {/* A time input can't carry a placeholder, so without aria-label a
                screen reader announces four identical unnamed fields. */}
            <input className={[base.input, styles.timeInput].join(" ")} type="time" value={item.time}
              aria-label="שעת השלב"
              onChange={e => editSchedule(item.id, { time: e.target.value })} />
            <DraftText className={[base.input, styles.iconInput].join(" ")} value={item.icon} placeholder="💍"
              aria-label="אייקון" onCommit={v => editSchedule(item.id, { icon: v })} />
            <DraftText className={[base.input, styles.schedTitleInput].join(" ")} value={item.title} placeholder="חופה"
              aria-label="שם השלב" onCommit={v => editSchedule(item.id, { title: v })} />
            <button className={[base.btnSm, base.btnDanger].join(" ")} onClick={() => delSchedule(item.id)}
              aria-label={`מחקו את השלב ${item.title || item.time || ""}`.trim()}>✕</button>
          </div>
        ))}
        {site.schedule.length > scheduleShown(site.schedule).length && (
          <p className={base.fieldHint}>שלב בלי שעה ובלי שם לא מוצג באתר.</p>
        )}
        <button className={base.btnSecondary} onClick={addSchedule}>+ הוסיפו שלב</button>
        </Fold>
      </div>

      {/* ── Location ── */}
      <div className={base.card}>
        <div className={styles.secToggleHead}>
          <SectionLabel>מיקום והגעה</SectionLabel>
          <Toggle label="מיקום והגעה" on={site.sections.location} onChange={v => setSection("location", v)} />
        </div>
        <Fold label="הכתובת, Waze וחניה">
        {/* Empty means "the venue from the event's details" (owner, 3.10) —
            shown as the placeholder and said in the hint, so the host sees
            what guests will get and can type an exact address over it. */}
        <Field label="כתובת מלאה" hint={!site.address?.trim() && ev.venue?.trim()
          ? `ריק — האתר מציג את המקום מפרטי האירוע. אפשר לכתוב כאן כתובת מדויקת במקום.`
          : undefined}>
          <DraftText className={base.input} value={site.address} placeholder={ev.venue?.trim() || "רחוב, מספר, עיר"}
            onCommit={v => set({ address: v })} />
        </Field>
        <div className={base.grid2}>
          <Field label="קישור Waze (אופציונלי)" hint="אם ריק — ניצור אוטומטית מהכתובת">
            {/* Stored as the link a browser opens: "waze.com/ul?…" without
                https:// was a relative link to the app's 404 (192 SI-19).
                Completed when the field is left, not in a pause: committing
                externalUrl() every 400ms turned "waze" into "https://waze"
                under the host's fingers (192 r3). The guest page applies
                externalUrl() too, so a raw value saved mid-typing still opens. */}
            <DraftText className={base.input} value={site.wazeUrl} dir="ltr" placeholder="https://waze.com/ul?q=..."
              inputMode="url" onCommit={v => set({ wazeUrl: v.trim() })}
              onBlur={e => {
                const v = e.target.value.trim(), url = externalUrl(v);
                if (url && url !== v) set({ wazeUrl: url });
              }} />
          </Field>
          <Field label="הערת חניה (אופציונלי)">
            <DraftText className={base.input} value={site.parkingNote} placeholder="חניה חינם בחניון..."
              onCommit={v => set({ parkingNote: v })} />
          </Field>
        </div>
        </Fold>
      </div>

      {/* ── Shuttles ── */}
      <div className={base.card}>
        <div className={styles.secToggleHead}>
          <SectionLabel>הסעות</SectionLabel>
          <Toggle label="הסעות" on={site.sections.shuttles} onChange={v => setSection("shuttles", v)} />
        </div>
        <Fold label={`ההסעות (${(site.shuttles || []).length})`}>
        <OffHint off={!site.sections.shuttles} has={shuttlesShown(site.shuttles).length > 0} />
        <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>הוסיפו מסלולי הסעה הלוך וחזור עם שעות ונקודות איסוף.</p>
        {/* One block per shuttle, its delete at the top beside its name, every
            field labelled (192 SI-11). It was one wrapping row of seven
            controls: on a phone the ✕ landed alone between the place and the
            contact, two shuttles ran into each other, and three fields had
            only placeholders — their meaning gone once something was typed. */}
        {(site.shuttles || []).map((s, i) => (
          <div key={s.id} className={styles.itemEdit} role="group" aria-label={`הסעה ${i + 1}`}>
            <div className={styles.itemHead}>
              <span className={styles.itemTitle}>הסעה {i + 1}</span>
              <button className={[base.btnSm, base.btnDanger].join(" ")} onClick={() => delShuttle(s.id)}
                aria-label={`מחקו את ההסעה ${s.place || s.time || i + 1}`.trim()}>✕</button>
            </div>
            <div className={styles.scheduleRow}>
              <input className={[base.input, styles.timeInput].join(" ")} type="time" value={s.time}
                aria-label="שעת ההסעה"
                onChange={e => editShuttle(s.id, { time: e.target.value })} />
              <select className={[base.select, styles.dirSelect].join(" ")} value={s.direction}
                aria-label="כיוון ההסעה"
                onChange={e => editShuttle(s.id, { direction: e.target.value })}>
                <option>הלוך</option>
                <option>חזור</option>
              </select>
            </div>
            <Field label="נקודת איסוף">
              <DraftText className={base.input} value={s.place} placeholder="למשל: נס ציונה"
                onCommit={v => editShuttle(s.id, { place: v })} />
            </Field>
            <div className={base.grid2}>
              <Field label="איש קשר (אופציונלי)">
                <DraftText className={base.input} value={s.contactName || ""}
                  onCommit={v => editShuttle(s.id, { contactName: v })} />
              </Field>
              <Field label="טלפון איש הקשר">
                <DraftText className={base.input} value={s.contactPhone || ""} dir="ltr" inputMode="tel"
                  onCommit={v => editShuttle(s.id, { contactPhone: v })} />
              </Field>
            </div>
            <Field label="הערה (אופציונלי)">
              <DraftText className={base.input} value={s.note || ""} placeholder="למשל: יש להירשם מראש"
                onCommit={v => editShuttle(s.id, { note: v })} />
            </Field>
          </div>
        ))}
        <button className={base.btnSecondary} onClick={addShuttle}>+ הוסיפו הסעה</button>
        </Fold>
      </div>

      {/* ── Blessings + gift toggles ── */}
      <div className={base.card}>
        <SectionLabel>מקטעים נוספים</SectionLabel>
        <div className={styles.toggleList}>
          <div className={styles.toggleRow}>
            <span>מתנה — קישור למסך המתנה</span>
            <Toggle label="מתנה" on={site.sections.gift} onChange={v => setSection("gift", v)} />
          </div>
          <div className={styles.toggleRow}>
            <span>קיר ברכות — ברכות מהאורחים</span>
            <Toggle label="קיר ברכות" on={site.sections.blessings} onChange={v => setSection("blessings", v)} />
          </div>
        </div>
      </div>

      {/* ── FAQ ── */}
      <div className={base.card}>
        <div className={styles.secToggleHead}>
          <SectionLabel>שאלות נפוצות</SectionLabel>
          <Toggle label="שאלות נפוצות" on={site.sections.faq} onChange={v => setSection("faq", v)} />
        </div>
        {/* "4 questions" in the editor, 2 on the site: a question without an
            answer is not shown to guests, and the editor now says which and
            how many (192 SI-09). */}
        <Fold label={faqShown(site.faq).length === site.faq.length
          ? `השאלות (${site.faq.length})`
          : `השאלות (${faqShown(site.faq).length} מתוך ${site.faq.length} מוצגות)`}>
        <OffHint off={!site.sections.faq} has={faqShown(site.faq).length > 0} />
        {site.faq.map(f => (
          <div key={f.id} className={styles.faqEdit}>
            <div className={styles.faqEditTop}>
              <DraftText className={base.input} value={f.q} placeholder="השאלה" aria-label="שאלה"
                onCommit={v => editFaq(f.id, { q: v })} />
              <button className={[base.btnSm, base.btnDanger].join(" ")} onClick={() => delFaq(f.id)}
                aria-label={f.q.trim() ? `מחיקת השאלה: ${f.q.trim()}` : "מחיקת השאלה"}>✕</button>
            </div>
            <DraftText as="textarea" className={base.textarea} rows={2} value={f.a} placeholder="התשובה" aria-label="תשובה"
              onCommit={v => editFaq(f.id, { a: v })} />
            {!faqShown([f]).length && (
              <p className={base.fieldHint}>
                {String(f.q ?? "").trim() ? "השאלה לא תוצג באתר עד שתכתבו לה תשובה." : "שאלה ריקה לא מוצגת באתר."}
              </p>
            )}
          </div>
        ))}
        <button className={base.btnSecondary} onClick={addFaq}>+ הוסיפו שאלה</button>
        </Fold>
      </div>

      {/* ── Personal message + contact ── */}
      <div className={base.card}>
        <SectionLabel>הודעה אישית ויצירת קשר</SectionLabel>
        <Fold label="ההודעה והטלפון">
        <Field label="הודעה אישית מכם (אופציונלי)" hint='תוצג לאורח אחרי אישור ההגעה. למשל: "היי, כאן ישראל ומיכל — כיף שאתם באים לחגוג איתנו!"'>
          <DraftText as="textarea" className={base.textarea} rows={2} value={site.rsvpMessage}
            placeholder="כמה מילים חמות מכם לאורחים…"
            onCommit={v => set({ rsvpMessage: v })} />
        </Field>
        <Field label="טלפון לוואטסאפ (אופציונלי)" hint="אורחים יוכלו לפנות אליכם ישירות מהאתר">
          <DraftText className={base.input} value={site.contactPhone} placeholder="052-1234567" inputMode="tel"
            onCommit={v => set({ contactPhone: v })} />
        </Field>
        </Fold>
      </div>

      {/* The "not published" warning used to be repeated here; the publish
          card at the top already says it, in the warning colour (31.10). */}
      </div>
      <LivePreview src={"/events/" + ev.id + "/preview-site"} title="תצוגה חיה של אתר האירוע" />
      </div>
      {gate}
    </div>
  );
}

/* A section's details, folded under one line (136 stage D, 31.10). The editor
 * was eleven cards, all open — five screens on a phone. The heads and their
 * switches stay in view, so the page still reads as the list of what the site
 * shows; the details open where the host wants to edit. */
function Fold({ label, children }) {
  return (
    <details className={styles.fold}>
      <summary>{label}</summary>
      <div className={styles.foldBody}>{children}</div>
    </details>
  );
}

/* A section that is switched off but has content: said inside its fold, where
 * the host is typing (192 SI-05). The only cue was the grey switch at the far
 * end of the card head. */
function OffHint({ off, has }) {
  if (!off || !has) return null;
  return (
    <p className={styles.offHint} role="note">
      המקטע כבוי, ולכן הוא לא מופיע באתר. הדליקו את המתג שליד הכותרת.
    </p>
  );
}

// Named by the section it switches (AX8). Every one of the nine used to be
// called "פעיל" or "כבוי" — a screen reader's list of controls was nine
// identical buttons, and the name changed with the state, which aria-pressed
// already carries.
function Toggle({ on, onChange, label }) {
  return (
    <button
      type="button"
      className={[styles.toggle, on ? styles.toggleOn : ""].filter(Boolean).join(" ")}
      onClick={() => onChange(!on)}
      aria-pressed={on}
      aria-label={label}
    >
      <span className={styles.toggleKnob} />
    </button>
  );
}
