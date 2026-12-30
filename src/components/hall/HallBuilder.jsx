import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapTable from "../floorplan/MapTable.jsx";
import Icon from "../ui/Icon.jsx";
import { glyphLabel } from "../../utils/glyphLabel.js";
import { nextTableNames } from "../../utils/tableNames.js";
import { uid } from "../../utils/uid.js";
import { TABLE_KINDS, trayKinds, tablesFor, tableToRemove, kindLabel } from "../../utils/hallKinds.js";
import { TABLE_SHAPES, VENUE_ELEMENTS, venueElement } from "../../data/constants.js";
import TableSheet from "./TableSheet.jsx";
import SeatStepper from "./SeatStepper.jsx";
import FixtureSheet from "./FixtureSheet.jsx";
import PreferencePicker from "./PreferencePicker.jsx";
import { preferenceText } from "../../utils/tablePreference.js";
import { aspectOf } from "../../utils/eventHelpers.js";
import { imageSizeOf } from "../../utils/sketchImage.js";
import { clampSize, SIZE_STEP } from "../floorplan/chipSize.js";
import HallMap from "./HallMap.jsx";
import HallDetect from "./HallDetect.jsx";
import HallSteps from "./HallSteps.jsx";
import { spreadTables } from "./spreadTables.js";
import { emptiestSpot } from "./mapDrag.js";
import sheet from "./TableSheet.module.css";
import base from "../../styles/screenBase.module.css";
import styles from "./HallBuilder.module.css";

/**
 * 159 — the tables screen as a hall (owner, 7.12: "יותר משחקי, שלב אחרי שלב,
 * פחות רשימתי"; 8.12: "שיוכלו לראות סקיצה שלמה של האולם שלהם עם כל השולחנות").
 *
 *   1. An empty hall asks one question — which table does the venue have —
 *      and builds the hall from the guest list in one tap.
 *   2. The hall: every table drawn, a meter that says whether everyone has a
 *      seat, and a tray where "+" / "−" add or take away a table of a kind.
 *   3. A tap on a table opens it: name, seats, shape, delete — and (stage B)
 *      who the host would prefer to seat there.
 *
 * The list view stays one tab away for whoever wants every field at once.
 *
 * 195.3 (owner 22.12) — the hall tab and the sketch tab were one job in two
 * places: both took the venue's map and ran the AI on it, and only the sketch
 * could move a table. They are one tab now, in the order it is done
 * (HallSteps): (1) the map — a photo of it, or none; (2) the tables — read
 * off the map by the AI, or chosen; (3) arranging them, and the stage, the
 * dance floor and the bar, on the same map. A sketch from before (a photo
 * with tables placed on it by hand) opens here as that map, the photo under it.
 */
/* What a quick build may make (192 T-02). The guess field said max 2000 as an
   attribute only: "99999" — one zero too many — built 8,334 tables in one tap,
   froze a phone for ten seconds, and nothing takes tables away in bulk. The
   guess is a whole number 1–2000; one build is at most 300 tables (2000
   guests at tables of 8 is 250). */
const GUESS_MAX = 2000;
const BUILD_MAX = 300;
/* 195 decision 7 (owner 29.12): a stage, a bar or a dance floor deleted from
   its sheet can be brought back — exactly as it was — for this long. */
export const FIXTURE_UNDO_MS = 6000;

export default function HallBuilder({ ev, patchEvent, showToast, confirm, removeTable, guestSeats }) {
  const [openId, setOpenId] = useState(null);
  const [openFixtureId, setOpenFixtureId] = useState(null);
  // The fixture just deleted, and where it stood in the list: { el, index }.
  const [undoFix, setUndoFix] = useState(null);
  const undoTimer = useRef(null);
  const undoBtnRef = useRef(null);
  const focusFixture = useRef(null);
  useEffect(() => () => clearTimeout(undoTimer.current), []);
  // The sheet's opener (the fixture) is gone with it, so focus goes to
  // "החזירו" rather than to <body>; once the offer ends, to the fixtures strip.
  useEffect(() => { if (undoFix) undoBtnRef.current?.focus(); }, [undoFix]);
  const [manual, setManual] = useState(false);
  const [pick, setPick]     = useState(TABLE_KINDS[0].key);
  const [guessSeats, setGuessSeats] = useState("100");
  const [other, setOther]   = useState(null);   // { shape, capacity } while adding a kind of its own
  // The venue's photo under the map: null = the default (on when the tables
  // were placed by hand, off when the map was read — the drawing IS the map).
  const [photoPref, setPhotoPref] = useState(null);
  // After "הוסיפו" the form is replaced by the "שולחן אחר" button again;
  // focus goes back to it instead of to <body> (192 AV-05).
  const otherBtnRef = useRef(null);
  const refocusOther = useRef(false);
  useEffect(() => {
    if (other === null && refocusOther.current) { refocusOther.current = false; otherBtnRef.current?.focus(); }
  }, [other]);

  const tables  = ev.tables || [];
  const lockedTables = ev.lockedTables || [];
  // Seats taken per table, counted ONCE per change of the guests or the
  // seating. It was a scan of every guest for every table, several times per
  // render — 150 tables × 600 guests on each tap of "+" in the table sheet,
  // which stuttered on a phone (owner 11.12, measured: ~170ms a tap at 4× CPU).
  const seatedMap = useMemo(() => {
    const m = new Map();
    for (const g of ev.guests || []) {
      const tid = ev.seating?.[g.id];
      if (tid) m.set(tid, (m.get(tid) || 0) + (g.count || 1));
    }
    return m;
  }, [ev.guests, ev.seating]);
  const seatedAt = useCallback((tid) => seatedMap.get(tid) || 0, [seatedMap]);
  const capacity = tables.reduce((s, t) => s + (t.capacity || 0), 0);

  const fp = ev.floorPlan || {};
  const image = fp.image || null;
  const positions = fp.tablePositions || {};
  // A sketch from before 158 has no proportions, and without them the hall
  // cannot be drawn as the map it is: read them off the photo, once (195.3).
  const patchRef = useRef(patchEvent);
  useEffect(() => { patchRef.current = patchEvent; });
  useEffect(() => {
    if (!image || aspectOf(fp.aspect) !== null) return undefined;
    let live = true;
    imageSizeOf(image).then(sz => {
      const a = sz ? aspectOf(sz.width / sz.height) : null;
      if (!live || a === null) return;
      patchRef.current(e => (e.floorPlan?.image === image && aspectOf(e.floorPlan?.aspect) === null)
        ? { ...e, floorPlan: { ...e.floorPlan, aspect: a } } : e);
    });
    return () => { live = false; };
  }, [image, fp.aspect]);

  const withTables = (e, kind, count) => {
    const names = nextTableNames(e.tables, count);
    const rows = names.map(name => ({ id: uid(), name, capacity: kind.capacity, type: kind.type || "regular", shape: kind.shape }));
    return { ...e, tables: [...e.tables, ...rows] };
  };
  const add = (kind, n = 1) => {
    const count = Math.max(0, Math.min(BUILD_MAX, Math.floor(n) || 0));
    if (count < 1) return;
    patchEvent(e => withTables(e, kind, count));
  };
  // Step 2 with a photo already up: the tables chosen wait in the tray under
  // the map, and the host puts each where the photo has it (195 decision 4,
  // owner 29.12 — they were spread over the photo in a grid, and every one
  // had to be dragged off a spot it never stood on).
  const build = (kind, n) => {
    const count = Math.max(0, Math.min(BUILD_MAX, Math.floor(n) || 0));
    if (count < 1) return;
    patchEvent(e => withTables(e, kind, count));
    showToast(image ? `${count} שולחנות מחכים מתחת למפה — מניחים כל אחד במקום שלו ✓` : `האולם מוכן — ${count} שולחנות ✓`);
  };
  // "פרסו את השולחנות על מפה" — a hall built in taps, with no photo to
  // follow, gets a starting grid (spreadTables).
  const spread = () => {
    const r = spreadTables(ev);
    if (!r.added) return;
    patchEvent(e => spreadTables(e).ev);
    showToast(r.added === 1 ? "שולחן אחד הונח במפה — גררו אותו למקום ✓"
      : !r.fits ? `${r.added} שולחנות הונחו במפה, וחלקם צפופים — גררו כל אחד למקום שלו`
      : `${r.added} שולחנות הונחו במפה — גררו כל אחד למקום שלו ✓`, !r.fits && r.added > 1 ? "warn" : undefined);
  };

  const takeAway = async (kind) => {
    const r = tableToRemove(kind, tables, seatedAt, lockedTables);
    if (!r) { showToast("השולחנות מהסוג הזה נעולים — אפשר לשחרר אותם במסך ההושבה", "err"); return; }
    const t = tables.find(x => x.id === r.id);
    // Only the venue's reserve is left of this kind: it was put aside on
    // purpose, so it does not go on a "−" without a word (192 T-07).
    // The count is said once: the ordinary question already names it, so
    // only the reserve's question adds it.
    const ask = r.seated > 0 || r.reserve;
    const back = "הם יחזרו לרשימת הממתינים להושבה.";
    if (ask && !await confirm(
      r.reserve
        ? `"${t.name}" הוא שולחן הרזרבה של האולם — להוריד אותו?` + (r.seated > 0 ? `\nיושבים בו ${r.seated} — ${back}` : "")
        : `ב"${t.name}" כבר יושבים ${r.seated}. להוריד אותו?\n${back}`,
      { danger: true, confirmLabel: "הורידו" },
    )) return;
    removeTable(r.id);
  };

  // ── Steps 1 and 2: the map, then the tables ───────────────────────────
  const emptyHall = (button) => {
    const kind = TABLE_KINDS.find(k => k.key === pick);
    const guessText = String(guessSeats).trim();
    const guessOk = /^\d+$/.test(guessText) && Number(guessText) >= 1 && Number(guessText) <= GUESS_MAX;
    const guessErr = guestSeats > 0 || guessText === "" || guessOk ? null : `מספר שלם בין 1 ל-${GUESS_MAX}`;
    const seats = guestSeats > 0 ? guestSeats : guessOk ? Number(guessText) : 0;
    const n = tablesFor(seats, kind.capacity);
    const tooMany = seats > 0 && n > BUILD_MAX;
    return (
      <>
      <HallSteps step={image ? 2 : 1} />
      <div className={[base.card, styles.quick].join(" ")} data-tour="tables.quick">
        {image ? (
          <>
            <h2 className={styles.quickTitle}>הצילום של המפה כאן — עכשיו השולחנות</h2>
            <div className={styles.photoRow}>
              <figure className={styles.photoFig}>
                <img className={styles.thumb} src={image} alt="הצילום של מפת האולם" />
                <figcaption className={styles.photoNote}>הצילום נשמר רק במכשיר הזה.</figcaption>
              </figure>
              <div className={styles.photoActions}>
                {button("stored")}
                {button("small", false, { note: false })}
              </div>
            </div>
          </>
        ) : (
          <>
            <h2 className={styles.quickTitle}>מתחילים מהמפה של האולם</h2>
            <p className={styles.quickLead}>קיבלתם מהאולם מפה או תוכנית? מעלים צילום שלה — ומשם השולחנות, ואז מסדרים אותם. אין מפה? בונים בלחיצה, כאן למטה.</p>
            {/* 158: the venue's own map — step 1, then the AI reads it (step 2). */}
            {button("prominent")}
          </>
        )}

        <div className={styles.or} role="presentation"><span>{image ? "או בוחרים כמה שולחנות" : "אין לכם מפה?"}</span></div>
        <h3 className={styles.quickSub}>כמה שולחנות צריך?</h3>
        <p className={styles.quickLead}>
          {image
            ? "בוחרים איזה שולחן יש באולם — והשולחנות יחכו מתחת למפה, ומשם מניחים כל אחד במקום שלו."
            : "בוחרים איזה שולחן יש באולם — ונבנה את האולם לפי הרשימה שלכם. אחר כך משנים כל שולחן כמו שרוצים."}
        </p>

        {guestSeats > 0 ? (
          <div className={styles.bigNum}><b>{guestSeats}</b><span>מקומות ברשימה שלכם (בלי מי שסירב)</span></div>
        ) : (
          <label className={styles.guess}>
            <span>כמה אורחים בערך? הרשימה עוד ריקה</span>
            <input className={base.input} type="number" inputMode="numeric" min="1" max={GUESS_MAX} step="1" value={guessSeats}
              aria-invalid={guessErr ? true : undefined}
              aria-describedby={guessErr ? "hall-guess-err" : undefined}
              onChange={e => setGuessSeats(e.target.value)} />
          </label>
        )}

        {guessErr && <p id="hall-guess-err" role="alert" className={[base.fieldError, styles.guessErr].join(" ")}>{guessErr}</p>}

        <p className={styles.q}>איזה שולחן יש באולם?</p>
        <div className={styles.kinds} role="group" aria-label="סוג השולחן">
          {TABLE_KINDS.map(k => (
            <button key={k.key} type="button" aria-pressed={pick === k.key}
              className={[styles.kind, pick === k.key ? styles.kindOn : ""].filter(Boolean).join(" ")}
              onClick={() => setPick(k.key)}>
              <MapTable shape={k.shape} capacity={k.capacity} size={58} showCount={false} />
              <b>{k.label}</b>
              <small>{k.note}</small>
            </button>
          ))}
        </div>

        {tooMany ? (
          <p className={styles.tooMany} role="status">
            {`זה ${n} שולחנות — יותר ממה שנבנה בבת אחת (${BUILD_MAX}). בחרו שולחן גדול יותר, או "אבנה בעצמי".`}
          </p>
        ) : seats > 0 && (
          <p className={styles.result} role="status">
            {n === 1 ? "שולחן אחד" : `${n} שולחנות`} {kind.label} = {n * kind.capacity} מקומות.
            {" "}{n * kind.capacity - seats > 0 ? `יש מקום לכולם, ועוד ${n * kind.capacity - seats} פנויים.` : "בדיוק לכולם."}
          </p>
        )}

        <button type="button" className={[base.btnPrimary, styles.build].join(" ")} disabled={seats < 1 || tooMany}
          onClick={() => build(kind, n)}>
          {image ? "הכינו את השולחנות ←" : "בנו לי את האולם ←"}
        </button>
        <button type="button" className={styles.manual} onClick={() => setManual(true)}>אבנה בעצמי</button>
      </div>
      </>
    );
  };

  // ── 2. The hall ────────────────────────────────────────────────────────────
  const short = guestSeats - capacity;
  const tray = trayKinds(tables);
  const open = tables.find(t => t.id === openId);
  // 187d — the hall's fixtures (dance floor, stage, an unnamed circle) open too.
  const openFixture = (ev.floorPlan?.elements || []).find(el => el.id === openFixtureId);
  const patchPositions = (fn) => patchEvent(e => ({ ...e, floorPlan: { ...(e.floorPlan || {}),
    tablePositions: fn(e.floorPlan?.tablePositions || {}) } }));
  // A waiting table put on the map (192 T-06), or a table moved on it
  // (195.3): its place changes, its size and angle stay.
  const placeTable = (id, x, y) => patchPositions(tp => ({ ...tp, [id]: { ...(tp[id] || {}), x, y } }));
  const patchFixtures = (fn) => patchEvent(e => ({ ...e, floorPlan: { ...(e.floorPlan || {}), elements: fn(e.floorPlan?.elements || []) } }));
  const moveFixture = (id, x, y) => patchFixtures(els => els.map(el => el.id === id ? { ...el, x, y } : el));
  const deleteFixture = (el) => {
    const index = (ev.floorPlan?.elements || []).findIndex(x => x.id === el.id);
    patchFixtures(els => els.filter(x => x.id !== el.id));
    setOpenFixtureId(null);
    clearTimeout(undoTimer.current);
    setUndoFix({ el, index });
    undoTimer.current = setTimeout(() => {
      const mine = document.activeElement === undoBtnRef.current;
      setUndoFix(null);
      if (mine) document.querySelector("[data-tour='tables.fixtures'] button")?.focus();
    }, FIXTURE_UNDO_MS);
  };
  // Back in its place in the list, with every field it had — where it stood,
  // its size and angle, its name.
  const restoreFixture = () => {
    if (!undoFix) return;
    const { el, index } = undoFix;
    clearTimeout(undoTimer.current);
    setUndoFix(null);
    focusFixture.current = el.id;
    patchFixtures(els => (els.some(x => x.id === el.id) ? els
      : [...els.slice(0, Math.max(0, index)), el, ...els.slice(Math.max(0, index))]));
  };
  useEffect(() => {
    const id = focusFixture.current;
    if (!id) return;
    const node = document.querySelector(`[data-fixture-id="${CSS.escape(id)}"]`);
    if (node) { focusFixture.current = null; node.focus(); }
  });
  // 158: once the venue's map gave the hall its proportions, the hall is
  // drawn as that map — not as a grid. It stays one with no table on it yet
  // (195 decision 4: a photo's tables start in the tray), or with every table
  // taken off it again.
  const placed = (id) => Number.isFinite(positions[id]?.x) && Number.isFinite(positions[id]?.y);
  const asMap = aspectOf(fp.aspect) !== null;
  // Read off the venue's map (the detection measures every table's length) —
  // or placed by hand, on a photo or on none.
  const measured = tables.some(t => placed(t.id) && Number.isFinite(positions[t.id]?.len) && positions[t.id].len > 0);
  const photoOn = !!image && (photoPref ?? !measured);
  // − / + on every table on the map at once (157) — a map photographed from
  // far away needs all of them smaller, not one.
  const resizeAll = (step) => patchPositions(tp => Object.fromEntries(Object.entries(tp).map(([id, p]) =>
    [id, p && typeof p === "object" && placed(id) ? { ...p, size: clampSize((p.size ?? 1) + step) } : p])));
  const resizeOne = (id, step) => patchPositions(tp => (tp[id] ? { ...tp, [id]: { ...tp[id], size: clampSize((tp[id].size ?? 1) + step) } } : tp));
  const unplace = (id) => patchPositions(tp => { const next = { ...tp }; delete next[id]; return next; });
  // A stage, a dance floor, a bar… where the room has the most space; then
  // the host drags it into place.
  const addFixture = (kind) => {
    const at = emptiestSpot([
      ...tables.filter(t => placed(t.id)).map(t => positions[t.id]),
      ...(fp.elements || []).filter(el => Number.isFinite(el.x) && Number.isFinite(el.y)),
    ], aspectOf(fp.aspect) ?? 1.5);
    patchFixtures(els => [...els, { id: uid(), kind, x: at.x, y: at.y }]);
    showToast(`"${venueElement(kind)?.label || "אחר"}" במפה — גררו למקום הנכון ✓`);
  };

  const builtHall = (button) => (
    <>
      <HallSteps step={3} />
      <div className={styles.meter} data-tour="tables.meter" role="status">
        <div className={styles.meterRow}>
          <b>{guestSeats > 0 ? `${capacity} מקומות ל-${guestSeats} אורחים` : `${capacity} מקומות באולם`}</b>
          {guestSeats > 0 && (short > 0
            ? <span className={styles.short}>חסרים {short} מקומות</span>
            : <span className={styles.ok}>יש מקום לכולם ✓</span>)}
        </div>
        {guestSeats > 0 && (
          <div className={styles.bar} aria-hidden="true">
            <i className={short > 0 ? styles.barShort : styles.barOk} style={{ width: `${Math.min(100, (capacity / guestSeats) * 100)}%` }} />
          </div>
        )}
      </div>

      <div className={styles.hall} data-tour="tables.hall">
        <div className={styles.hallTop}>
          <p className={styles.hallHint}>
            {asMap
              ? "לחצו על שולחן כדי לשנות אותו. גוררים אותו כדי להזיז — בטלפון לוחצים עליו רגע ואז גוררים."
              : "לחצו על שולחן כדי לשנות אותו, או לבחור מי הייתם רוצים שישב בו"}
          </p>
          <div className={styles.hallTools}>
            {image && !measured && button("stored", true, { note: false })}
            {button("small")}
          </div>
        </div>
        {tables.length === 0 && <p className={styles.emptyHall}>האולם ריק — הוסיפו שולחנות מהמגש למטה.</p>}
        {asMap && (
          <div className={styles.mapTools} role="group" aria-label="כלי המפה">
            {image && (
              <button type="button" className={styles.tool} aria-pressed={photoOn} onClick={() => setPhotoPref(!photoOn)}>
                <Icon name="building" size={15} />הצילום מתחת למפה
              </button>
            )}
            <span className={styles.sizeGroup} role="group" aria-label="גודל כל השולחנות">
              <span className={styles.sizeLabel}>גודל השולחנות</span>
              <button type="button" className={styles.tool} onClick={() => resizeAll(-SIZE_STEP)} aria-label="הקטינו את כל השולחנות">−</button>
              <button type="button" className={styles.tool} onClick={() => resizeAll(SIZE_STEP)} aria-label="הגדילו את כל השולחנות">+</button>
            </span>
          </div>
        )}
        {asMap ? (
          <HallMap ev={ev} seatedAt={seatedAt} onOpen={setOpenId} onOpenFixture={setOpenFixtureId} onPlace={placeTable}
            onMove={placeTable} onMoveFixture={moveFixture} photo={photoOn ? image : null} canExpand />
        ) : (
        <div className={styles.floor}>
          {tables.map((t, i) => (
            <button key={t.id} type="button" className={styles.table}
              aria-label={`${t.name}, ${seatedAt(t.id)} מתוך ${t.capacity} — לחצו לעריכה`}
              onClick={() => setOpenId(t.id)}>
              <MapTable shape={t.shape} capacity={t.capacity} taken={seatedAt(t.id)} label={glyphLabel(t.name, i)} size={74} />
              {t.name !== `שולחן ${glyphLabel(t.name, i)}` && <span className={styles.tableName}>{t.name}</span>}
              {preferenceText(t, ev) && <span className={styles.prefer} title="העדפה להושבה">{preferenceText(t, ev)}</span>}
            </button>
          ))}
        </div>
        )}
        {/* Step 3 for a hall built in taps: it becomes a map when the host
            asks — places change who sits near whom, so never silently. A hall
            with a photo is a map already (its proportions are the photo's). */}
        {!asMap && !image && tables.length > 0 && (
          <div className={styles.spread} data-tour="tables.spread">
            <p className={styles.spreadText}>
              <b>רוצים שהמפה תיראה כמו האולם?</b>
              {" פורסים את השולחנות על מפה, ומזיזים כל אחד למקום שלו — וגם במה, רחבה ובר."}
            </p>
            <button type="button" className={base.btnSecondary} onClick={spread}>פרסו את השולחנות על מפה</button>
          </div>
        )}
      </div>

      {/* 195.3 — the sketch's fixtures, on the one map. */}
      {asMap && (
        <div className={styles.fixtures} data-tour="tables.fixtures">
          <p className={styles.trayTitle}>מה עוד יש באולם? לוחצים — והוא מופיע במפה, ומשם גוררים אותו למקום</p>
          <div className={styles.fixtureChips}>
            {VENUE_ELEMENTS.map(k => (
              <button key={k.value} type="button" className={styles.fixtureChip} onClick={() => addFixture(k.value)}>
                <Icon name={k.icon} size={15} />{k.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 160's groups — which table, who may fill whose seats, near or far —
          are on "אילוצים והעדפות" now (195.4). */}

      <div className={styles.tray} data-tour="tables.tray">
        <p className={styles.trayTitle}>מוסיפים ומורידים — האולם מתעדכן מיד</p>
        <div className={styles.trayKinds}>
          {tray.map(k => (
            <div key={k.key} className={styles.trayKind}>
              <MapTable shape={k.shape} capacity={k.capacity} size={40} showCount={false} />
              <b>{kindLabel(k)}</b>
              <div className={styles.stepper}>
                <button type="button" aria-label={`הורידו ${kindLabel(k)}`} disabled={k.ids.length === 0} onClick={() => takeAway(k)}>−</button>
                <span aria-live="polite">{k.ids.length}</span>
                <button type="button" className={styles.plus} aria-label={`הוסיפו ${kindLabel(k)}`} onClick={() => add(k)}>+</button>
              </div>
            </div>
          ))}
          {other ? (
            <div className={[styles.trayKind, styles.otherKind].join(" ")}>
              {/* Focus goes into the form that replaced the button pressed
                  (192 AV-05) — it fell to <body>. */}
              <select className={base.select} aria-label="צורה" value={other.shape} autoFocus onChange={e => setOther(o => ({ ...o, shape: e.target.value }))}>
                {TABLE_SHAPES.map(sh => <option key={sh.value} value={sh.value}>{sh.label}</option>)}
              </select>
              <SeatStepper size="sm" value={other.capacity} label="מקומות בשולחן החדש"
                onChange={n => setOther(o => ({ ...o, capacity: n }))} />
              <button type="button" className={[base.btnSm, styles.otherAdd].join(" ")} onClick={() => { add({ ...other, type: other.shape === "rect" ? "knight" : "regular" }); setOther(null); refocusOther.current = true; }}>הוסיפו</button>
            </div>
          ) : (
            <button type="button" ref={otherBtnRef} className={[styles.trayKind, styles.addOther].join(" ")} onClick={() => setOther({ shape: "round", capacity: 10 })}>
              <Icon name="plus" size={18} /><b>שולחן אחר</b><small>צורה וגודל משלכם</small>
            </button>
          )}
        </div>
      </div>

      {open && (
        <TableSheet
          key={open.id}
          table={open}
          index={tables.indexOf(open)}
          ev={ev}
          seated={seatedAt(open.id)}
          patchEvent={patchEvent}
          onDelete={async () => {
            const s = seatedAt(open.id);
            if (!await confirm(s > 0
              ? `למחוק את "${open.name}"?\nיושבים בו ${s} — הם יחזרו לרשימת הממתינים להושבה.`
              : `למחוק את "${open.name}"?`, { danger: true, confirmLabel: "מחקו שולחן" })) return;
            removeTable(open.id);
            setOpenId(null);
          }}
          onClose={() => setOpenId(null)}
        >
          {/* 195.3 — its place on the map, from the sheet too: the sketch's
              resize corner and its ✕ ("off the map", the table stays). */}
          {asMap && placed(open.id) && (
            <div className={styles.onMap}>
              <p className={sheet.label}>במפה</p>
              <div className={styles.onMapRow}>
                <span className={styles.sizeGroup} role="group" aria-label="גודל השולחן במפה">
                  <span className={styles.sizeLabel}>גודל</span>
                  <button type="button" className={styles.tool} onClick={() => resizeOne(open.id, -SIZE_STEP)} aria-label="הקטינו את השולחן במפה">−</button>
                  <button type="button" className={styles.tool} onClick={() => resizeOne(open.id, SIZE_STEP)} aria-label="הגדילו את השולחן במפה">+</button>
                </span>
                <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => {
                  unplace(open.id); setOpenId(null);
                  showToast(`"${open.name}" חזר לשולחנות שמחכים מתחת למפה`);
                }}>
                  הורידו מהמפה
                </button>
              </div>
            </div>
          )}
          <PreferencePicker table={open} ev={ev} onChange={(prefer) => patchEvent(e => ({
            ...e,
            tables: e.tables.map(t => {
              if (t.id !== open.id) return t;
              const rest = { ...t };
              delete rest.prefer;
              return prefer ? { ...rest, prefer } : rest;
            }),
          }))} />
        </TableSheet>
      )}
      {openFixture && (
        <FixtureSheet key={openFixture.id} el={openFixture}
          onChange={patch => patchFixtures(els => els.map(el => el.id === openFixture.id ? { ...el, ...patch } : el))}
          onDelete={() => deleteFixture(openFixture)}
          onClose={() => setOpenFixtureId(null)} />
      )}
      <div role="status" aria-live="polite">
        {undoFix && (
          <div className={styles.undoBar}>
            <span>{`מחקנו את "${undoFix.el.label || venueElement(undoFix.el.kind)?.label || "אחר"}" מהמפה`}</span>
            <button type="button" ref={undoBtnRef} className={styles.undoBtn} onClick={restoreFixture}>החזירו</button>
          </div>
        )}
      </div>
    </>
  );

  // The hall's one map reader (HallDetect): its reading and its confirm
  // screen outlive the step the hall is on (195.3).
  return (
    <HallDetect ev={ev} patchEvent={patchEvent} showToast={showToast}>
      {({ button }) => (tables.length === 0 && !manual ? emptyHall(button) : builtHall(button))}
    </HallDetect>
  );
}
