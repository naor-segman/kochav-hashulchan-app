import { useState, useRef, useEffect } from "react";
import InfoTip from "../components/ui/InfoTip.jsx";
import { EVENT_TYPES } from "../data/constants.js";
import { BUILD_STEP_COUNT, stepChainAfter, nextBuildStep } from "../data/eventAreas.js";
import { getEventPersonalConfig, getEventNamePlaceholder, getSideLabels, COUPLE_TYPES,
         PARENT_TYPES, PARENT_EVENT_TYPES } from "../utils/eventHelpers.js";
import Banner from "../components/feedback/Banner.jsx";
import Divider from "../components/ui/Divider.jsx";
import Icon from "../components/ui/Icon.jsx";
import Field from "../components/ui/Field.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./EventSetupScreen.module.css";
import { setUnsavedWork } from "../utils/unsavedWork.js";
import EventManagersCard from "../components/managers/EventManagersCard.jsx";
import { changedFields } from "../utils/formChanges.js";
import { notInCloudYet } from "../utils/saveState.js";
import { hebrewCalendarDate, hebrewDateTime, startsAfterSunset } from "../utils/hebrewDate.js";

/* The form as the event holds it now. */
function formFromEvent(ev) {
  return {
    name:             ev.name             || "",
    type:             ev.type             || "חתונה",
    date:             ev.date             || "",
    receptionTime:    ev.receptionTime    || "",
    venue:            ev.venue            || "",
    brideName:        ev.brideName        || "",
    groomName:        ev.groomName        || "",
    coupleType:       ev.coupleType       || "bride-groom",
    parentsType:      ev.parentsType      || "mother-father",
    // Each side from its own stored value (audit SS-06).
    sideLabels: { bride: ev.sideLabels?.bride || "", groom: ev.sideLabels?.groom || "" },
    celebrantName:    ev.celebrantName    || "",
    organizationName: ev.organizationName || "",
    contactName:      ev.contactName      || "",
    ownerName:        ev.ownerName        || "",
    // No bit / PayBox fields. The gift page no longer moves money — collecting
    // through them would take a cut of every gift at the host's expense — so a
    // form that still asks for them is asking for something nothing reads. The
    // two keys are deliberately NOT removed from storage: this screen simply
    // stops writing them, so an event that already has them keeps them.
  };
}

export default function EventSetupScreen({ activeEvent: ev, patchEvent, go, showToast, saveState = null, userId = null, onLeaveEvent }) {
  const [form, setForm] = useState(() => formFromEvent(ev));
  // What the form was seeded from: the base "changed" is measured against.
  const [initial, setInitial] = useState(() => formFromEvent(ev));
  const [dirty, setDirty] = useState(false);
  // While the host has not typed anything, the form follows the event: a
  // rename that arrives from the other device shows here instead of sitting
  // behind a stale copy (React's "adjust state while rendering" pattern).
  const fresh = formFromEvent(ev);
  if (!dirty && JSON.stringify(fresh) !== JSON.stringify(initial)) {
    setInitial(fresh);
    setForm(fresh);
  }
  const [saved, setSaved] = useState(false);
  // null once "נשמר" is true; until then, where the details really are (107).
  const notYet = notInCloudYet(saveState);
  // The time the guest pages date the event by (hebrewDateTime): the reception
  // time, else — on a PUBLISHED site — the first time in its schedule. This
  // line read the reception time alone, so with it empty and the site's
  // schedule at 19:30 it printed the daytime date while every guest page
  // printed the evening's (192 r3, after SI-01). The form's own time wins, as
  // it will once saved.
  const heTime = hebrewDateTime({ receptionTime: form.receptionTime, site: ev?.eventSite });
  const heFromSchedule = !!heTime && !String(form.receptionTime || "").trim();
  const [errors, setErrors] = useState({});
  const nameRef = useRef(null);

  /* Leaving with unsaved edits kept nothing (third review 30.9, E4): type a
   * venue, tap "אורחים" in the nav, and it was gone — on the one screen of the
   * product that does not save as you go. Now leaving saves (a blank name keeps
   * the event's current one; the name is the only required field), and closing
   * the tab with edits pending asks first. Refs, because the cleanup must see
   * the last keystroke, not the render it was created in. */
  const pending = useRef({ dirty: false, form, initial, patchEvent, showToast, name: ev.name });
  useEffect(() => {
    pending.current = { dirty, form, initial, patchEvent, showToast, name: ev.name };
  });
  // The update reload waits while this form holds edits (71d, utils/unsavedWork):
  // a reload cannot run the save-on-leave below.
  useEffect(() => {
    setUnsavedWork("event-setup", dirty);
  }, [dirty]);
  useEffect(() => {
    const warn = (e) => { if (pending.current.dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      setUnsavedWork("event-setup", false);
      const p = pending.current;
      if (!p.dirty) return;
      const changes = changedFields(p.form.name.trim() ? p.form : { ...p.form, name: p.name }, p.initial);
      if (Object.keys(changes).length) p.patchEvent(changes);
      p.showToast?.("פרטי האירוע עודכנו ✓");
    };
  }, []);

  const set = (k, v) => {
    setForm(p => Object.assign({}, p, { [k]: v }));
    setDirty(true);
    setSaved(false);
    if (errors[k]) setErrors(p => { const n = { ...p }; delete n[k]; return n; });
  };

  const setSideLabel = (which, v) => {
    setForm(p => Object.assign({}, p, { sideLabels: { ...p.sideLabels, [which]: v } }));
    setDirty(true);
    setSaved(false);
  };

  const validate = () => {
    const errs = {};
    if (!form.name.trim()) errs.name = "יש להזין שם לאירוע";
    setErrors(errs);
    // Said once, under the field — it was also toasted (audit 31.10), so the
    // same sentence appeared twice, one of them gone in three seconds.
    // Centred first, then focused without the browser's own scroll (audit
    // SS-05): on a phone the browser scrolled just far enough to put the
    // field under the sticky save bar, and the error line below it off screen.
    if (errs.name) {
      nameRef.current?.scrollIntoView?.({ block: "center" });
      nameRef.current?.focus({ preventScroll: true });
    }
    return Object.keys(errs).length === 0;
  };

  const save = () => {
    if (!validate()) return;
    const changes = changedFields(form, initial);
    if (Object.keys(changes).length) patchEvent(changes);
    setInitial(form);
    pending.current.dirty = false;
    setDirty(false);
    setSaved(true);
    showToast("פרטי האירוע עודכנו ✓");
  };

  // The step that follows comes from the build model, not from a string in
  // this file — the default order changed once (guests moved ahead of tables)
  // and every hardcoded "go('tables')" in the product was a place it could
  // silently disagree with the numbers on screen.
  const next = nextBuildStep("setup");

  const saveAndNext = () => {
    if (!validate()) return;
    const changes = changedFields(form, initial);
    if (dirty && Object.keys(changes).length) patchEvent(changes);
    setInitial(form);
    pending.current.dirty = false;
    setDirty(false);
    setSaved(true);
    go(next.id);
  };

  const personal        = getEventPersonalConfig(form.type);
  const namePlaceholder = getEventNamePlaceholder(form.type);
  const isNew           = !ev.name;
  const coupleCfg       = COUPLE_TYPES.find(c => c.value === form.coupleType) || COUPLE_TYPES[0];
  // Effective labels the guests/lists will show — used as live placeholders so
  // the host sees what each side is called before overriding it.
  const effectiveLabels = getSideLabels({ ...form, sideLabels: null });

  return (
    <div className={base.page}>
      <PageHeader
        title={isNew ? "אירוע חדש" : "פרטי האירוע"}
        mark="setup"
        sub={isNew
          ? "רק השם חובה כדי להמשיך. תאריך, מקום והשמות — אפשר להשלים מתי שנוח."
          : "כל מה שכתוב כאן מתעדכן בכל שאר המסכים. אפשר לשנות בכל שלב."
        }
      />

      <div className={base.stepGuide}>
        <span className={base.stepBadge}>שלב 1 מתוך {BUILD_STEP_COUNT} — פרטי האירוע</span>
        <span className={base.stepText}>לאחר השמירה תוכלו להמשיך: {stepChainAfter("setup")}</span>
      </div>

      {dirty && <Banner variant="warn">יש שינויים שלא נשמרו — שמרו בכפתור למטה.</Banner>}
      {saved && !dirty && (notYet
        ? <Banner variant={saveState.key === "error" ? "warn" : "ok"}>{notYet}.</Banner>
        : <Banner variant="ok">הפרטים נשמרו <Icon name="check" size={15} /></Banner>)}

      <div className={[base.card, dirty ? base.cardDirty : ""].filter(Boolean).join(" ")}>
        <SectionLabel>פרטי האירוע</SectionLabel>
        <p className={styles.requiredNote}>* שדה חובה — נדרש לפני המעבר לשלב הבא</p>

        <div className={base.grid2} data-tour="setup.basics">
          <Field label="שם האירוע" required hint="כך תזהו אותו ברשימה, וכך הוא ייקרא בכל מה שהאורחים יראו">
            <input
              ref={nameRef}
              className={[base.input, errors.name ? base.inputError : ""].filter(Boolean).join(" ")}
              value={form.name}
              placeholder={namePlaceholder}
              autoFocus={isNew}
              onChange={e => set("name", e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") save(); }}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? "setup-err-name" : undefined}
            />
            {errors.name && <span id="setup-err-name" role="alert" className={styles.fieldError}>{errors.name}</span>}
          </Field>
          <Field label="סוג האירוע">
            <select className={base.select} value={form.type} onChange={e => set("type", e.target.value)}>
              {EVENT_TYPES.map(t => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="תאריך האירוע">
            <input className={base.input} type="date" value={form.date} onChange={e => set("date", e.target.value)} />
          </Field>
          {/* 137 (owner, 6.10): the Hebrew date the guests see is the date of
              the moment the event starts — after sunset it is the next day's.
              The time decides it; the line under it says what it decided. */}
          {/* The input is Field's ONLY child, so the label pairs with it
              (review 6.10: wrapped in a div, the label pointed at the div and
              the field had no name). The date line sits beside it, linked. */}
          <div>
            <Field label="שעת קבלת פנים" hint="לפיה נקבע התאריך העברי בהזמנה — אחרי השקיעה הוא כבר של היום הבא">
              <input className={base.input} type="time" value={form.receptionTime}
                aria-describedby="setup-hebrew-date"
                onChange={e => set("receptionTime", e.target.value)} />
            </Field>
            <p id="setup-hebrew-date" className={styles.hebrewDate} aria-live="polite">
              {form.date && hebrewCalendarDate(form.date, heTime) && (
                <>
                  התאריך העברי: <strong>{hebrewCalendarDate(form.date, heTime)}</strong>
                  {startsAfterSunset(form.date, heTime) && <span className={styles.nowrap}> (אחרי השקיעה)</span>}
                  {/* Free to wrap: kept on one line it pushed a 320px screen sideways. */}
                  {heFromSchedule && <> · לפי {heTime} בלו״ז של אתר האירוע</>}
                </>
              )}
            </p>
          </div>
          {/* Not every event is in a hall — a brit is in a shul, a birthday is
              often at home, a corporate evening is at an office. The label
              names both, and the hint says the address is a legitimate answer. */}
          <Field label="שם האולם/מיקום" hint="אולם, גן אירועים, או פשוט הכתובת">
            <input
              className={base.input}
              value={form.venue}
              placeholder="לדוגמה: אולמי גן עדן, תל אביב"
              onChange={e => set("venue", e.target.value)}
            />
          </Field>
        </div>

        {/* ── Personal fields — adaptive by event type ── */}
        {/* A plain block wrapper, so the guided tour (124) has one element to
            light around whichever personal block this event type shows. */}
        <div data-tour="setup.people">

          {personal.kind === "wedding" && (
            <>
              <Divider label={personal.divider} />
              <Field label="בני הזוג" hint="לפי זה ייקראו שני הצדדים בכל המסכים">
                <div className={base.seg} role="group" aria-label="בני הזוג">
                  {COUPLE_TYPES.map(c => (
                    <button
                      key={c.value}
                      type="button"
                      aria-pressed={form.coupleType === c.value}
                      className={[base.segBtn, form.coupleType === c.value ? base.segActive : ""].filter(Boolean).join(" ")}
                      onClick={() => set("coupleType", c.value)}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </Field>
              {/* Bug class 7. This line used to read
                    ("{bride}" / "{groom}")
                  — a slash and two spaces between two quoted values, with no
                  strong character of its own. It happens to resolve correctly
                  while both sides are Hebrew, but a side named in Latin letters
                  or digits (a host may type anything here) flips the pair on
                  screen. "ו" is a strong Hebrew character and anchors the order
                  no matter what the host types. */}
              <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
                כל אורח ישויך לצד אחד — "{effectiveLabels.bride}" או "{effectiveLabels.groom}" — בכל המסכים.
              </p>
              <div className={base.grid2}>
                <Field label={coupleCfg.brideLabel}>
                  <input
                    className={base.input}
                    value={form.brideName}
                    placeholder="לדוגמה: נועה"
                    onChange={e => set("brideName", e.target.value)}
                  />
                </Field>
                <Field label={coupleCfg.groomLabel}>
                  <input
                    className={base.input}
                    value={form.groomName}
                    placeholder="לדוגמה: טל"
                    onChange={e => set("groomName", e.target.value)}
                  />
                </Field>
              </div>
            </>
          )}

          {(personal.kind === "bar" || personal.kind === "bat") && (
            <>
              <Divider label={personal.divider} />
              <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
                השם הזה יופיע בכותרת האירוע ובהזמנה שהאורחים יקבלו.
              </p>
              <div className={base.grid2}>
                <Field label={personal.label}>
                  <input
                    className={base.input}
                    value={form.celebrantName}
                    placeholder={personal.placeholder}
                    onChange={e => set("celebrantName", e.target.value)}
                  />
                </Field>
              </div>
            </>
          )}

          {personal.kind === "business" && (
            <>
              <Divider label={personal.divider} />
              <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
                אלה יופיעו בכותרת האירוע ובהזמנה שהמוזמנים יקבלו.
              </p>
              <div className={base.grid2}>
                <Field label="שם הארגון / חברה">
                  <input
                    className={base.input}
                    value={form.organizationName}
                    placeholder='לדוגמה: חברת אורן בע"מ'
                    onChange={e => set("organizationName", e.target.value)}
                  />
                </Field>
                <Field label="שם איש הקשר">
                  <input
                    className={base.input}
                    value={form.contactName}
                    placeholder="לדוגמה: יוסי כהן"
                    onChange={e => set("contactName", e.target.value)}
                  />
                </Field>
              </div>
            </>
          )}

          {personal.kind === "owner" && (
            <>
              <Divider label={personal.divider} />
              <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
                השם הזה יופיע בכותרת האירוע ובהזמנה שהאורחים יקבלו.
              </p>
              <div className={base.grid2}>
                <Field label={personal.label}>
                  <input
                    className={base.input}
                    value={form.ownerName}
                    placeholder={personal.placeholder}
                    onChange={e => set("ownerName", e.target.value)}
                  />
                </Field>
              </div>
            </>
          )}

          {/* ── Whose two families the sides are ──
              Gated on the event type rather than personal.kind, because "owner"
              covers a brit AND a birthday AND "אחר" — and only the first of those
              has parents to name. */}
          {PARENT_EVENT_TYPES.includes(form.type) && (
            <>
              <Divider label="ההורים" />
              <Field label="מי ההורים" hint="לפי זה ייקראו שני הצדדים בכל המסכים">
                <div className={base.seg} role="group" aria-label="מי ההורים">
                  {PARENT_TYPES.map(p => (
                    <button
                      key={p.value}
                      type="button"
                      aria-pressed={form.parentsType === p.value}
                      className={[base.segBtn, form.parentsType === p.value ? base.segActive : ""].filter(Boolean).join(" ")}
                      onClick={() => set("parentsType", p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </Field>
              {/* Bug class 7 again: the pair is joined by "או", a strong Hebrew
                  character, so the two side names keep their order on screen even
                  if a host has overridden one of them with Latin letters. */}
              <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
                כל אורח ישויך לצד אחד — "{effectiveLabels.bride}" או "{effectiveLabels.groom}" — בכל המסכים.
              </p>
            </>
          )}
        </div>

        {/* ── Custom side names — available for every event type ── */}
        {/* Folded (136 stage D, 31.10): optional, rarely changed, and it pushed
            the save button to 1,527px on a phone. Open when the host already
            named a side, so nothing they set is hidden. */}
        <details data-tour="setup.sides" className={styles.more}
                 open={!!(ev.sideLabels?.bride || ev.sideLabels?.groom) || undefined}>
          <summary>שמות הצדדים (לא חובה)</summary>
          {/* The example pair here carried the same bidi hazard as the wedding
              hint above — "צד הכלה" / "צד החתן" — and is now joined by "או". */}
          <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
            כל אורח שייך לאחד משני צדדים, וההושבה האוטומטית מושיבה את אורחי אותו צד יחד. כאן אפשר לקרוא לצדדים
            בשם שלכם — למשל "צד הכלה" או "צד החתן". השאירו ריק ונשתמש בשמות שמופיעים למטה.
          </p>
          <div className={base.grid2}>
            <Field label={<>צד ראשון <InfoTip text="כל אורח משויך לאחד משני צדדים, וההושבה האוטומטית מושיבה את אורחי אותו צד יחד. השאירו ריק לשימוש בברירת המחדל." /></>}>
              <input
                className={base.input}
                value={form.sideLabels.bride}
                placeholder={effectiveLabels.bride}
                onChange={e => setSideLabel("bride", e.target.value)}
              />
            </Field>
            <Field label="צד שני">
              <input
                className={base.input}
                value={form.sideLabels.groom}
                placeholder={effectiveLabels.groom}
                onChange={e => setSideLabel("groom", e.target.value)}
              />
            </Field>
          </div>
        </details>

        {/* On a phone this bar stays at the bottom of the screen while the form
            is in view (136 stage D, 1.11): the save sat at 1,286px, under the
            couple's names, and "שמרו בכפתור למטה" sent the host hunting.
            data-sticky-actions lifts the WhatsApp button above it. */}
        <div className={[base.formActions, styles.actionsBar].join(" ")} data-tour="setup.save" data-sticky-actions="" data-bottom-bar="phone">
          <button className={base.btnPrimary} onClick={saveAndNext}>
            שמרו והמשיכו ל{next.label} <Icon name="arrowLeft" size={15} />
          </button>
          <button className={base.btnSecondary} onClick={save}>
            {dirty ? "שמרו בלבד" : (saved && !notYet ? <>נשמר <Icon name="check" size={14} /></> : "שמרו פרטים")}
          </button>
          {saved && !dirty && !notYet && (
            <span className={styles.savedNote}>עודכן בהצלחה</span>
          )}
        </div>
      </div>

      {/* The links themselves are not here any more — they are what the GUESTS
          receive, and this screen is the host's own details. This is the
          pointer, so nobody who knew them by their old address is left
          hunting. */}
      <div className={base.card} data-tour="setup.links">
        <SectionLabel>הקישורים לאורחים</SectionLabel>
        <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
          ההזמנה, אישור ההגעה, אתר האירוע, המתנה, הטבלה השיתופית ועמדת הכניסה —
          כולם יושבים במסך אחד, עם שורה על מה שכל אחד עושה אצל האורח.
        </p>
        <button className={base.btnSecondary} type="button" onClick={() => go("share")}>
          לקישורים לאורחים <Icon name="arrowLeft" size={15} />
        </button>
      </div>

      {/* 195.7a — a guest or a table deleted by mistake: back from an earlier
          version, without calling anyone. Not on a brand-new event. */}
      {!isNew && (
        <div className={base.card} data-tour="setup.history">
          <SectionLabel>גרסאות קודמות</SectionLabel>
          <p className={[base.fieldHint, base.fieldHintSep].join(" ")}>
            מחקתם אורח, שולחן או הושבה בטעות? עותק של האירוע נשמר כל כמה שעות ולפני כל מחיקה גדולה — ואפשר להחזיר אותו.
          </p>
          <button className={base.btnSecondary} type="button" onClick={() => go("history")}>
            לגרסאות הקודמות <Icon name="arrowLeft" size={15} />
          </button>
        </div>
      )}

      {/* 195.7c — a second manager (the partner): invite, remove, or leave. */}
      {!isNew && <EventManagersCard activeEvent={ev} userId={userId} showToast={showToast} onLeft={onLeaveEvent} />}

      {/* No NextStep card here: "שמרו והמשיכו" in the form already goes on, and
          the second button to the same place sat 600px under it (audit 31.10). */}
    </div>
  );
}
