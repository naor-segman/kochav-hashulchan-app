import { useRef, useState } from "react";
import Icon from "../components/ui/Icon.jsx";
import { TABLE_TYPES, TABLE_SHAPES, DEFAULT_TABLE_SHAPE } from "../data/constants.js";
import { uid } from "../utils/uid.js";
import { seatingTotals } from "../utils/eventHelpers.js";
import Banner from "../components/feedback/Banner.jsx";
import EmptyState from "../components/ui/EmptyState.jsx";
import Logo from "../components/brand/Logo.jsx";
import Field from "../components/ui/Field.jsx";
import InfoTip from "../components/ui/InfoTip.jsx";
import FloorPlanEditor from "../components/floorplan/FloorPlanEditor.jsx";
import HallBuilder from "../components/hall/HallBuilder.jsx";
import NextStep from "../components/ui/NextStep.jsx";
import { buildStep, nextBuildStep, BUILD_STEP_COUNT } from "../data/eventAreas.js";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import StatPill from "../components/ui/StatPill.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import TableGlyph from "../components/ui/TableGlyph.jsx";
import TypeTag from "../components/ui/TypeTag.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./TableBuilderScreen.module.css";
import { nextTableNames } from "../utils/tableNames.js";
import { tablesInOrder, isReserve } from "../utils/tableOrder.js";

// 159: the hall first — the tables drawn, built in a tap, opened by a tap.
// The list stays for whoever wants every field at once; the sketch is still
// the optional third.
const TABS = [
  { id: "hall",      label: "האולם",          icon: "chair" },
  { id: "list",      label: "רשימת שולחנות", icon: "hexagon" },
  { id: "floorplan", label: "סקיצת אולם (רשות)", icon: "building" },
];

// The inputs' own min/max, enforced: the HTML attributes only colour the field.
const BATCH_MAX_COUNT    = 200;
const BATCH_MAX_CAPACITY = 100;

export default function TableBuilderScreen({ activeEvent: ev, patchEvent, go, showToast }) {
  // Position in the build order, from src/data/eventAreas.js — never a literal.
  const step = buildStep("tables");
  const next = nextBuildStep("tables");

  const { confirm, prompt, dialog } = useConfirm();
  const [tab,     setTab]     = useState("hall");
  const [batch,   setBatch]   = useState({ prefix: "", capacity: "10", count: "1", type: "regular", shape: DEFAULT_TABLE_SHAPE });
  const [editId,  setEditId]  = useState(null);
  const [editVals,setEditVals]= useState({});
  /* Where a refused add or edit says why (136 stage D, as on the guests
     screen). These were toasts: red at the bottom of the screen over the table
     list, gone in three seconds, with the field that needed fixing not marked
     at all (audit 31.10, measured at 390 with capacity 0). Keyed by field and
     cleared as soon as that field changes. */
  const [batchErr, setBatchErr] = useState({});
  const [editErr,  setEditErr]  = useState({});
  const capRef  = useRef(null);
  const cntRef  = useRef(null);
  const editNameRef = useRef(null);
  const editCapRef  = useRef(null);
  const setBatchF = (k, v) => {
    setBatch(p => Object.assign({}, p, { [k]: v }));
    setBatchErr(e => (e[k] ? Object.assign({}, e, { [k]: null }) : e));
  };
  const setEditF = (k, v) => {
    setEditVals(p => Object.assign({}, p, { [k]: v }));
    setEditErr(e => (e[k] ? Object.assign({}, e, { [k]: null }) : e));
  };

  // Table types = the standard set + any custom types the user created for this
  // event, plus an "add custom" sentinel that prompts for a new one.
  const customTypes  = ev.customTableTypes || [];
  const LEGACY_TYPE_LABELS = { head: "שולחן ראשי" };
  const knownTypeValues = new Set([...TABLE_TYPES.map(s => s.value), ...customTypes]);
  // Any type already stored on a table but missing from the standard+custom sets
  // (a legacy "head", or a custom type not in the registry) still needs an
  // option, or the controlled <select> renders blank for that table.
  const inUseExtraTypes = Array.from(new Set(ev.tables.map(t => t.type).filter(Boolean)))
    .filter(t => !knownTypeValues.has(t));
  const typeOptions  = [
    ...TABLE_TYPES,
    ...customTypes
      .filter(t => !TABLE_TYPES.some(s => s.value === t))
      .map(t => ({ value: t, label: t })),
    ...inUseExtraTypes.map(t => ({ value: t, label: LEGACY_TYPE_LABELS[t] || t })),
  ];
  const chooseType = async (value, apply) => {
    if (value === "__add__") {
      const name = (await prompt("שם סוג השולחן המותאם (למשל: שולחן ילדים)", {
        placeholder: "שם הסוג",
        confirmLabel: "צרו סוג",
      }) || "").trim();
      if (!name) return;
      if (!TABLE_TYPES.some(s => s.value === name) && !customTypes.includes(name)) {
        patchEvent(e => Object.assign({}, e, {
          customTableTypes: [...(e.customTableTypes || []), name],
        }));
      }
      apply(name);
    } else {
      apply(value);
    }
  };

  const totalCap       = ev.tables.reduce((s, t) => s + t.capacity, 0);
  // Declined guests need no chair. Summing them here said "חסרים 20 מקומות"
  // for an event the seating screen called 8 short (browser audit 28.9).
  const totalGuestSeats = seatingTotals(ev.guests, ev.seating).totalSeats;
  const gap            = totalCap - totalGuestSeats;
  // The preview used to clamp what it read to at least 1, so an empty or 0
  // capacity previewed "(1 מקומות)" for a batch the add button then refused —
  // and nothing capped the count: the inputs say max 200 / 100, but typing
  // 5000 created 5000 tables in one click (89). The preview, the button and
  // the add now read the same validated numbers.
  const capNum      = parseInt(batch.capacity, 10);
  const cntNum      = parseInt(batch.count, 10);
  const capOk       = capNum >= 1 && capNum <= BATCH_MAX_CAPACITY;
  const cntOk       = cntNum >= 1 && cntNum <= BATCH_MAX_COUNT;
  const batchCnt    = cntOk ? cntNum : 0;
  const batchCap    = capOk ? capNum : 0;
  const batchTotal  = batchCnt * batchCap;
  const previewPrefix = batch.prefix.trim() || "שולחן";

  // The same numbering the add uses. Counted from the table count, the preview
  // promised "רזרבה 7" and the table was saved as "רזרבה 1" (fourth review).
  const previewNames = nextTableNames(ev.tables, Math.min(batchCnt, 3), previewPrefix).join(", ");
  const seatsWord = (n) => (n === 1 ? "מקום אחד" : n + " מקומות");

  const addBatch = () => {
    const cap = batchCap;
    const cnt = batchCnt;
    if (!capOk) { setBatchErr({ capacity: `מספר מקומות בין 1 ל-${BATCH_MAX_CAPACITY}` }); capRef.current?.focus(); return; }
    if (!cntOk) { setBatchErr({ count: `אפשר להוסיף בין 1 ל-${BATCH_MAX_COUNT} שולחנות בבת אחת` }); cntRef.current?.focus(); return; }
    setBatchErr({});
    patchEvent(e => {
      const names = nextTableNames(e.tables, cnt, previewPrefix);
      const rows = names.map(name => ({
        id:       uid(),
        name,
        capacity: cap,
        type:     batch.type,
        shape:    batch.shape,
      }));
      return Object.assign({}, e, { tables: e.tables.concat(rows) });
    });
    showToast("נוספו " + (cnt === 1 ? "שולחן אחד" : cnt + " שולחנות") + " (" + seatsWord(batchTotal) + ") ✓");
    setBatch(p => Object.assign({}, p, { prefix: "", count: "1" }));
  };

  const startEdit  = t  => { setEditErr({}); setEditId(t.id); setEditVals({ name: t.name, capacity: String(t.capacity), type: t.type, shape: t.shape || DEFAULT_TABLE_SHAPE }); };
  const cancelEdit = () => setEditId(null);
  const saveEdit   = () => {
    const cap  = Number(String(editVals.capacity ?? "").trim() || NaN);
    const name = (editVals.name || "").trim();
    if (!name)           { setEditErr({ name: "שם השולחן לא יכול להיות ריק" }); editNameRef.current?.focus(); return; }
    // The same 1–100 the batch form and the table's sheet hold to: this was
    // the one place a table could be saved at 500 seats (192 T-14).
    if (!Number.isInteger(cap) || cap < 1 || cap > BATCH_MAX_CAPACITY) {
      setEditErr({ capacity: `מספר מקומות בין 1 ל-${BATCH_MAX_CAPACITY}` }); editCapRef.current?.focus(); return;
    }
    // Same guard the seating screen's inline rename applies. addBatch already
    // refuses to generate a duplicate name; editing one by hand could still
    // create it, and the WhatsApp message, the printed entry card and the
    // violation list all address a table BY NAME.
    if (ev.tables.some(t => t.id !== editId && (t.name || "").trim() === name)) {
      setEditErr({ name: "כבר יש שולחן בשם \"" + name + "\" — בחרו שם אחר" });
      editNameRef.current?.focus();
      return;
    }
    patchEvent(e => Object.assign({}, e, {
      tables: e.tables.map(t => t.id === editId
        ? Object.assign({}, t, { name, capacity: cap, type: editVals.type, shape: editVals.shape || DEFAULT_TABLE_SHAPE })
        : t
      )
    }));
    setEditId(null);
    showToast("השולחן עודכן ✓");
  };

  // Removing a table: its seats go back to the waiting list, it leaves the
  // sketch and the locks. One place, used by the list and the hall alike.
  const removeTable = id => {
    const tName = ev.tables.find(t => t.id === id)?.name ?? "";
    patchEvent(e => {
      const tables  = e.tables.filter(t => t.id !== id);
      const seating = Object.fromEntries(Object.entries(e.seating).filter(([, tid]) => tid !== id));
      const floorPlan = e.floorPlan
        ? { ...e.floorPlan, tablePositions: Object.fromEntries(Object.entries(e.floorPlan.tablePositions ?? {}).filter(([tid]) => tid !== id)) }
        : e.floorPlan;
      const lockedTables = (e.lockedTables || []).filter(tid => tid !== id);
      return Object.assign({}, e, { tables, seating, floorPlan, lockedTables });
    });
    showToast("השולחן \"" + tName + "\" נמחק");
  };

  const delTable = async id => {
    const t     = ev.tables.find(t => t.id === id);
    const tName = t ? t.name : "";
    const cnt   = ev.guests
      .filter(g => ev.seating[g.id] === id)
      .reduce((s, g) => s + (g.count || 1), 0);
    const msg   = cnt > 0
      ? "למחוק את השולחן \"" + tName + "\"?\n\n" +
        cnt + " מקומות שובצו לשולחן זה — הרשומות יחזרו לרשימת הממתינים.\n\nפעולה זו אינה ניתנת לביטול."
      : "למחוק את השולחן \"" + tName + "\"?\n\nהשולחן ריק. פעולה זו אינה ניתנת לביטול.";
    if (!await confirm(msg, { danger: true, confirmLabel: "מחקו שולחן" })) return;
    removeTable(id);
  };

  return (
    <div className={base.page}>
      {dialog}
      <PageHeader
        title="שולחנות"
        mark="tables"
        sub="הגדירו את השולחנות באולם לפי מבנה האירוע."
        aside={
          <div data-tour="tables.counts" data-tour-fit className={base.pills}>
            <StatPill n={ev.tables.length} label="שולחנות" primary />
            <StatPill n={totalCap} label="מקומות" color={gap < 0 ? "var(--red)" : undefined} />
          </div>
        }
      />

      <div className={base.stepGuide}>
        {/* Read from the model, never spelled out. This badge said "שלב 2"
            and pointed at the guest list long after the order changed to put
            the list first — a literal cannot be re-ordered. */}
        <span className={base.stepBadge}>
          {"שלב " + step.num + " מתוך " + BUILD_STEP_COUNT + " — " + step.label}
        </span>
        <span className={base.stepText}>הגדירו כמה שולחנות יש באולם ומה הקיבולת שלהם. אחר כך ממשיכים לאילוצים. כל שינוי נשמר אוטומטית.</span>
      </div>

      {/* The hall carries its own meter; these say the same for the list. */}
      {tab !== "hall" && gap < 0 && totalGuestSeats > 0 && (
        <Banner variant="warn">
          חסרים {Math.abs(gap)} מקומות — יש יותר מקומות לאורחים ({totalGuestSeats}) ממקומות פנויים ({totalCap}).
        </Banner>
      )}
      {/* This was <Banner variant="ok"> — a green success band. Spare capacity
          is a measurement, not something the host achieved; the screen already
          says so loudly in amber when there is NOT enough. Neutral. */}
      {tab !== "hall" && gap > 0 && ev.tables.length > 0 && totalGuestSeats > 0 && (
        <p className={styles.capNote}>{gap} מקומות פנויים מעבר לכמות מקומות האורחים ({totalGuestSeats}).</p>
      )}

      {/* ── Tabs ── */}
      <div data-tour="tables.tabs" className={styles.tabBar}>
        {TABS.map(t => (
          <button
            key={t.id}
            className={[styles.tabBtn, tab === t.id ? styles.tabActive : ""].filter(Boolean).join(" ")}
            aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            <span className={styles.tabIcon}><Icon name={t.icon} size={16} /></span>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Tab: The hall (159) ── */}
      {/* The hall view's own heading, for a screen reader's outline (192 r3
          AV-07): the list and sketch views have theirs; this one had none. */}
      {tab === "hall" && <h2 className="sr-only">האולם</h2>}
      {tab === "hall" && (
        <HallBuilder ev={ev} patchEvent={patchEvent} showToast={showToast} confirm={confirm}
          removeTable={removeTable} guestSeats={totalGuestSeats} />
      )}

      {/* ── Tab: Table list ── */}
      {tab === "list" && (
        <>
          <div data-tour="tables.add" className={base.card}>
            <SectionLabel>הוספת שולחנות</SectionLabel>
            <p className={styles.batchHint}>ניתן להוסיף כמה שולחנות בבת אחת — כולם יקבלו את אותה קיבולת וסוג. לשמות ייווצרו אוטומטית מספרים רצופים.</p>
            <div className={base.batchGrid}>
              <Field label="שם / קידומת" hint="לדוגמה: שולחן, אביר">
                <input
                  className={base.input}
                  value={batch.prefix}
                  placeholder="שולחן"
                  onChange={e => setBatch(p => Object.assign({}, p, { prefix: e.target.value }))}
                />
              </Field>
              <Field label={<>מקומות לשולחן <InfoTip text="כמה כיסאות יש סביב שולחן אחד — הקיבולת שלו. אורח שהוא משפחה נספר לפי מספר המקומות שהזנתם לו, כך שההושבה לא תחרוג מהקיבולת." /></>}>
                <input ref={capRef} className={base.input} type="number" min="1" max={BATCH_MAX_CAPACITY} value={batch.capacity}
                  aria-invalid={batchErr.capacity ? true : undefined}
                  aria-describedby={batchErr.capacity ? "tables-err-capacity" : undefined}
                  onChange={e => setBatchF("capacity", e.target.value)} />
                {batchErr.capacity && <p id="tables-err-capacity" role="alert" className={base.fieldError}>{batchErr.capacity}</p>}
              </Field>
              <Field label="כמות שולחנות">
                <input ref={cntRef} className={base.input} type="number" min="1" max={BATCH_MAX_COUNT} value={batch.count}
                  aria-invalid={batchErr.count ? true : undefined}
                  aria-describedby={batchErr.count ? "tables-err-count" : undefined}
                  onChange={e => setBatchF("count", e.target.value)} />
                {batchErr.count && <p id="tables-err-count" role="alert" className={base.fieldError}>{batchErr.count}</p>}
              </Field>
              <Field label="סוג">
                <select className={base.select} value={batch.type} onChange={e => chooseType(e.target.value, v => setBatch(p => Object.assign({}, p, { type: v })))}>
                  {typeOptions.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  <option value="__add__">+ סוג מותאם…</option>
                </select>
              </Field>
              <Field label={<>צורה <InfoTip text="הצורה הפיזית של השולחן. מופיעה במפת האולם כדי שתזהו את הפריסה האמיתית — ולא משפיעה על הקיבולת." /></>}>
                <select className={base.select} value={batch.shape}
                  onChange={e => setBatch(p => Object.assign({}, p, { shape: e.target.value }))}>
                  {TABLE_SHAPES.map(sh => <option key={sh.value} value={sh.value}>{sh.glyph} {sh.label}</option>)}
                </select>
              </Field>
            </div>

            {batchTotal > 0 ? (
              <div className={base.batchPreview}>
                <span style={{ color: "var(--accent)", flexShrink: 0, display: "inline-flex" }}><Icon name="hexagon" size={15} /></span>
                <span>
                  {batchCnt === 1
                    ? ("יתווסף שולחן אחד: " + previewNames + " (" + seatsWord(batchCap) + ")")
                    : ("יתווספו " + batchCnt + " שולחנות: " + previewNames + (batchCnt > 3 ? "..." : "") + " (" + seatsWord(batchCap) + " כ\"א)")}
                  {" · סה\"כ לאחר ההוספה: "}
                  <strong>{seatsWord(totalCap + batchTotal)}</strong>
                </span>
              </div>
            ) : !(batchErr.capacity || batchErr.count) && (
              <p className={styles.batchHint} role="status">
                {!capOk
                  ? `מקומות לשולחן: מספר בין 1 ל-${BATCH_MAX_CAPACITY}.`
                  : `כמות שולחנות: מספר בין 1 ל-${BATCH_MAX_COUNT}.`}
              </p>
            )}

            <div className={base.formActions}>
              <button className={base.btnPrimary} onClick={addBatch}>
                + הוסיפו {batchCnt > 1 ? (batchCnt + " שולחנות") : "שולחן"}
              </button>
            </div>
          </div>

          {ev.tables.length > 0 && (
            <div data-tour="tables.list" className={base.card}>
              <SectionLabel>השולחנות שלי ({ev.tables.length})</SectionLabel>
              {totalCap > 0 && totalGuestSeats === 0 && (
                <p className={styles.capStat}>קיבולת כוללת: {totalCap} מקומות</p>
              )}
              {totalCap > 0 && totalGuestSeats > 0 && gap < 0 && (
                <p className={styles.capStatWarn}>
                  חסרים {Math.abs(gap)} מקומות — {totalGuestSeats} מקומות לאורחים, {totalCap} מקומות זמינים בלבד
                </p>
              )}
              {totalCap > 0 && totalGuestSeats > 0 && gap >= 0 && (
                <p className={styles.capStat}>
                  קיבולת מספיקה — {totalGuestSeats} מקומות לאורחים, {gap} פנויים מתוך {totalCap}
                </p>
              )}
              {/* 192 T-01: on a phone each table is a card — its name, then
                  seats / type / seated, then עריכה and מחקו a finger can hit —
                  and a row being edited stacks its fields with שמרו and
                  ביטול full width. It was a 556px grid scrolled sideways inside
                  a 328px card with no sign that it scrolled: every row's
                  actions, and the Save of a row being edited, were off-screen
                  (measured: עריכה at left −144 on a 390px screen). */}
              <div className={[base.tableGrid, styles.list].join(" ")}>
                <div className={[base.tRow, styles.tRowNamed, base.tHead, styles.headRow].join(" ")}>
                  <span>שם השולחן</span>
                  <span className={styles.cNum}>מקומות</span>
                  <span className={styles.cNum}>סוג</span>
                  <span className={styles.cNum}>מושבצים</span>
                  <span />
                </div>
                {tablesInOrder(ev.tables).map(t => {
                  const seated = ev.guests
                    .filter(g => ev.seating[g.id] === t.id)
                    .reduce((s, g) => s + (g.count || 1), 0);
                  const isEdit = editId === t.id;
                  const isOver = seated > t.capacity;
                  const pct    = t.capacity > 0 ? seated / t.capacity : 0;
                  if (isEdit) return (
                    // A form, so Enter saves from any of its fields (it was
                    // the name field only) and Escape leaves.
                    <form key={t.id} className={[base.tRow, styles.tRowNamed, base.tRowEdit, styles.editRow].join(" ")}
                      aria-label={"עריכת " + t.name}
                      // Our own reason, on the field — not the browser's bubble.
                      noValidate
                      onSubmit={e => { e.preventDefault(); saveEdit(); }}
                      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); cancelEdit(); } }}>
                      <label className={[styles.eField, styles.eName].join(" ")}>
                        <span className={styles.cLabel}>שם השולחן</span>
                        <input
                          className={base.input}
                          ref={editNameRef}
                          aria-label="שם השולחן"
                          value={editVals.name}
                          autoFocus
                          aria-invalid={editErr.name ? true : undefined}
                          aria-describedby={editErr.name ? "tables-err-edit" : undefined}
                          onChange={e => setEditF("name", e.target.value)}
                        />
                      </label>
                      <label className={[styles.eField, styles.eCap].join(" ")}>
                        <span className={styles.cLabel}>מקומות</span>
                        <input
                          className={[base.input, styles.cNumInput].join(" ")}
                          type="number"
                          inputMode="numeric"
                          min="1"
                          max={BATCH_MAX_CAPACITY}
                          ref={editCapRef}
                          aria-label="מקומות לשולחן"
                          value={editVals.capacity}
                          aria-invalid={editErr.capacity ? true : undefined}
                          aria-describedby={editErr.capacity ? "tables-err-edit" : undefined}
                          onChange={e => setEditF("capacity", e.target.value)}
                        />
                      </label>
                      <label className={[styles.eField, styles.eType].join(" ")}>
                        <span className={styles.cLabel}>סוג</span>
                        <select
                          className={base.select}
                          aria-label="סוג השולחן"
                          value={editVals.type}
                          onChange={e => chooseType(e.target.value, v => setEditVals(p => Object.assign({}, p, { type: v })))}
                        >
                          {typeOptions.map(tp => <option key={tp.value} value={tp.value}>{tp.label}</option>)}
                          <option value="__add__">+ סוג מותאם…</option>
                        </select>
                      </label>
                      <label className={[styles.eField, styles.eShape].join(" ")}>
                        <span className={styles.cLabel}>צורה</span>
                        <select
                          className={base.select}
                          aria-label="צורת השולחן"
                          value={editVals.shape || DEFAULT_TABLE_SHAPE}
                          onChange={e => setEditVals(p => Object.assign({}, p, { shape: e.target.value }))}
                        >
                          {TABLE_SHAPES.map(sh => <option key={sh.value} value={sh.value}>{sh.glyph} {sh.label}</option>)}
                        </select>
                      </label>
                      <div className={styles.cActions}>
                        <button type="submit" className={[base.btnSm, styles.rowBtn].join(" ")}>שמרו</button>
                        <button type="button" className={[base.btnSm, base.btnGhost, styles.rowBtn].join(" ")} onClick={cancelEdit}>ביטול</button>
                      </div>
                      {(editErr.name || editErr.capacity) && (
                        <p id="tables-err-edit" role="alert" className={[base.fieldError, styles.rowError].join(" ")}>
                          {editErr.name || editErr.capacity}
                        </p>
                      )}
                    </form>
                  );
                  return (
                    <div key={t.id} className={[base.tRow, styles.tRowNamed].join(" ")}>
                      <span className={[styles.rowName, styles.cName].join(" ")}>
                        {/* The ● that used to sit here said which shape the
                            table is and nothing else. The glyph says the
                            shape AND how full it is, in the same space. */}
                        <TableGlyph shape={t.shape} capacity={t.capacity} taken={seated} size={26} />
                        <span className={styles.rowNameText} title={t.name}>{t.name}</span>
                      </span>
                      <span className={[styles.cNum, styles.cSeats].join(" ")}><span className={styles.cLabel}>מקומות </span>{t.capacity}</span>
                      <span className={[styles.cNum, styles.cType].join(" ")}><TypeTag type={t.type} />{isReserve(t) && <> <TypeTag type="reserve" /></>}</span>
                      {/* Every occupied table used to print its count in
                          --green, so "3/12" — a table two-thirds empty —
                          was drawn in the colour this system reserves for
                          "בוצע". This is now exactly the rule the seating
                          cards use: ink while filling, amber near capacity,
                          red over it. Spaced around the slash: two numbers
                          joined by a bare slash paint reversed in an RTL line
                          (CLAUDE.md, bug class 7). */}
                      <span className={[styles.cNum, styles.cSeated].join(" ")} style={{
                        fontWeight: seated > 0 ? 700 : 400,
                        color: isOver ? "var(--red)" : pct > 0.85 ? "var(--warn)" : seated > 0 ? "var(--text)" : "var(--muted)"
                      }}>
                        <span className={styles.cLabel}>מושבצים </span>{seated} / {t.capacity}
                      </span>
                      <div className={styles.cActions}>
                        <button className={[base.btnSm, base.btnGhost, styles.rowBtn].join(" ")} onClick={() => startEdit(t)}>עריכה</button>
                        <button className={[base.btnSm, base.btnDanger, styles.rowBtn].join(" ")} onClick={() => delTable(t.id)}>מחקו</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {ev.tables.length === 0 && (
            // No drawing of a table with coloured chairs anywhere (owner 12.12: "בהכל
            // יוניקה פלאן") — the old logo's table; the words stand in.
            <EmptyState mark="tables" art={<Logo decorative className={styles.emptyLogo} />} title="האולם עוד ריק"
              text='כמה שולחנות יש ומה הקיבולת — בטופס למעלה. למשל 15 עגולים של 10 מקומות: 15 ב"כמות שולחנות" ו-10 ב"מקומות לשולחן".' />
          )}
        </>
      )}

      {/* ── Tab: Floor plan ── */}
      {tab === "floorplan" && (
        <div className={base.card}>
          <SectionLabel>מפת אולם — אופציונלי</SectionLabel>
          <p className={styles.floorPlanHint}>
            תכונה לרשות בלבד. אם קיבלתם סקיצה של האולם מהמקום — העלו אותה כאן,
            מקמו עליה את השולחנות ושנו את הגודל שלהם. על המפה רואים מספר שולחן
            וכמה יושבים בו; מי יושב איפה — במסך "הושבה".
          </p>
          <FloorPlanEditor ev={ev} patchEvent={patchEvent} showToast={showToast} />
        </div>
      )}

      <NextStep
        label={"המשיכו ל" + next.label}
        hint={ev.constraints.length === 0 ? "אופציונלי — מי חייב לשבת יחד ומי בשום אופן לא"
          : ev.constraints.length === 1 ? "אילוץ אחד מוגדר"
          : ev.constraints.length + " אילוצים מוגדרים"}
        onClick={() => go(next.id)}
      />
    </div>
  );
}
