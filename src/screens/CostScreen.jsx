import { useState, useMemo, useEffect, useRef } from "react";
import base from "../styles/screenBase.module.css";
import Icon from "../components/ui/Icon.jsx";
import styles from "./CostScreen.module.css";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import { fetchEventGifts, setGiftHidden } from "../utils/publicTokens.js";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import { notInCloudYet } from "../utils/saveState.js";

const DEFAULT_CATEGORIES = [
  { id: "venue",        name: "אולם",           budget: 0, actual: 0 },
  { id: "catering",     name: "קייטרינג",        budget: 0, actual: 0 },
  { id: "music",        name: "מוזיקה",          budget: 0, actual: 0 },
  { id: "photographer", name: "צלם וצלמת",       budget: 0, actual: 0 },
  { id: "flowers",      name: "פרחים ועיצוב",    budget: 0, actual: 0 },
  { id: "invitations",  name: "הזמנות",          budget: 0, actual: 0 },
  { id: "other",        name: "אחר",             budget: 0, actual: 0 },
];

function initCategories(ev) {
  const existing = ev?.costs?.categories;
  if (Array.isArray(existing) && existing.length > 0) return existing;
  return DEFAULT_CATEGORIES.map(c => ({ ...c, budget: "", actual: "" }));
}

/* An amount is never below zero. `min="0"` on the field only governs the
   spinner — typed "-500" was stored and SUBTRACTED from the totals, so a stray
   minus took ₪500 off the planned budget (192 DP-17, G4-05). Clamped here, so
   a negative stored before this fix stops counting too, and on input below so
   the field and the totals agree. */
function parseAmt(v) {
  return Math.max(0, parseFloat(v) || 0);
}

/** What a typed amount is stored as: as typed, unless it is negative — then 0. */
function cleanAmount(v) {
  const t = String(v ?? "");
  if (t.trim().startsWith("-")) return "0";
  return t;
}

function fmtILS(n) {
  return n > 0 ? "₪" + n.toLocaleString("he-IL", { maximumFractionDigits: 0 }) : "—";
}

// Net can be negative (a deficit) — show a signed amount, not "—".
function fmtNet(n) {
  if (!n) return "₪0";
  const abs = Math.abs(n).toLocaleString("he-IL", { maximumFractionDigits: 0 });
  return (n < 0 ? "−₪" : "+₪") + abs;
}

/* Content equality that ignores key ORDER. Postgres jsonb reorders keys, so a
   plain JSON.stringify compare saw the cloud's copy of the SAME budget as
   different, adopted it, and wrote it back — a new updatedAt and a push for
   nothing (29.9 review). */
const sortedKeys = (v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortedKeys(v[k])]))
  : Array.isArray(v) ? v.map(sortedKeys) : v);
function sameContent(a, b) {
  return JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b));
}

export default function CostScreen({ activeEvent: ev, patchEvent, showToast, saveState = null }) {
  const { confirm, dialog } = useConfirm();
  const [cats, setCats]    = useState(() => initCategories(ev));
  const [bulkGift, setBulkGift] = useState("");
  // Gifts a guest declared on the public gift page. Read here and nowhere else
  // in the app — until now nothing read them at all, so a guest could fill in an
  // amount, watch it save, and have it reach no one.
  const [declaredGifts, setDeclaredGifts] = useState([]);
  const [busyGiftId,    setBusyGiftId]    = useState(null);
  const [giftsState, setGiftsState] = useState("idle"); // idle | loading | ready | error
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  // Which event `cats` was seeded from. The budget was snapshotted once on
  // mount and never re-read, while every edit wrote the WHOLE array back — so
  // a newer cloud-hydrated budget was silently overwritten by the stale
  // snapshot the moment the host typed a digit, and navigating between two
  // events' budget screens (no remount, the route has no key) wrote one
  // event's categories onto the other.
  // And an update to THIS event's budget that arrived while the screen was
  // open — the other device, or hydration — was ignored until the next
  // keystroke wrote the stale copy over it (107, 29.9). The incoming budget is
  // adopted during render when its CONTENT differs from what is on screen;
  // content, not reference, because this screen's own write comes back as a
  // normalised copy and adopting that would loop.
  const [seenCosts, setSeenCosts] = useState(ev.costs);
  if (ev.costs !== seenCosts) {
    setSeenCosts(ev.costs);
    const incoming = ev.costs?.categories;
    if (Array.isArray(incoming) && incoming.length &&
        sameContent(incoming, cats) === false) {
      setCats(initCategories(ev));
    }
  }

  const seededFor = useRef(ev.id);
  useEffect(() => {
    if (seededFor.current === ev.id) return;
    seededFor.current = ev.id;
    setCats(initCategories(ev));
  }, [ev.id, ev]);

  // Auto-save like every other screen — no manual "save budget" button, no
  // silent data loss on navigation.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    // Never write a snapshot that belongs to a different event.
    if (seededFor.current !== ev.id) return;
    patchEvent({ costs: { categories: cats } });
  }, [cats, patchEvent, ev.id]);

  const setField = (id, field, value) => {
    const v = field === "budget" || field === "actual" ? cleanAmount(value) : value;
    setCats(prev => prev.map(c => c.id === id ? { ...c, [field]: v } : c));
  };

  /* Removing a category. One tap on the ✕ used to delete the row and its
     amounts for good — no question, no undo, and on a phone the ✕ sits right
     under the "בפועל" field (192 DP-01, AV-04). A row that holds money is now
     asked about, the way tasks and vendors already are; an empty row still goes
     at once. Focus then moves to the next row's ✕ (or "+ הוסיפו קטגוריה"),
     not to <body>. A button, not the row's name field: focusing a text field
     after a tap raises the phone's keyboard over the table (192, verifier). */
  const tableRef = useRef(null);
  const focusRowAt = useRef(null);
  useEffect(() => {
    if (focusRowAt.current == null) return;
    const i = focusRowAt.current;
    focusRowAt.current = null;
    const dels = tableRef.current?.querySelectorAll("[data-cat-del]") ?? [];
    const target = dels[Math.min(i, dels.length - 1)]
      ?? tableRef.current?.querySelector("[data-cat-add]");
    target?.focus();
  }, [cats]);

  const removeRow = async (c) => {
    const holdsMoney = parseAmt(c.budget) > 0 || parseAmt(c.actual) > 0;
    if (holdsMoney) {
      const label = c.name?.trim() || "הקטגוריה";
      const ok = await confirm(
        `למחוק את "${label}"?\nהסכומים שהזנתם בה יימחקו מהתקציב.`,
        { danger: true, confirmLabel: "מחקו" },
      );
      if (!ok) return;
    }
    const at = cats.findIndex(x => x.id === c.id);
    focusRowAt.current = Math.max(0, at);
    setCats(prev => prev.filter(x => x.id !== c.id));
  };

  const addRow = () => {
    const name = newName.trim();
    if (!name) return;
    setCats(prev => [...prev, { id: crypto.randomUUID(), name, budget: "", actual: "" }]);
    setNewName("");
    setAdding(false);
  };

  const totalBudget = useMemo(() =>
    cats.reduce((s, c) => s + parseAmt(c.budget), 0), [cats]);

  const totalActual = useMemo(() =>
    cats.reduce((s, c) => s + parseAmt(c.actual), 0), [cats]);

  // Over or under budget is only known for what has been SPENT. A category
  // with a budget and nothing paid yet read "−₪45,000" in green — a saving
  // that has not happened (fourth review 30.9) — and the total summed it.
  const totalDiff = useMemo(() => cats.reduce((s, c) => {
    const a = parseAmt(c.actual);
    return a > 0 ? s + a - parseAmt(c.budget) : s;
  }, 0), [cats]);

  /* Declined guests are excluded — they were not, and this was the ONLY guest
     aggregate on the screen that counted them. The three below it filter
     `rsvp !== "declined"`, as do the seating screen, the entrance counter, the
     name-tag printer, the analytics and the export. So a declined family of six
     was diluting "עלות לאורח", inflating "מספר אורחים", and — the one that
     actually costs money — inflating the catering hint, which reads
     "קייטרינג = N אורחים × ₪X לאורח" and is a number a host quotes to a caterer.
     Seats, not rows: `count` is people. */
  const totalGuests = useMemo(() =>
    (ev?.guests ?? [])
      .filter(g => g.rsvp !== "declined")
      .reduce((s, g) => s + (g.count || 1), 0), [ev]);

  // ── Income forecast: sum of the PER-GUEST estimated gifts the host entered,
  // vs actual gifts, and the net picture. Only attending (not declined) count.
  const estIncome = useMemo(() =>
    (ev?.guests ?? []).filter(g => g.rsvp !== "declined").reduce((s, g) => s + (g.estGift || 0), 0), [ev]);
  const nEstimated = useMemo(() =>
    (ev?.guests ?? []).filter(g => g.rsvp !== "declined" && g.estGift > 0).length, [ev]);
  const nAttending = useMemo(() =>
    (ev?.guests ?? []).filter(g => g.rsvp !== "declined").length, [ev]);
  const netExpected  = estIncome - totalBudget;
  const hasEstimate  = estIncome > 0;

  // One read per mount. Not realtime and not polled: a gift arriving while the
  // host stares at the budget screen is not worth a subscription, and the number
  // refreshes by opening the screen again.
  const cloudId = ev?.cloudId;
  useEffect(() => {
    if (!cloudId) { setDeclaredGifts([]); setGiftsState("idle"); return; }
    let cancelled = false;
    setGiftsState("loading");
    fetchEventGifts(cloudId)
      .then(rows => { if (!cancelled) { setDeclaredGifts(rows); setGiftsState("ready"); } })
      // Swallowed on purpose: this is one section of a budget screen that works
      // without it. A failed read must not blank the categories, the totals or
      // the chart — it shows its own line and nothing else changes.
      .catch(() => { if (!cancelled) { setDeclaredGifts([]); setGiftsState("error"); } });
    return () => { cancelled = true; };
  }, [cloudId]);

  const declaredTotal = useMemo(
    () => declaredGifts.reduce((sum, g) => sum + (g.amountILS || 0), 0),
    [declaredGifts],
  );

  /* Take one blessing off the public wall, or put it back.
   *
   * Optimistic on purpose: the host is standing in a hall watching a projector
   * with something on it they want gone, and the wall re-polls every 30
   * seconds. Waiting for a round trip before the row changes reads as the
   * button not working, and they press it again.
   *
   * On failure the row is put back exactly as it was and the host is told —
   * silently leaving the UI claiming "מוסתר" while the projector still shows
   * the blessing is the one outcome worse than doing nothing. */
  const toggleGiftHidden = async (gift) => {
    const next = !gift.hidden;
    setBusyGiftId(gift.id);
    setDeclaredGifts(rows => rows.map(r => (r.id === gift.id ? { ...r, hidden: next } : r)));
    try {
      await setGiftHidden(gift.id, next);
      showToast?.(next ? "הברכה הוסתרה מהקיר" : "הברכה חזרה לקיר", "ok");
    } catch {
      setDeclaredGifts(rows => rows.map(r => (r.id === gift.id ? { ...r, hidden: gift.hidden } : r)));
      showToast?.("לא הצלחנו לעדכן את הקיר — נסו שוב", "err");
    } finally {
      setBusyGiftId(null);
    }
  };

  // Convenience: set a per-person estimate on every attending guest at once
  // (host can then fine-tune individuals in the guest list).
  //
  // It REPLACES every estimate, including ones the host typed for a specific
  // guest. Silently, until 3.10 (owner: ask first). Asked only when it would
  // actually overwrite something different.
  const applyBulkEstimate = async () => {
    const per = parseAmt(bulkGift);
    if (per <= 0) return;
    const custom = (ev.guests || []).filter(g => g.rsvp !== "declined"
      && parseAmt(g.estGift) > 0 && parseAmt(g.estGift) !== per * (g.count || 1)).length;
    if (custom > 0) {
      const who = custom === 1 ? "לאורח אחד" : `ל-${custom} אורחים`;
      const ok = await confirm(
        `${who} כבר הזנתם סכום משוער משלהם.\nהמילוי המהיר יחליף גם ${custom === 1 ? "אותו" : "אותם"} בסכום לפי ₪${per.toLocaleString("he-IL")} לאדם.`,
        { confirmLabel: "החליפו את כולם" },
      );
      if (!ok) return;
    }
    patchEvent(e => ({
      ...e,
      guests: (e.guests || []).map(g => g.rsvp === "declined" ? g : { ...g, estGift: per * (g.count || 1) }),
    }));
    setBulkGift("");
  };

  const costPerGuest = totalGuests > 0 && totalActual > 0
    ? Math.round(totalActual / totalGuests)
    : 0;

  const cateringActual = useMemo(() => {
    // Match by name (case-insensitive) so the hint survives delete+re-add of the row.
    const cat = cats.find(c => c.name?.trim() === "קייטרינג" || c.id === "catering");
    return cat ? parseAmt(cat.actual) : 0;
  }, [cats]);

  const cateringPerGuest = totalGuests > 0 && cateringActual > 0
    ? Math.round(cateringActual / totalGuests)
    : 0;

  // ── Chart data ──
  const catsWithData = useMemo(
    () => cats.filter(c => parseAmt(c.budget) > 0 || parseAmt(c.actual) > 0),
    [cats]);
  const maxCat = useMemo(
    () => catsWithData.reduce((m, c) => Math.max(m, parseAmt(c.budget), parseAmt(c.actual)), 0),
    [catsWithData]);
  const maxBig = Math.max(estIncome, declaredTotal, totalBudget, totalActual, 1);
  const pct = (v, max) => (max > 0 ? Math.min(100, (v / max) * 100) : 0) + "%";

  return (
    <div className={base.page}>
      {dialog}
      <PageHeader
        title="תכנון תקציב"
        mark="budget"
        sub="נהלו את תקציב האירוע — מתוכנן מול בפועל — לאורך כל הדרך. כל שינוי נשמר אוטומטית."
      />

      {/* ── Stats ── */}
      <div data-tour="costs.stats" className={styles.statsRow}>
        <div className={styles.stat}>
          <span className={styles.statNum}>{fmtILS(totalBudget)}</span>
          <span className={styles.statLabel}>תקציב מתוכנן</span>
        </div>
        {/* The one number this screen exists to answer. */}
        <div className={[styles.stat, styles.statPrimary].join(" ")}>
          <span className={[
            styles.statNum,
            totalActual > totalBudget && totalBudget > 0 ? styles.statOver : "",
          ].join(" ")}>
            {fmtILS(totalActual)}
          </span>
          <span className={styles.statLabel}>בפועל</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNum}>
            {totalGuests > 0 ? totalGuests.toLocaleString("he-IL") : "—"}
          </span>
          <span className={styles.statLabel}>מספר אורחים</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNum}>
            {costPerGuest > 0
              ? "₪" + costPerGuest.toLocaleString("he-IL") + "‏/אורח"
              : "—"}
          </span>
          <span className={styles.statLabel}>עלות לאורח</span>
        </div>
      </div>

      {/* ── Catering hint ── */}
      {totalGuests > 0 && cateringPerGuest > 0 && (
        <div className={styles.cateringHint}>
          <span className={styles.cateringHintIcon} aria-hidden="true"><Icon name="food" size={16} /></span>
          <span>
            קייטרינג = {totalGuests.toLocaleString("he-IL")} אורחים × ₪{cateringPerGuest.toLocaleString("he-IL")}/אורח
          </span>
        </div>
      )}

      {/* ── Categories table ── */}
      <div data-tour="costs.categories" className={base.card}>
        <SectionLabel>פירוט קטגוריות</SectionLabel>

        <div className={styles.tableWrap}>
          <div className={styles.table} ref={tableRef}>
            {/* Header */}
            <div className={[styles.tableRow, styles.tableHead].join(" ")}>
              <span className={styles.colCat}>קטגוריה</span>
              <span className={styles.colAmt}>תקציב (₪)</span>
              <span className={styles.colAmt}>בפועל (₪)</span>
              <span className={styles.colDiff}>הפרש</span>
              <span className={styles.colDel} />
            </div>

            {/* Data rows */}
            {cats.map(c => {
              const b = parseAmt(c.budget);
              const a = parseAmt(c.actual);
              const d = a - b;
              return (
                <div key={c.id} className={styles.tableRow}>
                  <div className={styles.colCat}>
                    <input
                      className={styles.nameInput}
                      value={c.name}
                      onChange={e => setField(c.id, "name", e.target.value)}
                      placeholder="שם קטגוריה"
                      aria-label="שם הקטגוריה"
                    />
                  </div>
                  <div className={styles.colAmt} data-label="תקציב">
                    <input
                      className={styles.amtInput}
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={c.budget}
                      aria-label={"תקציב — " + (c.name || "קטגוריה")}
                      placeholder="0"
                      onChange={e => setField(c.id, "budget", e.target.value)}
                    />
                  </div>
                  <div className={styles.colAmt} data-label="בפועל">
                    <input
                      className={styles.amtInput}
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={c.actual}
                      aria-label={"בפועל — " + (c.name || "קטגוריה")}
                      placeholder="0"
                      onChange={e => setField(c.id, "actual", e.target.value)}
                    />
                  </div>
                  <div className={styles.colDiff} data-label="הפרש">
                    {a > 0 ? (
                      /* Under budget is not a saving until the category is done:
                         ₪4,000 paid of ₪10,000 read "−₪6,000" in green (fifth
                         review 30.9). What is below the budget is "remaining",
                         neutral; only going OVER is a verdict. */
                      <span className={[
                        styles.diffBadge,
                        d > 0 ? styles.over : styles.exact,
                      ].join(" ")}>
                        {d === 0
                          ? <Icon name="check" size={13} />
                          : d > 0
                            ? "+₪" + d.toLocaleString("he-IL", { maximumFractionDigits: 0 })
                            : "נותר ₪" + Math.abs(d).toLocaleString("he-IL", { maximumFractionDigits: 0 })}
                      </span>
                    ) : (
                      <span className={styles.diffEmpty}>—</span>
                    )}
                  </div>
                  <div className={styles.colDel}>
                    <button
                      className={styles.delBtn}
                      data-cat-del=""
                      onClick={() => removeRow(c)}
                      type="button"
                      title="הסירו שורה"
                      aria-label={`הסירו את ${c.name?.trim() || "הקטגוריה"}`}
                    ><Icon name="close" size={14} /></button>
                  </div>
                </div>
              );
            })}

            {/* Totals row */}
            <div className={[styles.tableRow, styles.totalsRow].join(" ")}>
              <div className={styles.colCat}>
                <span className={styles.totalsLabel}>סה״כ</span>
              </div>
              {/* Labelled like the rows above it: on a phone the header row is
                  hidden, and the totals read as two bare numbers (192 DP-16). */}
              <div className={styles.colAmt} data-label="תקציב">
                <span className={styles.totalsNum}>
                  {totalBudget > 0
                    ? "₪" + totalBudget.toLocaleString("he-IL", { maximumFractionDigits: 0 })
                    : "—"}
                </span>
              </div>
              <div className={styles.colAmt} data-label="בפועל">
                <span className={[
                  styles.totalsNum,
                  totalActual > totalBudget && totalBudget > 0 ? styles.totalsOver : "",
                ].join(" ")}>
                  {totalActual > 0
                    ? "₪" + totalActual.toLocaleString("he-IL", { maximumFractionDigits: 0 })
                    : "—"}
                </span>
              </div>
              <div className={styles.colDiff} data-label="הפרש">
                {totalActual > 0 ? (
                  <span className={[
                    styles.diffBadge,
                    totalDiff > 0 ? styles.over : styles.exact,
                  ].join(" ")}
                  title="רק קטגוריות שכבר שולם בהן">
                    {totalDiff === 0
                      ? <Icon name="check" size={13} />
                      : totalDiff > 0
                        ? "+₪" + totalDiff.toLocaleString("he-IL", { maximumFractionDigits: 0 })
                        : "נותר ₪" + Math.abs(totalDiff).toLocaleString("he-IL", { maximumFractionDigits: 0 })}
                  </span>
                ) : (
                  <span className={styles.diffEmpty}>—</span>
                )}
              </div>
              <div className={styles.colDel} />
            </div>

            {/* Add custom category */}
            {adding ? (
              <div className={styles.addRow}>
                <input
                  className={styles.nameInput}
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder="שם קטגוריה חדשה"
                  aria-label="שם קטגוריה חדשה"
                  autoFocus
                  onKeyDown={e => {
                    if (e.key === "Enter") addRow();
                    if (e.key === "Escape") { setAdding(false); setNewName(""); }
                  }}
                />
                <button className={base.btnSm} onClick={addRow} type="button">הוסיפו</button>
                <button
                  className={[base.btnSm, styles.cancelBtn].join(" ")}
                  onClick={() => { setAdding(false); setNewName(""); }}
                  type="button"
                >ביטול</button>
              </div>
            ) : (
              <button className={styles.addBtn} data-cat-add="" onClick={() => setAdding(true)} type="button">
                + הוסיפו קטגוריה
              </button>
            )}
          </div>
        </div>

        <div className={base.formActions}>
          {/* The tick only when it is so (107): under it the header could say "שגיאה בשמירה". */}
          <span className={styles.savedHint}>{notInCloudYet(saveState) || <><Icon name="check" size={12} /> נשמר אוטומטית</>}</span>
        </div>
      </div>

      {/* ── Expenses chart: planned vs actual per category ── */}
      {catsWithData.length > 0 && (
        <div data-tour="costs.chart" className={base.card}>
          <SectionLabel>הוצאות — מתוכנן מול בפועל</SectionLabel>
          <div className={styles.chart}>
            {catsWithData.map(c => {
              const b = parseAmt(c.budget), a = parseAmt(c.actual);
              const over = a > b && b > 0;
              return (
                <div key={c.id} className={styles.chartRow}>
                  <span className={styles.chartName} title={c.name}>{c.name}</span>
                  <div className={styles.chartBars}>
                    <div className={styles.barTrack}>
                      <div className={styles.barPlanned} style={{ width: pct(b, maxCat) }} />
                    </div>
                    <div className={styles.barTrack}>
                      <div className={[styles.barActual, over ? styles.barOver : ""].filter(Boolean).join(" ")}
                        style={{ width: pct(a, maxCat) }} />
                    </div>
                  </div>
                  <span className={[styles.chartVal, over ? styles.chartValOver : ""].filter(Boolean).join(" ")}>
                    {a > 0 ? fmtILS(a) : fmtILS(b)}
                  </span>
                </div>
              );
            })}
          </div>
          <div className={styles.legend}>
            <span><i className={styles.swPlanned} /> מתוכנן</span>
            <span><i className={styles.swActual} /> בפועל</span>
            <span><i className={styles.swOver} /> חריגה מהתקציב</span>
          </div>
        </div>
      )}

      {/* ── Income forecast + net picture ── */}
      <div data-tour="costs.income" className={base.card}>
        <SectionLabel>הכנסה צפויה ותמונת נטו</SectionLabel>
        <p className={base.fieldHint}>
          "הכנסה צפויה" מסכמת את המתנה המשוערת שהזנתם לכל אורח (במסך האורחים).
          {" "}"נרשמו בדף המתנה" הוא מה שאורחים הצהירו עליו בעצמם בקישור המתנה —
          הצהרה, לא כסף שנספר.
        </p>
        <div className={styles.bulkRow}>
          <div className={styles.bulkField}>
            {/* htmlFor: the field was unnamed to a screen reader (29.9 review).
                And the label says the amount is multiplied — beside "each
                record is one gift" it read as a contradiction. */}
            <label htmlFor="bulk-gift" className={styles.bulkLabel}>
              מילוי מהיר — מתנה משוערת לאדם (₪), כפול מספר האנשים ברשומה
            </label>
            <input id="bulk-gift" className={base.input} type="number" min="0" step="50" inputMode="numeric" value={bulkGift}
              placeholder="למשל 400" onChange={e => setBulkGift(e.target.value)} />
          </div>
          <button className={base.btnSecondary} onClick={applyBulkEstimate} disabled={parseAmt(bulkGift) <= 0}>
            החילו על כל הרשומות
          </button>
        </div>
        {nAttending > 0 && (
          <p className={[base.fieldHint, styles.estHint].join(" ")}>
            {/* Rows, and it says so. A gift is per household, so rows are the
                right unit here — but the word was "אורחים", which the door
                screen uses for PEOPLE: 16 here and 48 there for one event (107). */}
            הזנתם הערכה ל-{nEstimated} מתוך {nAttending} רשומות (כל רשומה היא מתנה אחת). אפשר לכוונן כל רשומה בנפרד במסך האורחים.
          </p>
        )}
        <div className={styles.statsRow}>
          <div className={styles.stat}>
            <span className={styles.statNum}>{estIncome > 0 ? fmtILS(estIncome) : "—"}</span>
            <span className={styles.statLabel}>הכנסה צפויה</span>
          </div>
          {/* "הכנסה בפועל (מתנות)" used to sit here, summing `g.giftAmount`.
              NOTHING IN THE CODEBASE EVER WRITES THAT FIELD — the entrance
              screen's input was removed deliberately, and it is read in three
              places and set in none. So the stat was structurally ₪0 and
              rendered "—" on every event that has ever existed, on a screen
              about money, as the only unexplained figure on it.

              Checklist item 2 established that and deleted only the help text
              that described it. The dead stat itself stayed, and took "נטו
              בפועל" down with it: income(always 0) − expenses is the negation
              of a number already on this screen, so a host who entered ₪12,000
              of real venue spend read "נטו בפועל −₪12,000" as if the event had
              lost that money.

              Both are gone. What the screen can honestly say about real money
              is below: what guests DECLARED on the gift page, and what has
              actually been spent. */}
          {/* Deliberately NOT folded into any "actual income" line, for two
              reasons that both had to hold:

              A declared gift is a DECLARATION, not a receipt. `paid` is false on
              every row and nothing in the codebase ever sets it true — no card
              was charged. Calling it actual income would be the product
              overstating what it knows.

              And a gift row carries no link to a guest, only the free-text name
              the donor typed, so it can never be reconciled against a per-guest
              figure. Merging the two sums would be a double count with no way to
              detect it. */}
          {giftsState === "ready" && declaredGifts.length > 0 && (
            <div className={styles.stat}>
              <span className={styles.statNum}>{fmtILS(declaredTotal)}</span>
              <span className={styles.statLabel}>
                נרשמו בדף המתנה ({declaredGifts.length})
              </span>
            </div>
          )}
          {/* A net needs an income to net against. With no gift estimate at all
              this read "−₪40,000" in red — "according to the estimate" when
              there was none (192 DP-19). */}
          <div className={styles.stat}>
            <span className={[styles.statNum, hasEstimate && netExpected < 0 ? styles.statOver : ""].join(" ")}>
              {hasEstimate ? fmtNet(netExpected) : "—"}
            </span>
            <span className={styles.statLabel}>צפי נטו (צפוי − מתוכנן)</span>
          </div>

        </div>

        {/* Who declared what. A total on its own gives the host a number; this
            tells them whether אמא already sent hers. The amount is the point of
            the list — this is the one place in the product where it appears, and
            it is deliberately absent from the blessing wall, which is projected
            in a room full of people. */}
        {giftsState === "ready" && declaredGifts.length > 0 && (
          <ul data-tour="costs.gifts" className={styles.giftList}>
            {declaredGifts.map(g => (
              <li key={g.id} className={styles.giftRow}>
                <span className={[styles.giftName, g.hidden ? styles.giftHidden : ""].filter(Boolean).join(" ")}>
                  {g.donorName}
                  {g.hidden && <span className={styles.giftHiddenTag}>מוסתר מהקיר</span>}
                </span>
                <span className={styles.giftAmt}>{fmtILS(g.amountILS)}</span>
                {/* The moderation the wall never had. Anyone the gift link was
                    forwarded to can put 1,000 characters on a screen in the
                    hall for a declared ₪5, and until now there was no way to
                    take it down from anywhere in the product.

                    Hide is the primary action and delete is not offered here:
                    hiding is reversible mid-party and keeps the host's own
                    record of what was declared, which is what this screen is
                    for. */}
                <button
                  type="button"
                  className={styles.giftAction}
                  onClick={() => toggleGiftHidden(g)}
                  disabled={busyGiftId === g.id}
                  aria-label={g.hidden ? `החזרה לקיר: ${g.donorName}` : `הסתרה מהקיר: ${g.donorName}`}
                >
                  {busyGiftId === g.id ? "…" : (g.hidden ? "החזירו לקיר" : "הסתירו מהקיר")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {giftsState === "error" && (
          <p className={base.fieldHint}>
            לא הצלחנו לטעון את המתנות שנרשמו בדף המתנה. שאר המסך מעודכן — נסו לרענן.
          </p>
        )}

        {/* Income vs expenses — visual coverage */}
        {(estIncome > 0 || totalBudget > 0) && (
          <div className={styles.bigChart}>
            {[
              { label: "הכנסה צפויה", val: estIncome,   cls: styles.barIncome, show: estIncome > 0 },
              { label: "הוצאה מתוכננת", val: totalBudget, cls: styles.barExpense, show: totalBudget > 0 },
              // Was "הכנסה בפועל" over `actualIncome`, which nothing ever
              // writes — so `show` was false on every event and the bar has
              // never once been drawn. What the host actually has is the
              // declared total, which is real and already labelled as a
              // declaration everywhere else on this screen.
              { label: "נרשמו בדף המתנה", val: declaredTotal, cls: styles.barIncome, show: declaredTotal > 0 },
              { label: "הוצאה בפועל", val: totalActual,  cls: styles.barExpense, show: totalActual > 0 },
            ].filter(r => r.show).map((r, i) => (
              <div key={i} className={styles.bigRow}>
                <span className={styles.bigLabel}>{r.label}</span>
                <div className={styles.bigTrack}>
                  <div className={[styles.bigFill, r.cls].join(" ")} style={{ width: pct(r.val, maxBig) }} />
                </div>
                <span className={styles.bigVal}>{fmtILS(r.val)}</span>
              </div>
            ))}
            <p className={styles.bigNote}>
              {!hasEstimate
                ? "הזינו מתנה משוערת (במילוי המהיר למעלה או במסך האורחים) כדי לראות אם המתנות מכסות את ההוצאה."
                : netExpected > 0
                ? `לפי ההערכה, המתנות מכסות את ההוצאה המתוכננת ועוד ${fmtILS(netExpected)}.`
                : netExpected < 0
                ? `לפי ההערכה, חסרים ${fmtILS(Math.abs(netExpected))} כדי לכסות את ההוצאה המתוכננת.`
                : `לפי ההערכה, המתנות מכסות בדיוק את ההוצאה המתוכננת.`}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
