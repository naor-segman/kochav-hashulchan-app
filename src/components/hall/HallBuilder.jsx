import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapTable from "../floorplan/MapTable.jsx";
import Icon from "../ui/Icon.jsx";
import { glyphLabel } from "../../utils/glyphLabel.js";
import { nextTableNames } from "../../utils/tableNames.js";
import { uid } from "../../utils/uid.js";
import { TABLE_KINDS, trayKinds, tablesFor, tableToRemove, kindLabel } from "../../utils/hallKinds.js";
import { TABLE_SHAPES } from "../../data/constants.js";
import TableSheet from "./TableSheet.jsx";
import SeatStepper from "./SeatStepper.jsx";
import FixtureSheet from "./FixtureSheet.jsx";
import PreferencePicker from "./PreferencePicker.jsx";
import GroupPrefs from "./GroupPrefs.jsx";
import { preferenceText } from "../../utils/tablePreference.js";
import { aspectOf } from "../../utils/eventHelpers.js";
import HallMap from "./HallMap.jsx";
import HallDetect from "./HallDetect.jsx";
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
 */
/* What a quick build may make (192 T-02). The guess field said max 2000 as an
   attribute only: "99999" — one zero too many — built 8,334 tables in one tap,
   froze a phone for ten seconds, and nothing takes tables away in bulk. The
   guess is a whole number 1–2000; one build is at most 300 tables (2000
   guests at tables of 8 is 250). */
const GUESS_MAX = 2000;
const BUILD_MAX = 300;

export default function HallBuilder({ ev, patchEvent, showToast, confirm, removeTable, guestSeats }) {
  const [openId, setOpenId] = useState(null);
  const [openFixtureId, setOpenFixtureId] = useState(null);
  const [manual, setManual] = useState(false);
  const [pick, setPick]     = useState(TABLE_KINDS[0].key);
  const [guessSeats, setGuessSeats] = useState("100");
  const [other, setOther]   = useState(null);   // { shape, capacity } while adding a kind of its own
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

  const add = (kind, n = 1) => {
    const count = Math.max(0, Math.min(BUILD_MAX, Math.floor(n) || 0));
    if (count < 1) return;
    patchEvent(e => {
      const names = nextTableNames(e.tables, count);
      const rows = names.map(name => ({ id: uid(), name, capacity: kind.capacity, type: kind.type || "regular", shape: kind.shape }));
      return { ...e, tables: [...e.tables, ...rows] };
    });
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

  // ── 1. An empty hall ───────────────────────────────────────────────────────
  if (tables.length === 0 && !manual) {
    const kind = TABLE_KINDS.find(k => k.key === pick);
    const guessText = String(guessSeats).trim();
    const guessOk = /^\d+$/.test(guessText) && Number(guessText) >= 1 && Number(guessText) <= GUESS_MAX;
    const guessErr = guestSeats > 0 || guessText === "" || guessOk ? null : `מספר שלם בין 1 ל-${GUESS_MAX}`;
    const seats = guestSeats > 0 ? guestSeats : guessOk ? Number(guessText) : 0;
    const n = tablesFor(seats, kind.capacity);
    const tooMany = seats > 0 && n > BUILD_MAX;
    return (
      <div className={[base.card, styles.quick].join(" ")} data-tour="tables.quick">
        <h2 className={styles.quickTitle}>כמה שולחנות צריך?</h2>
        <p className={styles.quickLead}>בוחרים איזה שולחן יש באולם — ונבנה את האולם לפי הרשימה שלכם. אחר כך משנים כל שולחן כמו שרוצים.</p>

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
          onClick={() => { add(kind, n); showToast(`האולם מוכן — ${n} שולחנות ✓`); }}>
          בנו לי את האולם ←
        </button>
        <button type="button" className={styles.manual} onClick={() => setManual(true)}>אבנה בעצמי</button>
        {/* 158: the other way to start — the venue's own map. */}
        <HallDetect ev={ev} patchEvent={patchEvent} showToast={showToast} prominent />
      </div>
    );
  }

  // ── 2. The hall ────────────────────────────────────────────────────────────
  const short = guestSeats - capacity;
  const tray = trayKinds(tables);
  const open = tables.find(t => t.id === openId);
  // 187d — the hall's fixtures (dance floor, stage, an unnamed circle) open too.
  const openFixture = (ev.floorPlan?.elements || []).find(el => el.id === openFixtureId);
  // A waiting table put on the map (192 T-06) — the same write the sketch's
  // "click to place" makes.
  const placeTable = (id, x, y) => patchEvent(e => ({ ...e, floorPlan: { ...(e.floorPlan || {}),
    tablePositions: { ...(e.floorPlan?.tablePositions || {}), [id]: { x, y } } } }));
  const patchFixtures = (fn) => patchEvent(e => ({ ...e, floorPlan: { ...(e.floorPlan || {}), elements: fn(e.floorPlan?.elements || []) } }));
  // 158: once the venue's map gave the hall its proportions and at least one
  // table its place, the hall is drawn as that map — not as a grid.
  const positions = ev.floorPlan?.tablePositions || {};
  const asMap = aspectOf(ev.floorPlan?.aspect) !== null
    && tables.some(t => Number.isFinite(positions[t.id]?.x) && Number.isFinite(positions[t.id]?.y));

  return (
    <>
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
          <p className={styles.hallHint}>לחצו על שולחן כדי לשנות אותו, או לבחור מי הייתם רוצים שישב בו</p>
          <HallDetect ev={ev} patchEvent={patchEvent} showToast={showToast} />
        </div>
        {tables.length === 0 && <p className={styles.emptyHall}>האולם ריק — הוסיפו שולחנות מהמגש למטה.</p>}
        {asMap ? <HallMap ev={ev} seatedAt={seatedAt} onOpen={setOpenId} onOpenFixture={setOpenFixtureId} onPlace={placeTable} canExpand /> : (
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
      </div>

      {/* 160 — groups: who may fill whose seats, near or far from the stage. */}
      <GroupPrefs ev={ev} patchEvent={patchEvent} />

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
          onDelete={() => { patchFixtures(els => els.filter(el => el.id !== openFixture.id)); setOpenFixtureId(null); }}
          onClose={() => setOpenFixtureId(null)} />
      )}
    </>
  );
}
