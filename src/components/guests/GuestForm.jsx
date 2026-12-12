import { useEffect, useRef, useState } from "react";
import InfoTip from "../ui/InfoTip.jsx";
import Field from "../ui/Field.jsx";
import Divider from "../ui/Divider.jsx";
import { MEAL_OPTIONS, MEAL_DEFAULT, GROUP_NAME_MAX } from "../../data/constants.js";
import {
  companionsForCount, setCompanionAt, companionSlots,
  missingCompanionSeats, COMPANION_NAME_HINT, RSVP_OPTIONS, phoneProblem,
} from "../../utils/guestForm.js";
import { revealBelowBars } from "./revealBelowBars.js";
import base from "../../styles/screenBase.module.css";
import styles from "./GuestForm.module.css";

/**
 * The guest form — one component for adding a guest (the card at the top of
 * the guests screen) and for editing one (opened right under the guest's own
 * row in the list).
 *
 * WHY TWO INSTANCES (192, G-01 / M-02 / AV-01). Editing used to load the row
 * into the ADD form at the top of the page and `window.scrollTo(0, 0)`: on a
 * phone, row #150 of a 220-row list is 18,000px down, the edit card landed
 * with its name field under the fold, keyboard focus stayed on the "עריכה"
 * button down in the list, and after saving the host was ~28 screens away
 * from where they had been. A half-typed new guest in the add form was also
 * thrown away the moment any row was edited, because both shared one state.
 * Now each form owns its own state: the add form keeps what it holds, and the
 * edit form opens where the host already is.
 *
 * Validation lives here; what a valid form MEANS (a new row, a patch to the
 * stored row, a cap check) is the screen's — `onSubmit` returns true when the
 * form was accepted.
 *
 * @param {"add"|"edit"} mode
 * @param {object} initial       the form's starting values (guestForm.js shape)
 * @param {string[]} groupOptions every group name the event knows, "אחר" last
 * @param {string} defaultGroup
 * @param {(side: string) => string} sideLabel
 * @param {(v: {form: object, group: string, newCustom: string|null}) => boolean} onSubmit
 * @param {() => void} [onCancel] edit mode
 * @param {() => void} [onDelete] edit mode: "מחקו את האורח" (the row's own
 *        delete button is not on a phone row — 192, G-02)
 * @param {boolean} [disabled]    the add button, at a plan cap
 * @param {string} [disabledTitle]
 * @param {{current: HTMLInputElement|null}} [nameRef] the screen focuses the add form's name field
 * @param {boolean} [focusOnMount] put the cursor in the name field (where the form
 *        sits on screen is the caller's: the screen scrolls the whole editor,
 *        heading included, into view)
 * @param {import("react").ReactNode} [notice] add mode: the line about the
 *        guest just added, drawn right above the name field the cursor goes
 *        back to — and brought on screen with it after each add
 */
export default function GuestForm({
  mode, initial, groupOptions, defaultGroup, sideLabel, onSubmit, onCancel, onDelete,
  disabled = false, disabledTitle, nameRef: outerNameRef, focusOnMount = false, notice = null,
}) {
  const editing = mode === "edit";
  const [form, setForm] = useState(initial);
  const [customGroupInput, setCustomGroupInput] = useState("");
  /* Where a refused save says why (136 stage D: "שגיאה ליד השדה"). Keyed by
     field; cleared as soon as the host edits that field. */
  const [errors, setErrors] = useState({});
  // The seat count as TYPED: emptying the box snapped it straight back to 1,
  // so selecting "1" and typing "3" made 13 (the RSVP form fixed the same).
  const [countText, setCountText] = useState(null);
  const innerNameRef = useRef(null);
  // One ref per companion box, so a refused save can put the cursor in the
  // empty one instead of leaving the host to hunt for it.
  const companionRefs = useRef([]);
  const groupInputRef = useRef(null);
  const phoneRef = useRef(null);
  const noticeRef = useRef(null);

  const setNameEl = (el) => {
    innerNameRef.current = el;
    if (outerNameRef) outerNameRef.current = el;
  };

  const setF = (k, v) => {
    setForm(p => Object.assign({}, p, { [k]: v }));
    setErrors(e => (e[k] ? Object.assign({}, e, { [k]: null }) : e));
  };

  /* Focus the field the error is about AND bring it, with its error line,
     to the middle of the screen. focus() alone does not scroll a field that
     counts as visible — and one sitting under the sticky bar counts: at 1280
     the field and its error were both behind the 107px header, at 390 half
     behind the 62px bar (review 6.10). */
  const focusField = (el) => {
    if (!el) return;
    el.focus({ preventScroll: true });
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
  };

  // The edit form opens under the row the host tapped: the cursor goes into
  // the name (AV-01: focus had stayed on the list button, 1,800px below the
  // form). Not scrolled from here: centring the NAME left the form's heading
  // and side buttons under the phone's sticky bars (192 regression) — the
  // screen brings the editor's top into view instead.
  useEffect(() => {
    if (focusOnMount) innerNameRef.current?.focus({ preventScroll: true });
    // Mount only: re-running on a re-render would yank the cursor back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resolveGroup = () => {
    if (form.group !== "אחר") return { group: form.group, newCustom: null };
    const name = customGroupInput.trim();
    if (!name) return { group: "אחר", newCustom: null };
    return { group: name, newCustom: name };
  };

  const save = () => {
    if (!form.name.trim()) {
      setErrors({ name: "כתבו את שם האורח — בלי שם אי אפשר לשמור" });
      focusField(innerNameRef.current);
      return;
    }
    // Said at the field, like the name (G-08: "abc" was saved and got a
    // WhatsApp button to nobody). Only a phone typed in THIS form: a guest
    // imported or shared with a partial number ("050-123") could not have
    // their answer changed until the phone was fixed (192 regression).
    const phoneTouched = !editing || String(form.phone ?? "").trim() !== String(initial.phone ?? "").trim();
    const badPhone = phoneTouched ? phoneProblem(form.phone) : null;
    if (badPhone) {
      setErrors({ phone: badPhone });
      focusField(phoneRef.current);
      return;
    }
    const { group, newCustom } = resolveGroup();
    if (form.group === "אחר" && !customGroupInput.trim()) {
      setErrors({ group: "תנו שם לקבוצה החדשה" });
      focusField(groupInputRef.current);
      return;
    }
    // Every extra seat needs a name (12.8). This form has an explicit save, so
    // it is the ONE place where the rule can be a real block without risking
    // anybody's typing — the shared table auto-saves and the RSVP form belongs
    // to a stranger, so both of those are handled differently and on purpose.
    // The message says what to type; it never says the host did something wrong.
    const unnamed = missingCompanionSeats(form.companions, form.count);
    if (unnamed.length) {
      setErrors({ companions: `חסר שם לאחד המקומות — ${COMPANION_NAME_HINT}.` });
      focusField(companionRefs.current[unnamed[0] - 1]);
      return;
    }
    setErrors({});
    if (!onSubmit({ form, group, newCustom })) return;
    if (editing) return;   // the screen closes the edit form
    // Ready for the next guest of the same family: side and group stay.
    const nextGroup = group !== "אחר" ? group : defaultGroup;
    setForm(p => Object.assign({}, initial, { side: p.side, group: nextGroup }));
    setCountText(null);
    setCustomGroupInput("");
    /* Back to the name for the next guest, with the line about the one just
       added right above it, both clear of the bars (192 r3, G-02). focus()
       alone scrolled only when the field was off screen, and centred it: the
       line, then ABOVE the whole form, was at -29..33 under the top bar on an
       iPhone after the "+" button and at -96..-15 at 320px on every path. */
    setTimeout(() => {
      const nameEl = innerNameRef.current;
      if (!nameEl) return;
      nameEl.focus({ preventScroll: true });
      revealBelowBars(noticeRef.current || nameEl, nameEl);
    }, 50);
  };

  /* The keyboard's action key saves from ANY field (G-18): it used to work in
     the name field only, so "return" after typing the phone or a companion's
     name did nothing and the host had to reach for the button. The phone
     keyboard is told what that key does (enterkeyhint): in the add form it
     adds this guest and starts the next one, in the edit form it saves. */
  const enterSaves = (e) => {
    if (e.key !== "Enter" || e.nativeEvent?.isComposing) return;
    e.preventDefault();
    save();
  };
  const enterKeyHint = editing ? "done" : "next";

  return (
    <div
      onKeyDown={editing ? (e => {
        // Escape cancels an edit (AV-01) — but not from inside an open
        // native control, which uses it to close itself.
        if (e.key === "Escape" && e.target.tagName !== "SELECT") { e.preventDefault(); onCancel?.(); }
      }) : undefined}
    >
      {/* Assignment first, name second — the owner's correction. Entering a
          family means picking the side and the group ONCE and then typing
          name after name; asking for the name first put the sticky choice
          after the thing that changes every time. */}
      {/* Not on a phone (192 r3, M-03): there the card's own heading is right
          above it and the side buttons say what they are; its 36px kept the
          add form's group choice off the first screen. "מי מגיע?" below goes
          the same way there — the name field's own label says it — because
          even without both the name field was under the fold (192 r3 verify). */}
      <div className={styles.assignDivider}>
        <Divider label="למי משייכים?" />
      </div>

      <div className={[base.grid2, styles.assignRow].join(" ")}>
        <Field label="מי הזמין אותם" hint="לפי זה נדע לשבת אותם באזור הנכון באולם">
          <div className={base.seg} role="group" aria-label="מי הזמין אותם">
            {["bride", "groom"].map(s => (
              <button
                key={s}
                type="button"
                aria-pressed={form.side === s}
                className={[
                  base.segBtn,
                  form.side === s ? (s === "bride" ? base.segBride : base.segGroom) : ""
                ].filter(Boolean).join(" ")}
                onClick={() => setF("side", s)}
              >
                {sideLabel(s)}
              </button>
            ))}
          </div>
        </Field>
        <Field label="קבוצה" hint="הסידור האוטומטי מושיב את אותה קבוצה יחד">
          <select
            className={base.select}
            value={form.group}
            onChange={e => { setF("group", e.target.value); setCustomGroupInput(""); }}
          >
            {groupOptions.map(g => <option key={g}>{g}</option>)}
          </select>
          {form.group === "אחר" && (
            <div className={styles.customGroupRow}>
              <input
                ref={groupInputRef}
                className={[base.input, errors.group ? base.inputError : ""].filter(Boolean).join(" ")}
                value={customGroupInput}
                placeholder="שם הקבוצה החדשה..."
                maxLength={GROUP_NAME_MAX}
                autoFocus
                aria-invalid={errors.group ? true : undefined}
                aria-describedby={errors.group ? `${mode}-err-group` : undefined}
                onChange={e => { setCustomGroupInput(e.target.value); setErrors(x => (x.group ? { ...x, group: null } : x)); }}
                enterKeyHint={enterKeyHint}
                onKeyDown={enterSaves}
              />
              {errors.group && <p id={`${mode}-err-group`} role="alert" className={base.fieldError}>{errors.group}</p>}
              <span className={styles.customGroupHint}>
                הקבוצה תישמר לאירוע הזה ותופיע בתפריט לכל אורח הבא.
              </span>
            </div>
          )}
        </Field>
      </div>

      <div className={styles.assignDivider}>
        <Divider label="מי מגיע?" />
      </div>

      {notice && <div ref={noticeRef}>{notice}</div>}

      <div className={base.grid2}>
        <Field label="שם מלא" required>
          <input
            ref={setNameEl}
            className={[base.input, errors.name ? base.inputError : ""].filter(Boolean).join(" ")}
            value={form.name}
            placeholder="שם ושם משפחה"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${mode}-err-name` : undefined}
            enterKeyHint={enterKeyHint}
            onChange={e => setF("name", e.target.value)}
            onKeyDown={enterSaves}
          />
          {errors.name && <p id={`${mode}-err-name`} role="alert" className={base.fieldError}>{errors.name}</p>}
        </Field>
        <Field label="טלפון" hint="לשליחת ההזמנה ואישור ההגעה בוואטסאפ">
          {/* As the RSVP form asks for it: a phone keyboard, written LTR. */}
          <input ref={phoneRef}
            className={[base.input, errors.phone ? base.inputError : ""].filter(Boolean).join(" ")}
            value={form.phone} placeholder="052-1234567"
            type="tel" inputMode="tel" dir="ltr" autoComplete="off"
            enterKeyHint={enterKeyHint} onKeyDown={enterSaves}
            aria-invalid={errors.phone ? true : undefined}
            aria-describedby={errors.phone ? `${mode}-err-phone` : undefined}
            onChange={e => setF("phone", e.target.value)} />
          {errors.phone && <p id={`${mode}-err-phone`} role="alert" className={base.fieldError}>{errors.phone}</p>}
        </Field>
        <Field label="כמה כיסאות לשמור" hint="האורח עצמו + כל מי שמגיע איתו">
          <input className={base.input} type="number" min="1" max="50"
            inputMode="numeric" enterKeyHint={enterKeyHint} onKeyDown={enterSaves}
            value={countText ?? (form.count || 1)}
            onChange={e => {
              // What is shown is what will be saved (review 6.10: "99" and
              // "0" stayed on screen while the form held 50 / the old count).
              // Empty is allowed while retyping and keeps the count (a
              // snap to 1 there collapsed the companion fields mid-edit).
              const t = e.target.value;
              const n = parseInt(t, 10);
              if (t === "") { setCountText(""); return; }
              const c = n >= 1 ? Math.min(50, n) : 1;
              setCountText(String(c));
              setF("count", c);
            }}
            onBlur={() => setCountText(null)} />
        </Field>
      </div>

      {companionSlots(form.count) > 0 && (
        <Field
          /* The owner's wording: the field has to say WHO these people are.
             "שמות המלווים" told a first-time host nothing. */
          /* Hebrew does not take a numeral in front of a singular this way:
             "מי 1 האנשים" is a plural sentence with the number one in it. */
          label={companionSlots(form.count) === 1
            ? `מי האדם שמצטרף ${form.name.trim() ? "ל" + form.name.trim() : "לרשומה הזו"}?`
            : `מי ${companionSlots(form.count)} האנשים שמצטרפים ${form.name.trim() ? "ל" + form.name.trim() : "לרשומה הזו"}?`}
          /* No longer "אפשר לדלג": a chair with no name cannot be seated on
             purpose and cannot be checked in as a person, so the hint now
             says what to type when the host does not know the name. */
          hint={`${COMPANION_NAME_HINT}. שם על כל כיסא הוא מה שמאפשר לשבת אותם נכון, ולדיילת בכניסה לזהות אותם.`}
          required
        >
          {/* One child for Field, always: it wraps several children in a
              group, so the error line appearing as a second child remounted
              the inputs and took the focus out of the empty seat. */}
          <div>
          <div className={styles.companionsGrid}>
            {companionsForCount(form.companions, form.count).map((val, i) => (
              <input
                key={i}
                ref={el => { companionRefs.current[i] = el; }}
                className={[base.input, errors.companions && !String(val || "").trim() ? base.inputError : ""].filter(Boolean).join(" ")}
                value={val}
                placeholder={`שם ${i + 1} — או ״בעל״ / ״חבר״`}
                aria-label={`שם המצטרף ${i + 1}`}
                aria-invalid={errors.companions && !String(val || "").trim() ? true : undefined}
                aria-describedby={errors.companions ? `${mode}-err-companions` : undefined}
                enterKeyHint={enterKeyHint}
                onKeyDown={enterSaves}
                /* One name at a time: setCompanionAt keeps every other
                   position exactly as it was. */
                onChange={e => setF("companions", setCompanionAt(form.companions, i, e.target.value))}
              />
            ))}
          </div>
          {errors.companions && <p id={`${mode}-err-companions`} role="alert" className={base.fieldError}>{errors.companions}</p>}
          </div>
        </Field>
      )}

      <Divider label="לא חובה" />

      <div className={base.grid2}>
        <Field label="הערה" hint="מה שחשוב לזכור עליהם">
          <input
            className={base.input}
            value={form.notes}
            placeholder="נגישות, אלרגיה, בקשה מיוחדת..."
            enterKeyHint={enterKeyHint}
            onKeyDown={enterSaves}
            onChange={e => setF("notes", e.target.value)}
          />
        </Field>
        <Field label={<>מתנה משוערת (₪) <InfoTip text="הערכה שלכם מראש, לא סכום שהתקבל. הסכום מכל האורחים מרכיב את 'ההכנסה הצפויה' במסך התקציב, כדי שתדעו איפה אתם עומדים מול העלויות. מה שיתקבל בפועל נרשם ביום האירוע במסך הצ׳ק אין." /></>}>
          <input
            className={base.input}
            type="number"
            min="0"
            step="50"
            inputMode="numeric"
            enterKeyHint={enterKeyHint}
            onKeyDown={enterSaves}
            value={form.estGift}
            placeholder="0"
            onChange={e => setF("estGift", e.target.value)}
          />
        </Field>
      </div>

      {/* Only when correcting an existing row. These two are ANSWERS the
          guest gave, not details the host knows while building the list —
          so they are not part of adding a guest, and they are visibly
          separated from the fields that are. */}
      {editing && (
        <>
          <Divider label="מה שהאורח מסר" />
          <p className={styles.answersNote}>
            אלה נקבעים מאישור ההגעה של האורח. שנו כאן רק כדי לתקן — למשל אם ענו לכם בטלפון.
          </p>
          <div className={base.grid2}>
            <Field label={<>אישור הגעה <InfoTip text="אורח שעונה דרך קישור אישור ההגעה מתעדכן כאן לבד. השדה הזה קיים כדי לתקן תשובה שקיבלתם בדרך אחרת." /></>}>
              <select className={base.select} value={form.rsvp || "pending"} onChange={e => setF("rsvp", e.target.value)}>
                {RSVP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>
            <Field label={<>מנה <InfoTip text="מנה מיוחדת שהאורח ביקש. הספירה למטה היא מה שמזמינים מהקייטרינג. נכון להיום השדה הזה ממולא כאן ידנית — טופס אישור ההגעה עדיין לא שואל עליו." /></>}>
              <select className={base.select} value={form.meal || MEAL_DEFAULT} onChange={e => setF("meal", e.target.value)}>
                {MEAL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>
          </div>
        </>
      )}

      <div className={base.formActions}>
        <button
          type="button"
          className={base.btnPrimary}
          onClick={save}
          disabled={!editing && disabled}
          title={!editing && disabled ? disabledTitle : undefined}
        >
          {editing ? "שמרו שינויים" : "+ הוסיפו אורח"}
        </button>
        {editing && <button type="button" className={base.btnSecondary} onClick={onCancel}>ביטול</button>}
        {/* A phone row has room for two buttons, so deleting lives here —
            behind the edit, with its own confirm (192, G-02). */}
        {editing && onDelete && (
          <button type="button" className={[base.btnSm, base.btnDanger, styles.deleteBtn].join(" ")} onClick={onDelete}>
            מחקו את האורח
          </button>
        )}
        {/* A keyboard's key, named for a keyboard — so not on a phone (M-23),
            where the action key already says what it does. */}
        {!editing && <span className={[base.fieldHint, styles.enterHint].join(" ")}>Enter בכל שדה = הוספה ומעבר לאורח הבא</span>}
      </div>
    </div>
  );
}
