import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../ui/Icon.jsx";
import AiTag from "../ui/AiTag.jsx";
import HallMap from "./HallMap.jsx";
import TableSheet from "./TableSheet.jsx";
import FixtureSheet from "./FixtureSheet.jsx";
import { supabase, isSupabaseConfigured } from "../../lib/supabase.js";
import { usePlan } from "../../hooks/usePlan.js";
import { useAuth } from "../../hooks/useAuth.js";
import MapNeedsAccount from "./MapNeedsAccount.jsx";
import { canUseAI } from "../../utils/featureGates.js";
import { aspectOf } from "../../utils/eventHelpers.js";
import { compressSketch } from "../../utils/sketchImage.js";
import { requestDetection, applyDetection, detectionSummary } from "../../utils/venueDetection.js";
import { venueElement } from "../../data/constants.js";
import { uid } from "../../utils/uid.js";
import base from "../../styles/screenBase.module.css";
import styles from "./HallDetect.module.css";

/**
 * 158 — "העלו את מפת האולם": the host uploads the map the venue gave them, we
 * read it, and show it back in our own symbols with one question — "ככה
 * זיהינו את האולם, נכון?" (owner 9.12). A table tapped there opens the same
 * sheet as in the hall, so a wrong number, seat count or shape is fixed in
 * place; nothing is written until the host says it is right.
 *
 * The fixes are kept ON THE DETECTION (label, seats, shape per table), and the
 * hall it would build is derived from it on every render — so switching
 * between "replace" and "add" never loses one.
 */
export default function HallDetect({ ev, patchEvent, showToast, prominent = false }) {
  const { plan } = usePlan(ev);
  const { user } = useAuth();
  const [needsAccount, setNeedsAccount] = useState(false);
  const fileRef = useRef(null);
  const dlgRef = useRef(null);
  const [phase, setPhase] = useState("idle");      // idle | reading | review
  const [det, setDet] = useState(null);
  const [replace, setReplace] = useState(true);
  const [openId, setOpenId] = useState(null);
  const [openFixtureId, setOpenFixtureId] = useState(null);

  const hadTables = (ev.tables || []).length > 0;
  // The whole hall at a glance, with the answer buttons still on screen.
  const previewH = typeof window !== "undefined" ? Math.max(260, Math.round(window.innerHeight * 0.5)) : 420;
  const seatedNow = (ev.guests || []).reduce((n, g) => n + (ev.seating?.[g.id] ? (g.count || 1) : 0), 0);

  useEffect(() => {
    const d = dlgRef.current;
    if (!d) return;
    if (phase !== "idle" && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
    if (phase === "idle" && d.open) { if (d.close) d.close(); else d.removeAttribute("open"); }
  }, [phase]);

  const draft = useMemo(
    () => (det ? applyDetection(ev, det, { replace: hadTables ? replace : true }) : null),
    [ev, det, replace, hadTables],
  );
  const flagged = useMemo(
    () => new Set((det?.tables || []).filter(t => t.confidence === "low" || t.seatsEstimated).map(t => t.id)),
    [det],
  );

  // Detection needs the cloud function; a device with no cloud has no button.
  if (!isSupabaseConfigured || !supabase) return null;

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { showToast("יש לבחור קובץ תמונה (JPG, PNG)", "err"); return; }
    const gate = canUseAI(plan);
    if (!gate.allowed) { showToast(gate.upgradeNote || "הזיהוי האוטומטי אינו זמין בתוכנית הנוכחית", "warn"); return; }
    let sketch;
    try { sketch = await compressSketch(file); } catch { showToast("שגיאה בעיבוד התמונה", "err"); return; }
    // The map is kept as the hall's sketch whatever the answer — if reading it
    // fails, the host can still place the tables on it by hand.
    patchEvent(x => ({
      ...x,
      floorPlan: {
        ...(x.floorPlan || {}),
        image: sketch.dataUrl,
        tablePositions: x.floorPlan?.tablePositions ?? {},
        elements: x.floorPlan?.elements ?? [],
        aspect: aspectOf(sketch.width / sketch.height),
      },
    }));
    setPhase("reading");
    const res = await requestDetection(supabase, sketch.dataUrl, { width: sketch.width, height: sketch.height }, ev.cloudId);
    if (!res.ok) { setPhase("idle"); showToast(res.message, res.level); return; }
    setDet({
      ...res.data,
      tables: res.data.tables.map(t => ({ ...t, id: uid() })),
      elements: (res.data.elements || []).map(el => ({ ...el, id: uid() })),
    });
    setReplace(true);
    setPhase("review");
  };

  const close = () => { setPhase("idle"); setDet(null); setOpenId(null); setOpenFixtureId(null); };

  // Signed out, the map can never be read (192 T-03): say so before the file
  // picker, and keep the photo out of the event — nothing was asked for.
  const pickMap = () => { if (!user) { setNeedsAccount(true); return; } fileRef.current?.click(); };

  const confirmHall = () => {
    const n = det.tables.length;
    patchEvent(x => applyDetection(x, det, { replace: hadTables ? replace : true }));
    showToast(`האולם נבנה מהמפה — ${n === 1 ? "שולחן אחד" : `${n} שולחנות`} ✓`);
    close();
  };

  // TableSheet edits a table on an event; here the event is the preview, and
  // the edit is written back onto the detection it came from.
  const patchDraft = (fn) => {
    const next = fn(draft);
    const t = next.tables.find(x => x.id === openId);
    if (!t) return;
    setDet(d => ({
      ...d,
      tables: d.tables.map(x => x.id === openId
        ? { ...x, label: t.name, seats: t.capacity, shape: t.shape, reserve: t.reserve === true, confidence: "high", seatsEstimated: false }
        : x),
    }));
  };
  const removeDraft = () => {
    setDet(d => ({ ...d, tables: d.tables.filter(x => x.id !== openId) }));
    setOpenId(null);
  };

  const sum = detectionSummary(det);
  const fixtureNames = [...new Set((det?.elements || [])
    .map(el => venueElement(el.kind)?.label || el.label).filter(Boolean))].slice(0, 6);
  const open = draft?.tables.find(t => t.id === openId);
  // 187d — a fixture is fixed on the detection, like a table.
  const openFixture = det?.elements?.find(el => el.id === openFixtureId);
  const patchFixture = (patch) => setDet(d => ({ ...d, elements: d.elements.map(el => el.id === openFixtureId ? { ...el, ...patch } : el) }));
  const removeFixture = () => { setDet(d => ({ ...d, elements: d.elements.filter(el => el.id !== openFixtureId) })); setOpenFixtureId(null); };

  return (
    <>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} data-testid="hall-map-file" />
      {prominent ? (
        <button type="button" className={styles.bigBtn} onClick={pickMap} data-tour="tables.map">
          <Icon name="building" size={20} />
          {/* 174 — "✦ AI" on the button that runs the map reading (164: AI
              that does the work for the host is marked; owner "כן", 13.12). */}
          <span><b>יש לכם מפה מהאולם? <AiTag /></b><small>העלו אותה, ונבנה את האולם בדיוק כמוה — שולחנות, מספרים, רחבה ובמה</small></span>
        </button>
      ) : (
        <button type="button" className={styles.smallBtn} onClick={pickMap} data-tour="tables.map">
          <Icon name="building" size={15} />
          {(ev.floorPlan?.aspect && hadTables) ? "מפה חדשה מהאולם" : "העלו את מפת האולם"}
          <AiTag />
        </button>
      )}

      <dialog ref={dlgRef} className={styles.dialog} aria-label="מפת האולם שזוהתה"
        onCancel={e => { e.preventDefault(); if (phase === "review") close(); }}>
        {phase === "reading" && (
          <div className={styles.reading} role="status">
            <span className={styles.spinner} aria-hidden="true" />
            <b>קוראים את המפה…</b>
            <span>מזהים את השולחנות, המספרים, הרחבה והבמה. זה לוקח עד דקה וחצי.</span>
          </div>
        )}

        {phase === "review" && draft && (
          <div className={styles.review}>
            <div className={styles.head}>
              <h2 className={styles.title}>ככה זיהינו את האולם — נכון?</h2>
              <button type="button" className={styles.close} onClick={close} aria-label="סגירה">✕</button>
            </div>
            <p className={styles.summary}>
              <b>{sum.tables === 1 ? "שולחן אחד" : `${sum.tables} שולחנות`}</b>
              {" · "}{sum.seats} מקומות
              {fixtureNames.length > 0 && <> · {fixtureNames.join(", ")}</>}
            </p>
            {sum.unsure > 0 && (
              <p className={styles.unsure}>
                {sum.unsure === 1 ? "שולחן אחד מסומן" : `${sum.unsure} שולחנות מסומנים`} — לא היינו בטוחים בהם. לחצו כדי לבדוק.
              </p>
            )}
            {det.note && <p className={styles.note}>{det.note}</p>}

            <div className={styles.preview}>
              <HallMap ev={draft} seatedAt={tid => (draft.guests || []).reduce((n, g) => n + (draft.seating?.[g.id] === tid ? (g.count || 1) : 0), 0)}
                onOpen={setOpenId} onOpenFixture={setOpenFixtureId} flagged={flagged} fitHeight={previewH} />
            </div>
            <p className={styles.hint}>מספר, מקומות או צורה לא נכונים? לחצו על השולחן ותקנו. גם רחבה, במה או כל סימון אחר — לוחצים ומתקנים.</p>

            {hadTables && (
              <fieldset className={styles.mode}>
                <legend>באולם כבר {ev.tables.length === 1 ? "יש שולחן אחד" : `יש ${ev.tables.length} שולחנות`}</legend>
                <label>
                  <input type="radio" name="hall-mode" checked={replace} onChange={() => setReplace(true)} />
                  {ev.tables.length === 1 ? "להחליף אותו במה שזוהה" : "להחליף אותם במה שזוהה"}
                  {seatedNow > 0 && <small> — {seatedNow} מקומות שכבר שובצו יחזרו לרשימת הממתינים</small>}
                </label>
                <label>
                  <input type="radio" name="hall-mode" checked={!replace} onChange={() => setReplace(false)} />
                  להוסיף את מה שזוהה לשולחנות שיש
                </label>
              </fieldset>
            )}

            <div className={styles.foot}>
              <button type="button" className={base.btnPrimary} onClick={confirmHall}>✓ נכון — בנו את האולם</button>
              <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => fileRef.current?.click()}>
                לא נכון — תמונה אחרת
              </button>
            </div>
          </div>
        )}
      </dialog>

      {needsAccount && <MapNeedsAccount onClose={() => setNeedsAccount(false)} />}
      {open && (
        <TableSheet key={open.id} table={open} index={draft.tables.indexOf(open)} ev={draft} seated={0}
          patchEvent={patchDraft} onDelete={removeDraft} onClose={() => setOpenId(null)} />
      )}
      {openFixture && (
        <FixtureSheet key={openFixture.id} el={openFixture} onChange={patchFixture} onDelete={removeFixture}
          onClose={() => setOpenFixtureId(null)} />
      )}
    </>
  );
}
