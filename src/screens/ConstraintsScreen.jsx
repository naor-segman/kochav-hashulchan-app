import { useState, useRef, useEffect, useId } from "react";
import Icon from "../components/ui/Icon.jsx";
import { getSideLabel } from "../utils/eventHelpers.js";
import { buildStep, nextBuildStep, BUILD_STEP_COUNT } from "../data/eventAreas.js";
import { uid } from "../utils/uid.js";
import { constraintConflict } from "../logic/constraintConflicts.js";
import Banner from "../components/feedback/Banner.jsx";
import EmptyState from "../components/ui/EmptyState.jsx";
import Field from "../components/ui/Field.jsx";
import NextStep from "../components/ui/NextStep.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import SideDot from "../components/ui/SideDot.jsx";
import GroupPrefs from "../components/hall/GroupPrefs.jsx";
import { preferenceCount } from "../utils/groupPrefs.js";
import StatPill from "../components/ui/StatPill.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./ConstraintsScreen.module.css";

// ── Highlight the matched substring in a name ─────────────────────────────────
function HighlightMatch({ name, query }) {
  if (!query) return name;
  const lname  = name.toLowerCase();
  const lquery = query.toLowerCase();
  const idx    = lname.indexOf(lquery);
  if (idx === -1) return name;
  return (
    <>
      {name.slice(0, idx)}
      <mark className={styles.acMark}>{name.slice(idx, idx + query.length)}</mark>
      {name.slice(idx + query.length)}
    </>
  );
}

// ── Searchable guest picker ───────────────────────────────────────────────────
// value: guest ID (string) | ""
// onChange: called with guest ID string when a guest is selected, or "" to clear
function GuestAutocomplete({ id, guests, value, onChange, exclude, sideLabel, label, inputRef, errorId }) {
  const selectedGuest = guests.find(g => g.id === value) ?? null;
  const [query, setQuery]   = useState(selectedGuest?.name ?? "");
  const [open, setOpen]     = useState(false);
  const [hi, setHi]         = useState(-1);
  const containerRef        = useRef(null);
  const valueRef            = useRef(value);
  const listId              = useId();
  const optionId            = (i) => `${listId}-opt-${i}`;

  useEffect(() => { valueRef.current = value; }, [value]);

  // Read by the outside-click handler below, which must not be re-bound on
  // every parent render just because the parent hands down a fresh `guests`
  // array each time (`ev.guests.slice().sort(...)`).
  const guestsRef = useRef(guests);
  useEffect(() => { guestsRef.current = guests; }, [guests]);

  // Sync the display text when the SELECTION changes from outside (e.g. the
  // form is cleared after save).
  //
  // This used to depend on `guests` as well, and the parent passes
  // `ev.guests.slice().sort(...)` — a new array identity on EVERY render. So
  // any unrelated App re-render ran setQuery(""), and the host lost whatever
  // they were typing: a success toast expiring 3.2s after the previous
  // constraint was added wiped the half-typed name out from under the cursor.
  // The sync/quota/PWA-update toasts did it too. A sweep of every visible input
  // on twelve screens found these two fields were the only ones in the product
  // that lost their text.
  //
  // `guests` stays in the dependency list — the lookup genuinely needs it — but
  // the effect now only writes when `value` ITSELF changed, so a new array
  // identity alone can no longer touch the input.
  const syncedValue = useRef(value);
  useEffect(() => {
    if (syncedValue.current === value) return;
    syncedValue.current = value;
    const g = guests.find(g => g.id === value);
    setQuery(g ? g.name : "");
  }, [value, guests]);

  // Close and restore on an outside CLICK — not on mousedown. On a phone the
  // list opens in the page (the CSS below, 192 M-06), so closing it on
  // mousedown moved everything under it up before the click landed: a tap on
  // "הסירו" or "הוסיפו" under an open list hit whatever slid into its place
  // (pointerdown BUTTON, click DIV) and did nothing (192 r3). On click, the
  // target's own handler runs first (React listens at the root, below the
  // document), then the list closes.
  useEffect(() => {
    const handler = e => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
        setHi(-1);
        const g = guestsRef.current.find(g => g.id === valueRef.current);
        setQuery(g ? g.name : "");
      }
    };
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, []);

  const lquery  = query.toLowerCase();
  const matches = guests
    .filter(g => g.id !== exclude)
    .filter(g => !query || (g.name || '').toLowerCase().includes(lquery));
  // Ten at a time keeps the list usable; past ten it says how many more there
  // are, instead of a host with 15 "כהן"s never seeing the one they want
  // (WORKPLAN 111).
  const results = matches.slice(0, 10);
  const more    = matches.length - results.length;

  const select = (g) => {
    onChange(g.id);
    setQuery(g.name);
    setOpen(false);
    setHi(-1);
  };

  const handleChange = e => {
    const v = e.target.value;
    setQuery(v);
    setOpen(true);
    setHi(-1);
    if (!v) onChange("");
  };

  const handleKeyDown = e => {
    if (e.key === "Escape") { setOpen(false); setHi(-1); return; }
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter") { setOpen(true); setHi(0); }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi(h => Math.min(h + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi(h => Math.max(h - 1, 0));
    } else if (e.key === "Enter" && hi >= 0 && results[hi]) {
      e.preventDefault();
      select(results[hi]);
    }
  };

  const isSelected = !!value && !!selectedGuest;

  /* On a phone the suggestions open below the field, and the field sits in
     the lower half of the screen: with the keyboard up, all ten matches were
     under it and none could be seen (192 M-06). Bring the field to the top of
     the screen (under the sticky bar — scroll-margin on .acWrap), where the
     list has the rest of the screen to open into. A mouse user is not moved. */
  const liftOnPhone = () => {
    if (!window.matchMedia?.("(pointer: coarse)").matches) return;
    const el = containerRef.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => el.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" }));
  };

  return (
    <div ref={containerRef} className={styles.acWrap}>
      <div className={[styles.acInputWrap, isSelected ? styles.acInputSelected : ""].filter(Boolean).join(" ")}>
        {isSelected && <SideDot side={selectedGuest.side} />}
        {/* A combobox in the ARIA sense (AX3): the input owns the listbox
            through aria-controls and names the highlighted option through
            aria-activedescendant, so arrowing through the list is announced —
            before, a screen reader heard nothing move. */}
        <input
          className={[base.input, styles.acInput].join(" ")}
          value={query}
          placeholder="הקלידו שם לחיפוש..."
          autoComplete="off"
          onFocus={() => { setOpen(true); liftOnPhone(); }}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          id={id}
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open && results.length > 0}
          aria-controls={listId}
          aria-activedescendant={open && hi >= 0 && results[hi] ? optionId(hi) : undefined}
          ref={inputRef}
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
        />
        {query && (
          <button
            className={styles.acClear}
            onMouseDown={e => { e.preventDefault(); onChange(""); setQuery(""); setOpen(false); }}
            tabIndex={-1}
            aria-label="נקו בחירה"
          ><Icon name="close" size={13} /></button>
        )}
      </div>

      {/* Only options inside the listbox: "no results" and "N more" are
          status rows, and inside role=listbox they were read as options that
          could not be chosen. The listbox element stays mounted (empty when
          closed) so aria-controls always points at something.
          Options select on CLICK — a screen reader's activation and a
          keyboard-driven click send no mousedown, so the old mousedown-only
          handler ignored them. mousedown still preventDefaults, which keeps
          the focus in the input. */}
      <div
        className={open && (results.length > 0 || query) ? styles.acDropdown : undefined}
        hidden={!(open && (results.length > 0 || query))}
      >
        <div id={listId} role="listbox" aria-label={label}>
          {open && results.map((g, i) => (
            <div
              key={g.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === hi}
              className={[styles.acItem, i === hi ? styles.acItemHi : ""].filter(Boolean).join(" ")}
              onMouseDown={e => e.preventDefault()}
              onClick={() => select(g)}
              onMouseEnter={() => setHi(i)}
            >
              <SideDot side={g.side} />
              <span className={styles.acName}>
                <HighlightMatch name={g.name} query={query} />
              </span>
              <span className={styles.acMeta}>
                {sideLabel(g.side)}
                {g.group ? " · " + g.group : ""}
                {g.phone ? " · " + g.phone : ""}
              </span>
            </div>
          ))}
        </div>
        {open && results.length === 0 && query && (
          <div className={styles.acEmpty} role="status">אין תוצאות עבור &ldquo;{query}&rdquo;</div>
        )}
        {open && more > 0 && (
          <div className={[styles.acEmpty, styles.acMore].join(" ")}>
            {more === 1 ? "ועוד אחד" : `ועוד ${more}`} — הקלידו עוד אותיות כדי לצמצם
          </div>
        )}
      </div>
    </div>
  );
}

// ── Main screen ───────────────────────────────────────────────────────────────
// 195.4 (owner 22.12) — "אילוצים והעדפות": one screen for every wish about the
// seating, in two parts. העדפות — where each group sits (a table, who may
// fill its seats, near or far from the stage), moved here from under the hall;
// אילוצים — who must and who must not sit together. "תקרא לזה אילוצים
// והעדפות, לא אילוצים ובקשות".
export default function ConstraintsScreen({ activeEvent: ev, patchEvent, go, showToast }) {
  const { confirm, dialog }     = useConfirm();
  const [formA, setFormA]       = useState("");
  const [formB, setFormB]       = useState("");
  const [formType, setFormType] = useState("together");
  /* Why the last add was refused, and which picker it is about (136 stage D,
     as on the guests screen). These were four toasts — gone in three seconds,
     at the bottom of the screen, with neither picker marked. The line sits
     under the form row and goes as soon as either guest changes. */
  const [formErr, setFormErr]   = useState(null); // { field: "a"|"b"|"both", text }
  const refA = useRef(null);
  const refB = useRef(null);
  const pickA = v => { setFormA(v); setFormErr(null); };
  const pickB = v => { setFormB(v); setFormErr(null); };
  const refuse = (field, text) => {
    setFormErr({ field, text });
    (field === "b" ? refB : refA).current?.focus();
  };

  const sorted    = ev.guests.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'he'));
  const sideLabel = s => getSideLabel(ev, s);
  const gMap = Object.fromEntries(ev.guests.map(g => [g.id, g]));
  const nameOf = id => gMap[id]?.name || "אורח";

  /* Names the chain, so the host knows which rule to take out. */
  const conflictText = ({ apart, chain }, type) => {
    const named = type === "apart" ? apart : [...apart, formA, formB];
    const via = chain.slice(1, -1).filter(id => !named.includes(id)).map(nameOf);
    const viaText = via.length ? " דרך " + via.join(", ") : "";
    return type === "apart"
      ? `${nameOf(apart[0])} ו${nameOf(apart[1])} כבר חייבים לשבת יחד${viaText}, ולכן אי אפשר להפריד ביניהם. הסירו קודם את אחד מאילוצי "יחד".`
      : `אם ${nameOf(formA)} ו${nameOf(formB)} ישבו יחד, גם ${nameOf(apart[0])} ו${nameOf(apart[1])} יצטרכו לשבת יחד${viaText} — וביניהם יש אילוץ "בנפרד". הסירו אותו קודם.`;
  };

  /* Which guest a row means, when the list holds more than one of that name —
     the picker says it (side · group · phone), the list said only the name
     (192 SEAT-14). */
  const nameCount = new Map();
  for (const g of ev.guests) {
    const k = (g.name || "").trim();
    nameCount.set(k, (nameCount.get(k) || 0) + 1);
  }
  const who = (g) => (
    <span className={styles.cstWho}>
      {/* Dot and name are one box, so a wrapping row cannot leave the dot at
          the end of one line and the name at the start of the next (SEAT-17). */}
      <span className={styles.cstWhoName}>
        {/* The side in words for a screen reader and on hover (192 AV-11) —
            unless the line under a shared name already says it. */}
        <SideDot side={g.side} label={nameCount.get((g.name || "").trim()) > 1 ? undefined : sideLabel(g.side)} />
        <span className={styles.cstName}>{g.name}</span>
      </span>
      {nameCount.get((g.name || "").trim()) > 1 && (
        <span className={styles.cstMeta}>
          {[sideLabel(g.side), g.group, g.phone].filter(Boolean).join(" · ")}
        </span>
      )}
    </span>
  );

  const addConstraint = () => {
    if (!formA)           { refuse("a", "בחרו את האורח הראשון"); return; }
    if (!formB)           { refuse("b", "בחרו את האורח השני"); return; }
    if (formA === formB)  { refuse("b", "בחרו אורח אחר — זה אותו אורח פעמיים"); return; }
    const dup = ev.constraints.some(c =>
      c.type === formType &&
      ((c.guestA === formA && c.guestB === formB) || (c.guestA === formB && c.guestB === formA))
    );
    if (dup) { refuse("both", "האילוץ הזה כבר ברשימה"); return; }
    const contra = ev.constraints.some(c =>
      c.type !== formType &&
      ((c.guestA === formA && c.guestB === formB) || (c.guestA === formB && c.guestB === formA))
    );
    // Block contradictions (יחד + בנפרד for the same pair) instead of allowing a
    // guaranteed seating violation — the host must remove the opposite first.
    if (contra) { refuse("both", "לזוג הזה כבר יש אילוץ הפוך. הסירו אותו מהרשימה קודם, ואז הוסיפו את זה."); return; }
    // The same contradiction through a chain (192 SEAT-07): "יחד" is
    // transitive — the engine seats a chain of them at one table — so A–B and
    // B–C together, then A apart from C, is a rule no seating can keep.
    const clash = constraintConflict(ev.constraints, formType, formA, formB);
    if (clash) { refuse("both", conflictText(clash, formType)); return; }
    setFormErr(null);
    patchEvent(e => Object.assign({}, e, {
      constraints: e.constraints.concat([{ id: uid(), type: formType, guestA: formA, guestB: formB }])
    }));
    setFormA(""); setFormB("");
    showToast("האילוץ נוסף ✓");
  };

  const delConstraint = async (id, nameA, nameB, type) => {
    const label = type === "together"
      ? "להסיר את האילוץ \"יחד\" בין " + nameA + " ל" + nameB + "?"
      : "להסיר את האילוץ \"בנפרד\" בין " + nameA + " ל" + nameB + "?";
    if (!await confirm(label, { danger: true, confirmLabel: "הסירו" })) return;
    patchEvent(e => Object.assign({}, e, { constraints: e.constraints.filter(c => c.id !== id) }));
    // A refusal under the form ("כבר יש אילוץ הפוך") can be about the very
    // rule just removed — left on screen it would now be false (192 SEAT-14).
    setFormErr(null);
    showToast("האילוץ הוסר ✓");
  };

  const stale    = ev.constraints.filter(c => !gMap[c.guestA] || !gMap[c.guestB]);
  const together = ev.constraints.filter(c => c.type === "together" && gMap[c.guestA] && gMap[c.guestB]);
  const apart    = ev.constraints.filter(c => c.type === "apart"    && gMap[c.guestA] && gMap[c.guestB]);
  const previewReady = formA && formB && formA !== formB && gMap[formA] && gMap[formB];
  // The groups the preferences part works with — GroupPrefs counts the same.
  const groupCount = new Set(ev.guests.filter(g => g.rsvp !== "declined").map(g => (g.group || "").trim()).filter(Boolean)).size;

  return (
    <div className={base.page}>
      {dialog}
      <PageHeader
        title={buildStep("constraints").label}
        mark="constraints"
        sub="איפה כל קבוצה יושבת, ומי חייב לשבת עם מי — ההושבה האוטומטית מתחשבת בזה. מי שלא סימנתם, היא מסדרת לבד."
        aside={
          <div className={base.pills}>
            <StatPill n={preferenceCount(ev)} label="העדפות" />
            <StatPill n={ev.constraints.length} label="אילוצים" primary />
            <StatPill n={together.length} label="יחד"   color={together.length > 0 ? "var(--green)" : undefined} />
            <StatPill n={apart.length}    label="בנפרד" color={apart.length > 0 ? "var(--red)" : undefined} />
          </div>
        }
      />

      <div className={base.stepGuide}>
        <span className={base.stepBadge}>
          {`שלב ${buildStep("constraints").num} מתוך ${BUILD_STEP_COUNT} — ${buildStep("constraints").label}`}
        </span>
        <span className={base.stepText}>שלב אופציונלי. קודם העדפות — איפה כל קבוצה יושבת; אחר כך אילוצים — מי חייב לשבת יחד ומי לא. ואז ממשיכים להושבה. כל שינוי נשמר אוטומטית.</span>
      </div>

      {/* ── Part 1: preferences ── */}
      {groupCount > 0 ? <GroupPrefs ev={ev} patchEvent={patchEvent} /> : (
        <section className={[base.card, styles.part].join(" ")} data-tour="constraints.prefs" aria-labelledby="prefs-empty-title">
          <h2 id="prefs-empty-title" className={styles.partTitle}>העדפות — איפה כל קבוצה יושבת <span className={styles.optional}>(רשות)</span></h2>
          <p className={styles.partLead}>
            כאן בוחרים לכל קבוצה שולחן — המשפחה של אמא כאן, החברים ליד הבר. עוד אין קבוצות ברשימת האורחים: מסמנים לכל אורח קבוצה (משפחה, חברים מהצבא…) במסך האורחים, והן יופיעו כאן.
          </p>
          <button type="button" className={base.btnSecondary} onClick={() => go("guests")}>עברו לאורחים</button>
        </section>
      )}

      {/* ── Part 2: constraints ── */}
      <h2 className={styles.partHeading} id="constraints-part">אילוצים — מי עם מי <span className={styles.optional}>(רשות)</span></h2>

      {ev.guests.length < 2 && (
        <Banner variant="warn">
          יש להוסיף לפחות שני אורחים לפני הגדרת אילוצים.
          <button
            className={[base.btnSm, styles.bannerAction].join(" ")}
            onClick={() => go("guests")}
          >עברו לאורחים</button>
        </Banner>
      )}

      {stale.length > 0 && (
        <Banner variant="warn">
          {stale.length === 1 ? "אילוץ אחד מפנה" : (stale.length + " אילוצים מפנים")} לאורחים שנמחקו.
          <button
            className={[base.btnSm, base.btnDanger, styles.bannerAction].join(" ")}
            onClick={() => patchEvent(e => Object.assign({}, e, {
              constraints: e.constraints.filter(c => gMap[c.guestA] && gMap[c.guestB])
            }))}
          >
            נקו אוטומטית
          </button>
        </Banner>
      )}

      <div className={base.card}>
        <SectionLabel level={3}>הוספת אילוץ חדש</SectionLabel>

        <Field label="סוג האילוץ">
          <div data-tour="constraints.type" className={base.seg} role="group" aria-label="סוג האילוץ">
            <button
              type="button"
              aria-pressed={formType === "together"}
              className={[base.segBtn, formType === "together" ? base.segActive : ""].filter(Boolean).join(" ")}
              onClick={() => setFormType("together")}
            >
              <Icon name="together" /> חייבים לשבת יחד
            </button>
            <button
              type="button"
              aria-pressed={formType === "apart"}
              className={[base.segBtn, formType === "apart" ? base.segActive : ""].filter(Boolean).join(" ")}
              onClick={() => setFormType("apart")}
            >
              <Icon name="apart" /> לא יכולים לשבת יחד
            </button>
          </div>
        </Field>

        <p className={styles.typeHint}>
          {formType === "together"
            ? "האורחים שתבחרו יושבצו תמיד לאותו שולחן."
            : "האורחים שתבחרו לא יושבצו לאותו שולחן — יהיו בשולחנות שונים."}
        </p>

        <div data-tour="constraints.pick" className={styles.constraintFormRow}>
          <div className={styles.constraintFormField}>
            <Field label="אורח א׳">
              <GuestAutocomplete
                guests={sorted}
                value={formA}
                onChange={pickA}
                exclude={formB}
                sideLabel={sideLabel}
                label="אורח א׳"
                inputRef={refA}
                errorId={formErr && formErr.field !== "b" ? "cst-form-err" : undefined}
              />
            </Field>
          </div>
          <div className={styles.constraintVerb}>
            {formType === "together" ? "יחד עם" : "בנפרד מ-"}
          </div>
          <div className={styles.constraintFormField}>
            <Field label="אורח ב׳">
              <GuestAutocomplete
                guests={sorted}
                value={formB}
                onChange={pickB}
                exclude={formA}
                sideLabel={sideLabel}
                label="אורח ב׳"
                inputRef={refB}
                errorId={formErr && formErr.field !== "a" ? "cst-form-err" : undefined}
              />
            </Field>
          </div>
          <button
            className={base.btnPrimary}
            onClick={addConstraint}
          >
            הוסיפו
          </button>
        </div>
        {formErr && <p id="cst-form-err" role="alert" className={base.fieldError}>{formErr.text}</p>}

        {previewReady && (
          <div className={[
            styles.constraintPreview,
            formType === "together" ? styles.constraintPreviewTog : styles.constraintPreviewApart
          ].join(" ")}>
            <span className={styles.previewIcon}>
              <Icon name={formType === "together" ? "together" : "apart"} size={16} />
            </span>
            <div className={styles.previewContent}>
              <div className={styles.previewNames}>
                {gMap[formA].name}
                <span className={styles.previewVerb}>
                  {formType === "together" ? "יישב/ת יחד עם" : "לא יישב/ת עם"}
                </span>
                {gMap[formB].name}
              </div>
              <div className={styles.previewMeta}>
                {sideLabel(gMap[formA].side)} · {gMap[formA].group}
                {"  ·  "}
                {sideLabel(gMap[formB].side)} · {gMap[formB].group}
              </div>
              <div className={styles.previewOutcome}>
                {formType === "together"
                  ? "תוצאה: יושבצו לאותו שולחן — לחצו \"הוסיפו\" לאישור"
                  : "תוצאה: יושבצו לשולחנות שונים — לחצו \"הוסיפו\" לאישור"}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* One element around both lists, so the guided tour (124) lights the
          two of them — a key on each card lit only the first. */}
      {ev.constraints.length > 0 && (
        <div data-tour="constraints.list">
          {together.length > 0 && (
            <div className={base.card}>
              <SectionLabel level={3}><Icon name="together" /> חייבים לשבת יחד — {together.length}</SectionLabel>
              <div className={styles.cList}>
                {together.map(c => {
                  const ga = gMap[c.guestA], gb = gMap[c.guestB];
                  return (
                    <div key={c.id} className={styles.cRow}>
                      <div className={styles.cRowMain}>
                        {who(ga)}
                        <span className={styles.cstVerb}>יחד עם</span>
                        {who(gb)}
                      </div>
                      <button
                        type="button"
                        className={[base.btnSm, base.btnDanger].join(" ")}
                        onClick={() => delConstraint(c.id, ga.name, gb.name, c.type)}
                        aria-label={`הסירו: ${ga.name} יחד עם ${gb.name}`}
                      >
                        הסירו
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {apart.length > 0 && (
            <div className={base.card}>
              <SectionLabel level={3}><Icon name="apart" /> לא יכולים לשבת יחד — {apart.length}</SectionLabel>
              <div className={styles.cList}>
                {apart.map(c => {
                  const ga = gMap[c.guestA], gb = gMap[c.guestB];
                  return (
                    <div key={c.id} className={styles.cRow}>
                      <div className={styles.cRowMain}>
                        {who(ga)}
                        <span className={[styles.cstVerb, styles.cstVerbApart].join(" ")}>בנפרד מ-</span>
                        {who(gb)}
                      </div>
                      <button
                        type="button"
                        className={[base.btnSm, base.btnDanger].join(" ")}
                        onClick={() => delConstraint(c.id, ga.name, gb.name, c.type)}
                        aria-label={`הסירו: ${ga.name} בנפרד מ-${gb.name}`}
                      >
                        הסירו
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {ev.constraints.length === 0 && (
        <EmptyState mark="constraints" illustration="chair" title="אין אילוצים — וזה בסדר גמור"
          text="השלב הזה לא חובה. אם יש מי שחייבים לשבת יחד (כמו הורים עם ילדים קטנים), או מי שאסור שיישבו באותו שולחן — כאן אומרים את זה, לפני ההושבה." />
      )}

      <NextStep label={"המשיכו ל" + nextBuildStep("constraints").label} hint="שבצו את כל האורחים לשולחנות" onClick={() => go("seating")} />
    </div>
  );
}
