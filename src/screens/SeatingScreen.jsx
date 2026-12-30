import { useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { COMPANY, messageSignature } from "../data/company.js";
import { renderTemplate, whatsappLink } from "../data/messageSequence.js";
import Icon from "../components/ui/Icon.jsx";
import { useNavigate } from "react-router-dom";
import {
  DndContext, DragOverlay,
  useDroppable,
  useSensor, useSensors,
  MeasuringStrategy,
} from "@dnd-kit/core";
import { RowMouseSensor, RowTouchSensor } from "../components/seating/rowSensors.js";
import { pointerThenOverlap } from "../components/seating/collision.js";
import { autoRunMessage, waitingReason, waitingShortfall } from "../logic/autoRunMessage.js";
import { autoAssign, computeViolations } from "../logic/seating.js";
import { autoAssignAsync } from "../logic/autoAssignAsync.js";
import { seatingPrefsOf } from "../utils/groupPrefs.js";
import { contradictedPairs } from "../logic/constraintConflicts.js";
import { canSeatMore } from "../utils/featureGates.js";
import { usePlan } from "../hooks/usePlan.js";
import { track, EVENTS } from "../lib/analytics.js";
import { generateSuggestions, computeQualityScore } from "../logic/seatingAnalysis.js";
import { exportToExcel } from "../utils/exportHelpers.js";
import { fetchEventGifts } from "../utils/publicTokens.js";
import { getSideLabel, getSideLabels, guestCompanionNames, seatingTotals } from "../utils/eventHelpers.js";
import { arrivalTotals } from "../utils/arrival.js";
import { fmtDate } from "../utils/dateFormat.js";
import { buildGuestCardUrl } from "../utils/guestCard.js";
import Banner from "../components/feedback/Banner.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import SideDot from "../components/ui/SideDot.jsx";
import StatPill from "../components/ui/StatPill.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import { useShareGate } from "../components/share/useShareGate.jsx";
import SuggestionsPanel from "../components/seating/SuggestionsPanel.jsx";
import TableCard from "../components/seating/TableCard.jsx";
import WaitingList from "../components/seating/WaitingList.jsx";
import { useMediaQuery } from "../hooks/useMediaQuery.js";
import { refocusAfterRemoval } from "../components/seating/useDeferredSelect.js";
import { tableLabel } from "../components/seating/tableLabel.js";
import { tableCardKeys } from "../components/seating/tableCardKeys.js";
import { buildStep, BUILD_STEP_COUNT } from "../data/eventAreas.js";
import base from "../styles/screenBase.module.css";
import styles from "./SeatingScreen.module.css";
import { dndAnnouncements, DND_SCREEN_READER_INSTRUCTIONS } from "../utils/dndAnnouncements.js";
import { tablesInOrder, isReserve } from "../utils/tableOrder.js";

function DroppableWrapper({ id, children }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return children({ ref: setNodeRef, isOver });
}

const MAX_UNDO = 20;

// Violations listed before "הציגו את כל N" (192 SEAT-01) — one on a phone,
// where each one carries its fix on a second line (~150px) and the card sits
// between the run button and the board. Two kept the tables 2.1 screens below
// the run card on the audit's own event (verifier); the over-full tables are
// also marked red on their cards.
const VIOL_SHOWN = 3;
const VIOL_SHOWN_NARROW = 1;

// The assistant's items that restate a violation (192 M-04) — shown in the
// violations card, with their fix, instead of a second time in the assistant.
const VIOL_MIRRORS = ["overloaded", "together_violated", "apart_violated"];

// One shared empty array, so a table with nobody at it hands the memoised card
// the same reference every render instead of a fresh [] that defeats the memo.
const EMPTY_GUESTS = [];

// Drop on blank space means "never mind" — see components/seating/collision.js.
const collisionStrategy = pointerThenOverlap;

// Table cards expand/collapse and the waiting list re-flows mid-drag, so
// droppable rects measured once at drag start go stale — re-measure always.
const measuringConfig = { droppable: { strategy: MeasuringStrategy.Always } };

/* These two used to be object literals written inline in the useSensors() call,
   and that quietly cost more than anything else on this screen. dnd-kit's
   useSensor memoises on [sensor, options], so a fresh literal every render
   produced a fresh sensor descriptor, a fresh sensors array, fresh `activators`
   and therefore a NEW InternalContext value. useDraggable and useDroppable both
   read that context — and a context change re-renders a consumer straight
   THROUGH React.memo. Measured: every one of the 40 cards and every mounted
   guest row re-rendered on every click, memo or no memo. Hoisting them out is
   what makes the memo on TableCard real. */
const POINTER_ACTIVATION = { activationConstraint: { distance: 5 } };
const TOUCH_ACTIVATION   = { activationConstraint: { delay: 250, tolerance: 5 } };

export default function SeatingScreen({ activeEvent: ev, patchEvent, go, showToast }) {
  const navigate = useNavigate();
  // usePlan(ev), not usePlan(). The package belongs to THIS event: ₪690 buys
  // one wedding, not the account. Passing the event object and not `ev.id` is
  // load-bearing — a purchase references `ev.cloudId`.
  const { plan } = usePlan(ev);
  const { confirm, dialog } = useConfirm();
  // The per-guest WhatsApp message carries the guest's entry card link, which
  // does not open for an event that lives only in this browser (3.10).
  const { guard, gate } = useShareGate();
  // Which table cards are open. A Set, not a single id: opening one table used
  // to close whichever other table was open, which is exactly what the host
  // complained about after running a real event. Nothing closes a card except
  // the host clicking that card, "סגרו הכל", or leaving the screen.
  const [expandedIds, setExpandedIds]       = useState(() => new Set());
  const [activeId, setActiveId]             = useState(null);
  const [seatingHistory, setSeatingHistory] = useState([]);
  const [printMode, setPrintMode]           = useState("full");
  const [printing,  setPrinting]            = useState(false);
  // Bumped every time the plan is computed. Used as a React key on the table
  // glyphs so they remount and replay their fill — the one moment in this
  // product where something genuinely happens, and until now it just appeared.
  const [runKey, setRunKey]                 = useState(0);
  const [violAll, setViolAll]               = useState(false);
  const [waOpen, setWaOpen]                 = useState(false);
  // Waiting list beside the tables, not above them (192 SEAT-05, M-21).
  const wide   = useMediaQuery("(min-width: 1000px)");   // = the CSS breakpoint
  const coarse = useMediaQuery("(pointer: coarse)");
  const narrow = useMediaQuery("(max-width: 560px)");
  const violShown = narrow ? VIOL_SHOWN_NARROW : VIOL_SHOWN;

  const sensors = useSensors(
    // MouseSensor, not PointerSensor: a pointer sensor also fires for a
    // FINGER, after 5px — so an ordinary swipe that started on a guest's name
    // became a drag, the page did not scroll, and a swipe ending over a table
    // seated the guest there (fifth review 30.9). A finger now needs the
    // TouchSensor's long-press; a swipe scrolls.
    // Row* variants: a press on a control inside the row is not a drag.
    useSensor(RowMouseSensor, POINTER_ACTIVATION),
    useSensor(RowTouchSensor, TOUCH_ACTIVATION),
  );

  // Hebrew announcements that name the guest and the table, not dnd-kit's
  // English "Draggable item <uuid>" (fourth review 30.9).
  const dndA11y = useMemo(() => ({
    announcements: dndAnnouncements(ev.guests, ev.tables, ev.seating),
    screenReaderInstructions: DND_SCREEN_READER_INSTRUCTIONS,
  }), [ev.guests, ev.tables, ev.seating]);

  const violations = useMemo(() =>
    computeViolations(ev.guests, ev.tables, ev.constraints, ev.seating),
    [ev.guests, ev.tables, ev.constraints, ev.seating]
  );

  const qualityScore = useMemo(() =>
    computeQualityScore(ev.guests, ev.tables, ev.constraints, ev.seating, violations),
    [ev.guests, ev.tables, ev.constraints, ev.seating, violations]
  );

  const suggestions = useMemo(() =>
    generateSuggestions(ev.guests, ev.tables, ev.constraints, ev.seating, qualityScore, {
      lockedGuestIds: ev.lockedGuests || [],
      lockedTableIds: ev.lockedTables || [],
      sideLabels:     getSideLabels(ev),
    }),
    // getSideLabels(ev) reads exactly five fields — sideLabels, type,
    // coupleType, brideName, groomName — and all five are listed. Depending on
    // `ev` itself, as the rule wants, would rerun this whole analysis on every
    // unrelated edit to the event, which on a 400-guest plan is the difference
    // between a responsive screen and a stuttering one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ev.guests, ev.tables, ev.constraints, ev.seating, qualityScore, ev.lockedGuests, ev.lockedTables, ev.type, ev.brideName, ev.groomName, ev.sideLabels, ev.coupleType]
  );

  const lockedGuestsSet = useMemo(() => new Set(ev.lockedGuests || []), [ev.lockedGuests]);
  const lockedTablesSet = useMemo(() => new Set(ev.lockedTables || []), [ev.lockedTables]);
  // An "apart" pair that shares a locked table — or two locked guests — cannot
  // be separated by a recompute; it keeps both where they are (fourth review).
  const lockBlocked = (v) => v.type === "apart" && (
    lockedTablesSet.has(v.tableIdA) || (lockedGuestsSet.has(v.guestA) && lockedGuestsSet.has(v.guestB)));

  // A pair whose rules contradict each other — "together" through a chain and
  // "apart" (192 SEAT-07). No run can keep them all, so the card must not
  // send the host to "חשבו מחדש" for it, round and round.
  const contra = useMemo(() => contradictedPairs(ev.constraints), [ev.constraints]);
  const contradicted = (v) => (v.type === "together" || v.type === "apart") && contra.has(v.guestA + "|" + v.guestB);

  /* One list of problems, not two (192 M-04). The assistant's critical items
     were these same violations again ("שולחן 4 חורג מהקיבולת" under
     "שולחן 4: 11 מושבים על 10 מקומות"), so they live in the violations card
     now: each row carries its one-tap fix when the assistant has one, and the
     assistant keeps the rest. */
  const fixFor = useMemo(() => {
    const m = new Map();
    // Every mirror, not only the one-tap ones: "העבירו אורחים ידנית…" for a
    // table no single guest can relieve was the assistant's only word on it,
    // and the filter below takes it out of the assistant.
    for (const s of suggestions) if (VIOL_MIRRORS.includes(s.type)) m.set(s.id, s);
    return m;
  }, [suggestions]);
  // The floating assistant (195.5) lists them all, the violations' own fixes
  // included: its button says "2 בעיות", and a tap that showed none of the
  // two would be a dead end. The card above the board keeps them in place.
  const violationFix = (v) => fixFor.get(
    v.type === "capacity" ? "overloaded_" + v.tableId
      : (v.type === "together" ? "together_" : "apart_") + v.guestA + "_" + v.guestB);
  // "חשבו מחדש" can help only with what is not pinned by a lock or a contradiction.
  const rerunHelps = violations.some(v => !lockBlocked(v) && !contradicted(v));

  // These three feed the memoised table cards. Recomputing them into fresh
  // arrays on every render would change every card's props on every keystroke
  // and defeat the memo, so they are memoised on the data they actually read.
  const activeGuests   = useMemo(() => ev.guests.filter(g => g.rsvp !== "declined"), [ev.guests]);
  const declinedGuests = useMemo(() => ev.guests.filter(g => g.rsvp === "declined"), [ev.guests]);
  const unassigned     = useMemo(() => activeGuests.filter(g => !ev.seating[g.id]), [activeGuests, ev.seating]);
  // nAssigned counts every seated row (declined included) — it drives the
  // "recompute / clear" confirmations, which really do act on all of them.
  const nAssigned      = ev.guests.filter(g => ev.seating[g.id]).length;
  // A shortage the waiting list keeps saying while it lasts (192 SEAT-06) —
  // the run's toast was gone in six seconds.
  // The same chairs the run's toast counts (chairGap), so the two agree.
  const shortfall      = useMemo(() => waitingShortfall({
    waiting: unassigned, allGuests: ev.guests, tables: ev.tables, seating: ev.seating,
    lockedTables: ev.lockedTables || [], reserveTables: ev.tables.filter(isReserve).map(t => t.id),
  }), [unassigned, ev.guests, ev.tables, ev.seating, ev.lockedTables]);
  // Displayed counters are active-only on BOTH sides, so a declined-but-seated
  // guest can't inflate the numerator into "6/5" records or "19/17" seats.
  const {
    assignedRecords: nActiveAssigned,
    totalRecords:    nActiveTotal,
    assignedSeats:   nAssignedSeats,
    totalSeats,
  } = seatingTotals(ev.guests, ev.seating);
  const totalCap       = ev.tables.reduce((s, t) => s + t.capacity, 0);
  const allSeated      = activeGuests.length > 0 && activeGuests.every(g => ev.seating[g.id]);
  const noProblems     = violations.length === 0;
  const noTables       = ev.tables.length === 0;
  const noGuests       = activeGuests.length === 0;

  // getSideLabel(ev, …) reads exactly the five fields listed — same argument as
  // the `suggestions` memo above. Depending on `ev` itself would hand every
  // table card a new callback on every unrelated edit.
  const sideLabel = useCallback(
    s => getSideLabel(ev, s),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ev.type, ev.coupleType, ev.brideName, ev.groomName, ev.sideLabels]
  );

  // One pass over the guests instead of one filter per table. At 40 tables and
  // 400 guests the old `tableGuests(id)` cost 16,000 comparisons per render,
  // and it also handed every card a brand-new array, which is what a memoised
  // card cannot survive. Row order inside a table is unchanged: both walk
  // ev.guests in order.
  const guestsByTable = useMemo(() => {
    const m = new Map(ev.tables.map(t => [t.id, []]));
    for (const g of ev.guests) {
      const tid = ev.seating[g.id];
      if (tid && m.has(tid)) m.get(tid).push(g);
    }
    return m;
  }, [ev.guests, ev.tables, ev.seating]);

  // Chairs taken, not rows listed: a guest who declined after being seated
  // (data from before סב7) stays visible on the card so the host can see it,
  // but holds no chair — the same rule as computeViolations, the export and
  // seatingTotals (RG10c). Counting them made the card say "full" while the
  // venue's printout said there was room.
  const seatsByTable = useMemo(() => {
    const m = new Map();
    for (const [tid, gs] of guestsByTable)
      m.set(tid, gs.reduce((s, g) => s + (g.rsvp === "declined" ? 0 : (g.count || 1)), 0));
    return m;
  }, [guestsByTable]);

  const tableGuests = tid => guestsByTable.get(tid) || [];
  // What goes on PAPER for the venue: who is actually coming (as the export).
  const printGuests = tid => tableGuests(tid).filter(g => g.rsvp !== "declined");

  const buildWhatsAppTableMsg = (g) => {
    const tid   = ev.seating[g.id];
    if (!tid) return null;
    const table = ev.tables.find(t => t.id === tid);
    if (!table) return null;
    // Personal entry card — the QR on it is what the door scanner reads, so the
    // message is also what makes check-in scanning usable at all.
    const cardUrl = buildGuestCardUrl(window.location.origin, ev.tokens?.invite, g, table);
    const cardLine = cardUrl
      ? `\n\nכרטיס הכניסה האישי שלכם (הציגו בכניסה):\n${cardUrl}`
      : "";
    // "ב{{אירוע}}" through renderTemplate: it falls back to "האירוע" for an
    // unnamed event (the raw `ב${ev.name || "האירוע"}` produced "בהאירוע"
    // because normalizeEvent defaults name to "") and it absorbs the definite
    // article, so "החתונה של דנה" reads "בחתונה של דנה" and not "בהחתונה".
    const msg = renderTemplate(
      `שלום {{שם}} 👋\n\nב{{אירוע}} תשבו ב*${tableLabel(table)}*.${cardLine}\n\nנשמח לראותכם! 🎉`,
      { event: ev, guest: g, table }
    ) + messageSignature();
    return whatsappLink(g.phone, msg);
  };

  const whatsappBulkCount = activeGuests.filter(g =>
    ev.seating[g.id] && g.phone && g.phone.replace(/\D/g, "")
  ).length;

  const tableSeats  = tid => seatsByTable.get(tid) || 0;

  const violatedTables = useMemo(() => new Set(
    violations.flatMap(v => [v.tableA, v.tableB]).filter(Boolean)
  ), [violations]);

  const activeGuest = activeId ? ev.guests.find(g => g.id === activeId) : null;

  const pushHistory = () => {
    setSeatingHistory(h => [...h.slice(-(MAX_UNDO - 1)), ev.seating]);
  };

  /* The run is seconds of work on a phone at 1,000 rows (192 P-04), and it
     ran synchronously inside the click: the button stayed "חשבו מחדש", nothing
     moved, and the confirm dialog stayed painted, frozen, for the whole
     computation. Now the button says it is working and the page paints that
     before the work starts. */
  const [running, setRunning] = useState(false);
  const nextPaint = () => new Promise(r => {
    const later = () => setTimeout(r, 0);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(later); else later();
  });

  const runAuto = async () => {
    if (running) return;
    if (noTables) { showToast("יש להגדיר שולחנות תחילה", "err"); return; }
    if (noGuests) { showToast("יש להוסיף אורחים תחילה", "err"); return; }
    /* THE seat ceiling, at the one entry point it belongs at. It had none.
     *
     * `canSeatMore` was written for exactly this and then wired nowhere — zero
     * call sites in src/ — while the pricing page stated the cap as a fact
     * ("הושבה אוטומטית עד 200 איש") and charged ₪690 for a group titled
     * "ההושבה — בלי תקרה". Nothing in the running app treated a 600-person free
     * event differently from a paid one, so the paid tier's first group was
     * selling the removal of a limit that did not exist.
     *
     * Like every other gate here this is inert while PLAN_GATES_ENFORCED is
     * false — `allowed` is true for everyone today. It is wiring, not a decision
     * about what free includes: the decision is in planConfig.js and the switch
     * is one line in featureGates.js. What it buys is that the switch now means
     * something for this feature instead of nothing. */
    const seatGate = canSeatMore(plan, ev.guests);
    if (!seatGate.allowed) {
      showToast(seatGate.reason || "ההושבה האוטומטית אינה זמינה בחבילה הנוכחית", "warn");
      return;
    }
    if (nAssigned > 0 && !await confirm(
      "לחשב מחדש את ההושבה?\n\n" +
      nAssigned + " שיבוצים קיימים יוחלפו (אורחים נעולים ישמרו במקומם).\n" +
      "ניתן לבטל עד 20 פעולות אחרי ההרצה.",
      { danger: true, confirmLabel: "חשבו מחדש" }
    )) return;
    setRunning(true);
    await nextPaint();
    try { await runAutoNow(); } finally { setRunning(false); }
  };

  const runAutoNow = async () => {
    pushHistory();
    // A locked TABLE has to pin its occupants too, otherwise "recompute" quietly
    // scattered them — the lock only ever reached the suggestions engine.
    const lockedGuestIds = new Set(ev.lockedGuests || []);
    const lockedSeating  = Object.fromEntries(
      Object.entries(ev.seating).filter(
        ([id, tid]) => lockedGuestIds.has(id) || lockedTablesSet.has(tid)
      )
    );
    // A locked table can be holding a guest who has since declined. autoAssign
    // only charges capacity for guests it is handed, so that occupied seat has
    // to be passed in too — otherwise the table silently overbooks.
    const seatedDeclined = declinedGuests.filter(g => lockedSeating[g.id]);
    // The venue sketch, when there is one. A family too big for one table then
    // spills to the table NEXT TO them instead of to whichever table happens to
    // be emptiest — see the `positions` note on autoAssign. Without a sketch
    // this is undefined and nothing about the result changes.
    // 188 (owner 11.12): a reserve table is the venue's spare — the engine
    // never fills it on its own. It is closed for this run, exactly like a
    // locked table, and offered below only if someone is left standing.
    const reserveIds = ev.tables.filter(isReserve).map(t => t.id);
    // In a worker (192 P-04): the page stays live while it runs. The board
    // is inert meanwhile (below), so nothing the host does can be overwritten
    // by the result.
    // 160 — the host's group pairs ("אפשר להשלים עם…") and near/far wishes,
    // with the hall's fixtures to measure "near" by.
    const groupPrefs = seatingPrefsOf(ev);
    const newSeating = await autoAssignAsync(
      [...activeGuests, ...seatedDeclined], ev.tables, ev.constraints, lockedSeating,
      ev.floorPlan?.tablePositions, [...(ev.lockedTables || []), ...reserveIds], groupPrefs
    );
    patchEvent(e => Object.assign({}, e, { seating: newSeating }));
    // Count only active rows: the declined passengers above are in newSeating
    // but were never candidates, and counting them reported "all seated" while
    // a real guest was still standing.
    const placed = activeGuests.filter(g => newSeating[g.id]).length;
    /* The step the product exists for (checklist 18). Counts only, never a
       name: `placed` and `of` say whether the engine finished the job, which
       is the question, and a guest's name would say nothing extra while
       putting a real person into a third-party tool. */
    track(EVENTS.SEATING_RUN, { placed, of: activeGuests.length, tables: ev.tables.length });
    const missed = activeGuests.length - placed;
    // "Everything seated ✓" over an "apart" pair still at one locked table
    // told the host the job was done (fourth review 30.9). Say what is left.
    const left = computeViolations(ev.guests, ev.tables, ev.constraints, newSeating).length;
    // The reason someone is left standing, and its fix (autoRunMessage.js).
    const msg = autoRunMessage({
      active: activeGuests, allGuests: ev.guests, tables: ev.tables, seating: newSeating,
      lockedTables: ev.lockedTables || [], reserveTables: reserveIds, constraints: ev.constraints, violations: left,
    });
    showToast(msg.text, msg.variant === "ok" ? undefined : msg.variant);
    // 188 — someone is left standing and the reserve has room: ask, in so many
    // words. Never seated there without the host's yes ("לעולם לא ממלאת רזרבה
    // בלי אישור מפורש"); "wait" leaves them on the waiting list while the host
    // talks to the venue about more regular tables.
    if (missed > 0 && reserveIds.length) {
      // Work out who the reserve would take BEFORE asking (192 SEAT-06). The
      // question used to say "45 places are missing, the reserve has 10 free —
      // seat THEM there?", which promised all 45; it took 9 records, said
      // "✓", and the 35 still standing were mentioned nowhere.
      const withReserve = await autoAssignAsync([...activeGuests, ...seatedDeclined], ev.tables, ev.constraints, newSeating,
        ev.floorPlan?.tablePositions, ev.lockedTables || [], groupPrefs);
      const gained = activeGuests.filter(g => withReserve[g.id] && !newSeating[g.id]);
      if (gained.length > 0) {
        // In agreement with one (192 r3): "מקום אחד", not "1 מקומות"; "יש לה
        // מקום", not "יש מקום לה"; "רשומה אחת תישאר ממתינה"; "אותה".
        const seats = (list) => { const n = list.reduce((k, g) => k + (g.count || 1), 0); return n === 1 ? "מקום אחד" : `${n} מקומות`; };
        const still = missed - gained.length;
        setRunning(false);   // the question is the host's turn, not work
        const yes = await confirm(
          `${missed === 1 ? "רשומה אחת נשארה" : `${missed} רשומות נשארו`} בלי שולחן (${seats(activeGuests.filter(g => !newSeating[g.id]))}). ` +
          `בשולחנות הרזרבה ${still === 0 ? (missed === 1 ? "יש לה מקום" : "יש מקום לכולן") : `יש מקום ל-${gained.length} מתוך ${missed}`} (${seats(gained)})` +
          (still === 0 ? "." : still === 1 ? ", ועוד רשומה אחת תישאר ממתינה גם אז." : `, ועוד ${still} רשומות יישארו ממתינות גם אז.`) + "\n\n" +
          `${gained.length === 1 ? "להושיב אותה" : "להושיב אותן"} בשולחנות הרזרבה — או לחכות, למשל עד שתדברו עם האולם על שולחנות נוספים?`,
          { confirmLabel: "להושיב בשולחנות הרזרבה", cancelLabel: "לחכות — אדבר עם האולם" });
        if (yes) {
          // Its own step in the undo history (192 SEAT-13): one "בטלו" takes
          // back the reserve, a second one the run.
          setSeatingHistory(h => [...h.slice(-(MAX_UNDO - 1)), newSeating]);
          patchEvent(e => Object.assign({}, e, { seating: withReserve }));
          const seated = `${gained.length === 1 ? "רשומה אחת הושבה" : `${gained.length} רשומות הושבו`} בשולחנות הרזרבה`;
          if (still > 0) {
            const waiting = activeGuests.filter(g => !withReserve[g.id]);
            showToast(`${seated}. ${still === 1 ? "אחת עדיין ממתינה" : `${still} עדיין ממתינות`} — ` + waitingReason({
              waiting, allGuests: ev.guests, tables: ev.tables, seating: withReserve,
              lockedTables: ev.lockedTables || [], reserveTables: reserveIds, constraints: ev.constraints }), "warn");
          } else {
            showToast(`${seated} ✓`);
          }
        } else {
          showToast("ההושבה ממתינה — מי שלא נכנס נשאר ברשימת הממתינים. כשיתווספו שולחנות, הריצו שוב.", "warn");
        }
      }
    }
    // Deliberately NOT collapsing the open cards. A recompute is the moment the
    // host most wants to look at what changed, and closing what they opened is
    // the behaviour they asked to have removed.
    setRunKey(k => k + 1);
    // And take them TO it (136 stage D: "אחרי הושבה אוטומטית — לגלול
    // לתוצאה"): the button sits above the fold and the result below it. The
    // waiting list when someone did not fit — that is what needs them — else
    // the tables. After the render, so the panel exists.
    // The timer is cleared if the screen goes first: it fired after the
    // screen (and, in a test, the whole page) was gone (CI, 12.12).
    clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const target = missed > 0 ? waitingRef.current : tablesRef.current;
      if (!target) return;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }, 80);
  };

  const clearAll = async () => {
    if (!await confirm(
      "לנקות את כל ההושבה?\n\n" +
      "כל " + nAssigned + " הרשומות המשובצות יחזרו לרשימת הממתינים.\n" +
      "ניתן לשחזר בלחיצה על \"בטלו\" — אך לא לאחר יציאה מהמסך.",
      { danger: true, confirmLabel: "נקו הכל" }
    )) return;
    pushHistory();
    patchEvent(e => Object.assign({}, e, { seating: {} }));
    showToast("ההושבה נוקתה — " + nAssigned + " רשומות ממתינות לשיבוץ");
  };

  /* What the card callbacks read when they RUN, so they do not have to be
     rebuilt on every seat change. They depended on ev.seating, and a new
     onAssign / onClearTable on every assignment re-rendered every memoised
     table card on the board (192 P-02). */
  const latest = useRef(null);
  useLayoutEffect(() => {
    latest.current = { ev, guestsByTable, lockedGuestsSet, lockedTablesSet, unassigned, seatsByTable };
  });
  const getWaiting = useCallback(() => latest.current?.unassigned || [], []);
  const getSeats   = useCallback((tid) => latest.current?.seatsByTable.get(tid) || 0, []);

  const assignGuest = useCallback((guestId, tableId) => {
    const before = latest.current.ev.seating;
    setSeatingHistory(h => [...h.slice(-(MAX_UNDO - 1)), before]);
    patchEvent(e => {
      const s = Object.assign({}, e.seating);
      if (!tableId) delete s[guestId];
      else s[guestId] = tableId;
      return Object.assign({}, e, { seating: s });
    });
  }, [patchEvent]);

  // ── Expansion, one card at a time ─────────────────────────────────────────
  // Keyed on the CARD, not on `table.id`. Two tables carrying one id is data
  // this screen can be handed (a cloud round-trip, an import, a hand-edited
  // store — nothing in the app mints it), and keyed on the id those two cards
  // shared one entry in this Set and opened and closed as one. See
  // tableCardKeys().
  // Shown by number (owner 11.12), whatever order they were made in.
  const tablesShown = useMemo(() => tablesInOrder(ev.tables), [ev.tables]);
  const tableIndex  = useMemo(() => new Map(tablesShown.map((t, i) => [t.id, i])), [tablesShown]);
  const cardKeys = useMemo(() => tableCardKeys(tablesShown), [tablesShown]);
  const toggleTable = useCallback((cardKey) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(cardKey)) next.delete(cardKey);
      else next.add(cardKey);
      return next;
    });
  }, []);
  const expandAllTables   = () => setExpandedIds(new Set(cardKeys));
  const collapseAllTables = () => setExpandedIds(new Set());
  const nExpanded  = cardKeys.filter(k => expandedIds.has(k)).length;
  const allExpanded  = ev.tables.length > 0 && nExpanded === ev.tables.length;
  const noneExpanded = nExpanded === 0;

  /**
   * Rename a table from this screen. There is no sync to build — the name lives
   * once, in ev.tables[].name, and the tables screen edits the same field.
   * Returns false when the name was rejected, so the card keeps the input open.
   */
  const renameTable = useCallback((tableId, rawName) => {
    const name    = (rawName || "").trim();
    const current = ev.tables.find(t => t.id === tableId);
    if (!current) return true;
    if (name === (current.name || "")) return true;      // nothing changed
    if (!name) { showToast("שם השולחן לא יכול להיות ריק", "err"); return false; }
    // Two tables answering to one name is not cosmetic: the WhatsApp message,
    // the printed entry card and the violation list all address a table BY NAME.
    if (ev.tables.some(t => t.id !== tableId && (t.name || "").trim() === name)) {
      showToast("כבר קיים שולחן בשם \"" + name + "\" — בחרו שם אחר", "err");
      return false;
    }
    patchEvent(e => Object.assign({}, e, {
      tables: e.tables.map(t => t.id === tableId ? Object.assign({}, t, { name }) : t),
    }));
    showToast("שם השולחן שונה ל\"" + name + "\" ✓");
    return true;
  }, [ev.tables, patchEvent, showToast]);

  const undo = () => {
    if (seatingHistory.length === 0) return;
    const prev = seatingHistory[seatingHistory.length - 1];
    setSeatingHistory(h => h.slice(0, -1));
    patchEvent(e => Object.assign({}, e, { seating: prev }));
    showToast("השינוי בוטל ✓");
  };

  // Locking said nothing (192 SEAT-10): the icon changed and that was all.
  const toggleGuestLock = useCallback((guestId) => {
    const g = ev.guests.find(x => x.id === guestId);
    const was = lockedGuestsSet.has(guestId);
    patchEvent(e => {
      const locked = new Set(e.lockedGuests || []);
      if (locked.has(guestId)) locked.delete(guestId);
      else locked.add(guestId);
      return Object.assign({}, e, { lockedGuests: [...locked] });
    });
    const name = g?.name || "האורח";
    showToast(was
      ? `הנעילה של ${name} בוטלה — חישוב מחדש יכול להזיז אותו/ה`
      : `${name} נעול/ה במקום — חישוב מחדש לא יזיז אותו/ה`);
  }, [patchEvent, showToast, ev.guests, lockedGuestsSet]);


  /* The counters below the "הגיעו" label used to count ROWS on both sides, and
     a row is a GROUP: at a real event with sixty people in the room this panel
     read "0 / 39". Both sides are SEATS now, with the denominator coming from
     seatingTotals() through arrivalTotals(), so this panel and the door screen
     cannot disagree about what "everyone" means. */
  const arrival     = useMemo(() => arrivalTotals(ev.guests, ev.seating), [ev.guests, ev.seating]);

  const toggleTableLock = useCallback((tableId) => {
    const t = ev.tables.find(x => x.id === tableId);
    const was = lockedTablesSet.has(tableId);
    patchEvent(e => {
      const locked = new Set(e.lockedTables || []);
      if (locked.has(tableId)) locked.delete(tableId);
      else locked.add(tableId);
      return Object.assign({}, e, { lockedTables: [...locked] });
    });
    showToast(was
      ? `הנעילה של ${tableLabel(t)} בוטלה`
      : `${tableLabel(t)} ננעל — חישוב מחדש לא יזיז את היושבים בו`);
  }, [patchEvent, showToast, ev.tables, lockedTablesSet]);

  // Resolves true when the suggestion was applied, false when there was
  // nothing to do or the host said no — the assistant reopens on a "no".
  const handleApplySuggestion = async (suggestion) => {
    const { applyAction } = suggestion;
    if (!applyAction) return false;

    let confirmMsg = "";
    if (applyAction.type === "unassignGuest") {
      confirmMsg = `להחזיר את ${applyAction.guestName} מ${applyAction.tableName} לרשימת הממתינים?`;
    } else if (applyAction.type === "moveGuest") {
      confirmMsg = `להעביר את ${applyAction.guestName} מ${applyAction.fromTableName} ל${applyAction.toTableName}?`;
    } else if (applyAction.type === "swapGuests") {
      confirmMsg = `להחליף בין ${applyAction.guestAName} (${applyAction.tableAName}) ל${applyAction.guestBName} (${applyAction.tableBName})?`;
    } else if (applyAction.type === "seatUnassigned") {
      confirmMsg = `לשבץ אוטומטית את ${applyAction.count} הרשומות שנותרו? השיבוצים הקיימים יישמרו במקומם.`;
    }

    if (!await confirm(confirmMsg)) return false;

    pushHistory();

    if (applyAction.type === "unassignGuest") {
      patchEvent(e => {
        const s = Object.assign({}, e.seating);
        delete s[applyAction.guestId];
        return Object.assign({}, e, { seating: s });
      });
      showToast(applyAction.guestName + " חזר/ה לרשימת הממתינים ✓");
    } else if (applyAction.type === "moveGuest") {
      patchEvent(e => {
        const s = Object.assign({}, e.seating, { [applyAction.guestId]: applyAction.toTableId });
        return Object.assign({}, e, { seating: s });
      });
      showToast(applyAction.guestName + " הועבר ל" + applyAction.toTableName + " ✓");
    } else if (applyAction.type === "swapGuests") {
      patchEvent(e => {
        const s = Object.assign({}, e.seating, {
          [applyAction.guestAId]: applyAction.tableBId,
          [applyAction.guestBId]: applyAction.tableAId,
        });
        return Object.assign({}, e, { seating: s });
      });
      showToast(applyAction.guestAName + " ו" + applyAction.guestBName + " הוחלפו ✓");
    } else if (applyAction.type === "seatUnassigned") {
      // Fill only the still-unseated active guests, preserving every current
      // placement. autoAssign counts capacity only for guests it receives, so
      // we must also pass any declined-but-seated guest (kept locked via the
      // base) — otherwise their occupied seat is hidden and the table overbooks.
      const seatedDeclined = declinedGuests.filter(g => ev.seating[g.id]);
      const guestsForFill  = [...activeGuests, ...seatedDeclined];
      // Reserve tables stay closed here too (188): only the host's own "yes"
      // after a full run seats anyone there.
      const newSeating = autoAssign(guestsForFill, ev.tables, ev.constraints, ev.seating,
                                    ev.floorPlan?.tablePositions, [...(ev.lockedTables || []), ...ev.tables.filter(isReserve).map(t => t.id)],
                                    seatingPrefsOf(ev));
      patchEvent(e => Object.assign({}, e, { seating: newSeating }));
      // Report the remainder too (192 SEAT-06): "37 רשומות שובצו ✓" while 23
      // of the 60 were still waiting.
      const added = unassigned.filter(g => newSeating[g.id]).length;
      const left  = unassigned.filter(g => !newSeating[g.id]);
      const why   = () => waitingReason({ waiting: left, allGuests: ev.guests, tables: ev.tables, seating: newSeating,
        lockedTables: ev.lockedTables || [], reserveTables: ev.tables.filter(isReserve).map(t => t.id), constraints: ev.constraints });
      if (added > 0 && !left.length) showToast((added === 1 ? "רשומה אחת שובצה" : `כל ${added} הרשומות שובצו`) + " ✓");
      else if (added > 0) showToast(`שובצו ${added} מתוך ${unassigned.length} — ${left.length === 1 ? "אחת עדיין ממתינה" : `${left.length} עדיין ממתינות`}. ` + why(), "warn");
      else showToast("לא שובצה אף רשומה — " + why(), "err");
    }
    return true;
  };

  /* The export reads the DECLARED gifts first (checklist 92), because the gift
     sheet it used to write was built from `g.giftAmount`, which nothing writes
     — every row printed ₪0. The declarations live in the `gifts` table under the
     event's CLOUD id, so an event that never synced simply has none to add.
     A failed read does not block the file — the seating is what the host came
     for — but it is SAID, rather than the sheet quietly going missing on the
     morning the host needed it. */
  const handleExport = async () => {
    let declared = [];
    if (ev.cloudId) {
      try {
        declared = await fetchEventGifts(ev.cloudId);
      } catch {
        showToast("הקובץ ירד בלי גיליון המתנות — לא הצלחנו לקרוא אותן. נסו שוב", "warn");
      }
    }
    await exportToExcel(ev, sideLabel, violations, declared);
  };

  // Leaving the screen inside those 200ms cancels the print: it would have
  // printed whatever screen came next (and, in the test run, fired after the
  // environment was gone — a random red gate, review 13.12).
  const printTimer = useRef(null);
  useEffect(() => () => clearTimeout(printTimer.current), []);
  const handlePrint = (mode) => {
    setPrintMode(mode);
    setPrinting(true);
    // 200ms gives React time to re-render the chosen print layout before the
    // print dialog snapshots the page (60ms was too tight on slow devices).
    clearTimeout(printTimer.current);
    printTimer.current = setTimeout(() => { window.print(); setPrintMode("full"); setPrinting(false); }, 200);
  };

  // The three print layouts were mounted at ALL times behind display:none —
  // 2,657 of the page's 4,134 DOM nodes at 400 guests — and were therefore
  // rebuilt and reconciled on every render of a screen whose entire job is
  // changing state. Mount them only while printing.
  //
  // beforeprint covers the browser's own Ctrl+P, which never goes through
  // handlePrint(); flushSync is required there because window.print() blocks
  // synchronously right after the event, so a normal setState would commit too
  // late and print an empty page.
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after  = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint",  after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint",  after);
    };
  }, []);

  const clearTable = useCallback(async (tableId) => {
    const { ev, guestsByTable, lockedGuestsSet, lockedTablesSet } = latest.current;
    const guests = guestsByTable.get(tableId) || [];
    if (guests.length === 0) return;
    // A lock is the host saying "this one is settled"; one tap beside the lock
    // emptied it anyway (192 SEAT-10). Ask first.
    const t0 = ev.tables.find(t => t.id === tableId);
    const lockedHere = guests.filter(g => lockedGuestsSet.has(g.id)).length;
    if (lockedTablesSet.has(tableId) || lockedHere > 0) {
      const what = lockedTablesSet.has(tableId)
        ? `${tableLabel(t0)} נעול.`
        : `${lockedHere === 1 ? "אורח אחד" : lockedHere + " אורחים"} ב${tableLabel(t0)} ${lockedHere === 1 ? "נעול" : "נעולים"} במקום.`;
      if (!await confirm(`${what}\n\nלפנות את השולחן בכל זאת? ${guests.length === 1 ? "הרשומה תחזור" : `כל ${guests.length} הרשומות יחזרו`} לרשימת הממתינים.`,
        { danger: true, confirmLabel: "פנו בכל זאת" })) return;
    }
    const before = latest.current.ev.seating;
    setSeatingHistory(h => [...h.slice(-(MAX_UNDO - 1)), before]);
    patchEvent(e => {
      const s = Object.assign({}, e.seating);
      guests.forEach(g => delete s[g.id]);
      return Object.assign({}, e, { seating: s });
    });
    showToast((t0?.name || "השולחן") + " פונה — " + guests.length + " רשומות חזרו לממתינים");
  }, [patchEvent, showToast, confirm]);

  /* Seating, moving or removing a guest from a table card's controls. Said in
     a toast (192 SEAT-11) — the row just vanished — and a locked guest is not
     taken off their table without asking (SEAT-10: their own remove icon did
     it in one tap). A drag says it with its overlay and announcements. */
  const assignFromCard = useCallback(async (guestId, tableId) => {
    const { ev, lockedGuestsSet } = latest.current;
    const g = ev.guests.find(x => x.id === guestId);
    const name = g?.name || "האורח";
    if (!tableId && lockedGuestsSet.has(guestId) &&
        !await confirm(`${name} נעול/ה במקום.\n\nלהחזיר לרשימת הממתינים בכל זאת?`, { danger: true, confirmLabel: "החזירו בכל זאת" })) return;
    const from = ev.seating[guestId];
    assignGuest(guestId, tableId);
    const t = tableId ? ev.tables.find(x => x.id === tableId) : null;
    showToast(!tableId ? `${name} חזר/ה לרשימת הממתינים`
      : from ? `${name} עבר/ה ל${tableLabel(t)}`
      : `${name} שובצ/ה ב${tableLabel(t)}`);
  }, [confirm, assignGuest, showToast]);

  /* ── The board must not move under the finger that is dragging ─────────────
     When everyone is seated the "ממתינים לשיבוץ" panel is not on the page: it
     is mounted BY the drag, because it is also the "put this one back" target.
     It mounts ABOVE the table cards, so at the moment the drag activates every
     card below it dropped 116px — measured — while the pointer stayed where it
     was. The card the host was aiming at was no longer under their thumb, and
     releasing there did nothing at all.

     This was always true; it was hidden while a collapsed card was stretched to
     236px by its grid row and could absorb the shift. Cards size to their own
     content now (see .tableCards), so 116px is enough to miss a 73px card.

     Scroll by exactly what was inserted, so nothing visible moves. Nothing to
     compensate at the top of the page — there the panel simply appears, and the
     host can see it happen. */
  const waitingRef    = useRef(null);
  const scrollTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(scrollTimerRef.current), []);
  // Where focus goes when seating the last waiting guest unmounts the list.
  const tablesRef     = useRef(null);
  const waitingGeom = useRef({ h: 0, stacked: true, above: false });
  const lastActive  = useRef(activeId);
  /* …but only when it is the BOARD that would move under someone (192
     SEAT-11). Seating a guest from the list shrinks the list too, and this
     used to scroll the page by that much as well — so the list being worked
     in slid away under the thumb (+168px after the second seat on a phone).
     Compensate when a drag starts or ends (the case above), or when the list
     is wholly above the screen and the host is looking at the tables; never
     when the list is beside the tables (wide screens), where nothing moves. */
  useLayoutEffect(() => {
    const el = waitingRef.current;
    const prev = waitingGeom.current;
    let next = { h: 0, stacked: prev.stacked, above: prev.above };
    if (el) {
      const r = el.getBoundingClientRect();
      const tr = tablesRef.current?.getBoundingClientRect();
      next = {
        h: r.height + parseFloat(getComputedStyle(el).marginBottom || 0),
        stacked: !tr || r.bottom <= tr.top + 1,
        above: r.bottom <= 0,
      };
    }
    waitingGeom.current = next;
    const dragChanged = lastActive.current !== activeId;
    lastActive.current = activeId;
    const delta = next.h - prev.h;
    if (!delta || window.scrollY <= 0) return;
    if (!(el ? next.stacked : prev.stacked)) return;
    if (!dragChanged && !(prev.above || next.above)) return;
    window.scrollBy(0, delta);
  }, [activeId, unassigned.length]);

  // Seat from the waiting list's select. Focus moves to the next waiting
  // guest's select (or to the tables when the list empties) — AX2.
  const seatFromList = useCallback((g, tableId, el) => {
    refocusAfterRemoval(el, waitingRef.current, "select[data-seat-select]", tablesRef.current);
    assignGuest(g.id, tableId);
    showToast(`${g.name || "האורח"} שובצ/ה ב${tableLabel(tablesShown.find(t => t.id === tableId))}`);
  }, [assignGuest, showToast, tablesShown]);

  // Two columns only when there is a board to put beside the list.
  const sideBySide = wide && ev.tables.length > 0 && activeGuests.length > 0;

  const handleDragStart  = ({ active }) => setActiveId(active.id);
  const handleDragCancel = () => setActiveId(null);

  const handleDragEnd = ({ active, over }) => {
    setActiveId(null);
    if (!over) return;
    const guestId = active.id;
    if (over.id === "unassigned") {
      if (!ev.seating[guestId]) return;
      assignGuest(guestId, null);
      return;
    }
    const toTableId = over.id.replace(/^table-/, "");
    if (ev.seating[guestId] === toTableId) return;
    const targetTable = ev.tables.find(t => t.id === toTableId);
    if (targetTable) {
      const occupiedSeats = tableSeats(toTableId);
      const draggedSeats = ev.guests.find(g => g.id === guestId)?.count || 1;
      if (occupiedSeats + draggedSeats > targetTable.capacity) {
        showToast(targetTable.name + " מלא — אין מקום עבור " + (activeGuest?.name || "האורח"), "err");
        return;
      }
    }
    assignGuest(guestId, toTableId);
  };

  return (
    <>
      {dialog}
      {gate}
      <DndContext
        sensors={sensors}
        collisionDetection={collisionStrategy}
        measuring={measuringConfig}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
        accessibility={dndA11y}
      >
        {/* screenContent class is used only by @media print to hide the interactive UI */}
        <div className={[base.page, styles.screenContent, styles.seatingPage].join(" ")}>
          <PageHeader
            title="סידור הושבה"
            mark="seating"
            sub="חשבו הושבה אוטומטית ואז ערכו ידנית לפי הצורך."
            aside={
              <div className={base.pills} data-tour="seating.counts" data-tour-fit>
                {/* --green-dark: the primary pill is BLUSH, and --green on it is 3.98:1 (review 6.10). */}
                <StatPill n={nActiveAssigned}     label="שובצו"   primary color={allSeated ? "var(--green-dark)" : undefined} />
                <StatPill n={unassigned.length}   label="ממתינים" color={unassigned.length > 0 ? "var(--warn)" : undefined} />
                {declinedGuests.length > 0 && <StatPill n={declinedGuests.length} label="סירבו" color="var(--muted)" />}
                {arrival.arrivedSeats > 0 && <StatPill n={arrival.arrivedSeats} label="הגיעו" color="var(--green)" />}
                {/* A "מתנות" pill over `g.giftAmount` used to sit here. Nothing
                    in the codebase writes that field — the entrance screen's
                    input was removed deliberately — so `totalGifts > 0` was
                    false on every event and the pill has never rendered. Left in
                    place it invites someone to "fix" the guard and ship a ₪0
                    pill. Removed with the same field's dead stats on the budget
                    screen (checklist 82). */}
                <StatPill n={violations.length}   label={violations.length === 1 ? "הפרה" : "הפרות"}   color={violations.length > 0 ? "var(--red)" : undefined} />
              </div>
            }
          />

          <div className={base.stepGuide}>
            <span className={base.stepBadge}>
              {`שלב ${buildStep("seating").num} מתוך ${BUILD_STEP_COUNT} — סידור הושבה`}
            </span>
            {/* "ואז גררו" led with a drag on a phone, where the list's own hint
                leads with the picker (verifier, 192 SEAT-05): "העבירו" is
                true of both. On a narrow screen the line is not repeated at
                all — the page header right above says the same — and the
                board starts ~55px sooner (SEAT-01). */}
            {!narrow && <span className={base.stepText}>הריצו את הסידור האוטומטי, ואז העבירו אורחים בין שולחנות לפי הצורך. כל שינוי נשמר אוטומטית.</span>}
          </div>

          {noTables && (
            <Banner variant="warn">
              יש להגדיר שולחנות לפני סידור ההושבה.
              <button className={[base.btnSm, base.btnGhost].join(" ")} style={{ marginInlineEnd: 8 }} onClick={() => go("tables")}>עברו לשולחנות</button>
            </Banner>
          )}
          {noGuests && (
            <Banner variant="warn">
              יש להוסיף אורחים לפני סידור ההושבה.
              <button className={[base.btnSm, base.btnGhost].join(" ")} style={{ marginInlineEnd: 8 }} onClick={() => go("guests")}>עברו לאורחים</button>
            </Banner>
          )}

          <div className={styles.runCard} data-tour="seating.run">
            <div className={styles.runCardInfo}>
              <div className={styles.runCardTitle} role="heading" aria-level={2}>✦ חשבו הושבה אוטומטית</div>
              <div className={[styles.runCardSub, !noTables && !noGuests ? styles.runCardSubIdle : ""].filter(Boolean).join(" ")}>
                {noTables ? `לפני ההרצה — הגדירו שולחנות בשלב ${buildStep("tables").num}.`
                  : noGuests ? `לפני ההרצה — הוסיפו אורחים בשלב ${buildStep("guests").num}.`
                  : "המערכת תשבץ את כל האורחים לפי קבוצות וצדדים, ותשמור את האילוצים ככל שהאולם מאפשר — מה שלא הסתדר יסומן לכם."}
              </div>
              <div className={styles.runCardStats}>
                {/* No spaces around the slash — and the accurate reason, which is
                    narrower than the one I first wrote here.
                    Measured in an RTL line:
                      "7 / 8 מקומות"  glyphs left-to-right: מקומות · 8 · / · 7
                      "7/8 מקומות"    glyphs left-to-right: מקומות · 7/8
                    Read right-to-left, token by token, BOTH are correct — the 7
                    comes first either way. The problem is only that a slash
                    invites being read as a fraction, and the spaced form puts
                    "8 / 7" on screen for a reader who does that. Unspaced, W4
                    folds the slash into one European-number run, so the cluster
                    renders "7/8" and there is nothing left to misread. Cheap, and
                    it matches the sibling on this same line that was already
                    unspaced and already right. */}
                {nAssignedSeats}/{totalSeats} מקומות שובצו · {nActiveAssigned}/{activeGuests.length} רשומות פעילות · {totalCap} קיבולת האולם
                {declinedGuests.length > 0 && ` · ${declinedGuests.length} סירבו (לא משובצים)`}
              </div>
            </div>
            <div className={styles.runCardActions}>
              {/* ── Primary: calculate / clear / undo ── */}
              <div className={styles.runActionsMain}>
                <button className={styles.runBtn} onClick={runAuto} disabled={noTables || noGuests || running} aria-busy={running || undefined}>
                  {/* "חשבו הושבה" reads as a description of the screen, not as
                      something to press. The host asked for the button to say
                      what pressing it does. */}
                  {running ? "מחשב הושבה…" : nAssigned > 0 ? "חשבו מחדש" : "לחצו להושבה אוטומטית"}
                </button>
                {nAssigned > 0 && (
                  <button
                    className={[base.btnSm, base.btnDanger].join(" ")}
                    onClick={clearAll}
                    disabled={running}
                  >
                    נקו הכל
                  </button>
                )}
                <button
                  className={[base.btnSm, base.btnGhost, styles.undoBtn].join(" ")}
                  onClick={undo}
                  disabled={seatingHistory.length === 0 || running}
                  title={seatingHistory.length === 0 ? "אין שינויים לביטול"
                    : "בטלו את השינוי האחרון" + (seatingHistory.length > 1 ? ` (אפשר לבטל עוד ${seatingHistory.length - 1} אחריו)` : "")}
                >
                  <Icon name="undo" size={14} /> בטלו
                </button>
              </div>

              {/* ── Secondary: print / check-in / export ── */}
              <div className={styles.runActionsSecondary} data-tour="seating.print">
                <div className={[styles.runActionsGroup, styles.runActionsPrint].join(" ")}>
                  <button
                    className={[base.btnSm, base.btnGhost, styles.printBtn].join(" ")}
                    onClick={() => handlePrint("full")}
                    title="הדפיסו סידור הושבה המלא עם פרטי צד וקבוצה"
                  >
                    <Icon name="print" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />הדפיסו
                  </button>
                  <button
                    className={[base.btnSm, base.btnGhost, styles.printBtn].join(" ")}
                    onClick={() => handlePrint("compact")}
                    title="הדפיסו גרסה קומפקטית לצוות האולם — שמות בלבד"
                  >
                    <Icon name="clipboard" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />לצוות האולם
                  </button>
                  <button
                    className={[base.btnSm, base.btnGhost, styles.printBtn].join(" ")}
                    onClick={() => handlePrint("cards")}
                    title="הדפיסו כרטיסי שולחן — כרטיס אחד לכל שולחן למיקום על השולחן"
                  >
                    <Icon name="cards" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />כרטיסי שולחן
                  </button>
                </div>
                {/* Was two buttons — "צ׳ק אין" opening a panel on this screen,
                    and "מסך כניסה" opening another one. One door. */}
                <div className={styles.runActionsGroup}>
                  <button
                    className={[base.btnSm, base.btnGhost].join(" ")}
                    onClick={() => navigate("/events/" + ev.id + "/entrance")}
                    title="פתחו את עמדת הכניסה — לשימוש על טאבלט או טלפון בכניסה לאירוע"
                  >
                    <Icon name="phone" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />עמדת כניסה
                  </button>
                </div>
                <button
                  className={[base.btnSm, styles.xlsBtn].join(" ")}
                  onClick={handleExport}
                  title="ייצוא לקובץ אקסל"
                  disabled={ev.guests.length === 0 && ev.tables.length === 0}
                >
                  <Icon name="chart" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 4 }} />ייצוא לאקסל
                </button>
              </div>
            </div>
          </div>

          {allSeated && noProblems && (
            <div className={styles.successCard}>
              <div className={styles.successIconWrap}><Icon name="check" size={22} /></div>
              <div className={styles.successText}>
                <div className={styles.successTitle}>הושבה מלאה וללא הפרות</div>
                <div className={styles.successSub}>
                  כל {activeGuests.length} הרשומות שובצו בהצלחה ב-{ev.tables.length} שולחנות.
                  {declinedGuests.length > 0 && ` (${declinedGuests.length} סירבו ולא שובצו)`}
                </div>
              </div>
            </div>
          )}

          {violations.length > 0 && (
            <div className={styles.violCard} inert={running}>
              <div className={styles.violHeader}>
                <span className={styles.violTitle} role="heading" aria-level={2}>
                  <Icon name="alert" /> {violations.length} {violations.length === 1 ? "הפרה" : "הפרות"} בסידור הנוכחי
                </span>
                {rerunHelps && <button className={[base.btnSm, base.btnGhost].join(" ")} onClick={runAuto} disabled={running}>חשבו מחדש</button>}
              </div>
              {/* The generic how-to is left out on a phone: each row's "תקנו"
                  says it, and those two lines kept the tables past two screens
                  (verifier, 192 SEAT-01). A contradiction or a lock is never
                  left out — there the buttons do not explain themselves. */}
              {(!narrow || violations.some(contradicted) || violations.some(lockBlocked)) && (
              <p className={styles.violExplain}>
                {violations.some(contradicted)
                  ? "חלק מהאילוצים סותרים זה את זה, ואין סידור שמקיים את כולם — \"חשבו מחדש\" לא יפתור אותם. הסירו אחד מהם במסך האילוצים וההעדפות."
                  : violations.some(lockBlocked)
                  ? "חלק מהאילוצים לא ניתנים לתיקון אוטומטי כי השולחן או האורחים נעולים — פתחו את הנעילה, או העבירו אחד מהם ידנית."
                  : "האילוצים הבאים לא מתקיימים — אפשר לתקן בלחיצה על \"תקנו\" ליד ההפרה, ב\"חשבו מחדש\", או להעביר אורחים ידנית."}
                {violations.some(contradicted) && (
                  <> <button type="button" className={styles.violLink} onClick={() => go("constraints")}>למסך האילוצים וההעדפות</button></>
                )}
              </p>
              )}
              <div className={styles.violList}>
                {/* The first few, then a button (192 SEAT-01): on a
                    1,000-row event this card alone was 1,095px, between the
                    run button and the board. */}
                {(violAll ? violations : violations.slice(0, violShown)).map((v, i) => {
                  const fix = !contradicted(v) && violationFix(v);
                  return (
                    <div
                      key={i}
                      className={[
                        styles.violRow,
                        v.type === "capacity" ? styles.violCap : v.type === "apart" ? styles.violApart : styles.violTog
                      ].join(" ")}
                    >
                      <span className={styles.violIcon}>
                        <Icon name={v.type === "capacity" ? "chair" : v.type === "apart" ? "apart" : "together"} size={16} />
                      </span>
                      <span className={styles.violText}>
                        {v.text}
                        {contradicted(v)
                          ? <> — סותר אילוץ אחר, אין סידור שמקיים את שניהם</>
                          : lockBlocked(v) && <> — נעול, &quot;חשבו מחדש&quot; לא יזיז אותם</>}
                        {fix && <span className={styles.violFixText}>{fix.recommendedAction}</span>}
                      </span>
                      {fix?.canApply && (
                        <button
                          type="button"
                          className={styles.violFixBtn}
                          aria-label={"תקנו: " + fix.recommendedAction}
                          onClick={() => handleApplySuggestion(fix)}
                        >
                          תקנו
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {violations.length > violShown && (
                <button type="button" className={styles.violMore} aria-expanded={violAll} onClick={() => setViolAll(v => !v)}>
                  {violAll ? "הציגו פחות" : `הציגו את כל ${violations.length} ההפרות`}
                </button>
              )}
            </div>
          )}

          {/* ── The board: the waiting list and the tables ────────────────
              Straight after the run card (192 SEAT-01, M-04, AV-02). Above
              them, on a phone, used to sit the WhatsApp list (486px), the
              violations (304px) and an assistant that opened itself
              (1,939px): the tables started 6.3 screens down, 10.4 on a
              1,000-row event. On a wide screen the waiting list is a sticky
              column BESIDE the tables (SEAT-05, M-21), so any table is a
              short drag away instead of a five-second held autoscroll. */}
          {/* inert while the engine runs in its worker (192 P-04): the page
              scrolls and answers, but an edit made now would be overwritten
              by the result a moment later. */}
          <div className={[styles.board, sideBySide ? styles.boardTwo : ""].filter(Boolean).join(" ")} inert={running} aria-busy={running || undefined}>
            {(unassigned.length > 0 || !!activeId || sideBySide) && (
              <DroppableWrapper id="unassigned">
                {({ ref, isOver: isDragOver }) => (
                  <div
                    ref={node => { ref(node); waitingRef.current = node; }}
                    data-tour="seating.waiting"
                    className={[
                      styles.unassignedCard,
                      activeId && !isDragOver ? styles.unassignedDropReady : "",
                      isDragOver ? styles.unassignedDropActive : "",
                    ].filter(Boolean).join(" ")}
                  >
                    <div className={styles.unassignedHeader}>
                      <span className={styles.unassignedTitle} role="heading" aria-level={2}><Icon name="chair" size={15} /> ממתינים לשיבוץ</span>
                      {unassigned.length > 0 && (
                        <span className={styles.unassignedCount}>{unassigned.length} רשומות</span>
                      )}
                    </div>

                    {unassigned.length === 0 ? (
                      <div className={styles.unassignedEmptyDrop}>
                        {activeId ? "גררו לכאן להחזרת האורח לרשימת הממתינים" : "כל הרשומות שובצו. כדי להחזיר מישהו לרשימה — גררו אותו לכאן."}
                      </div>
                    ) : (
                      <>
                        {shortfall && <p className={styles.unassignedShort}>{shortfall}</p>}
                        <p className={styles.unassignedHint}>
                          {/* A finger seats from the list; a long drag on a
                              phone means holding at the screen edge while it
                              scrolls (SEAT-05). The pointer leads with the drag. */}
                          {coarse
                            ? "בחרו שולחן ליד השם — או לחיצה ארוכה על השורה וגרירה לשולחן."
                            : "גררו אורח לשולחן, או בחרו שולחן מהרשימה שליד השם."}
                        </p>
                        <WaitingList
                          unassigned={unassigned}
                          tablesShown={tablesShown}
                          seatsByTable={seatsByTable}
                          sideLabel={sideLabel}
                          onSeat={seatFromList}
                          // Six on a phone: a screenful, and the tables start
                          // ~2 screens below the run card rather than 2.3
                          // (verifier, 192 SEAT-01). A seated row leaves and
                          // the next one moves up, so paging is rarely needed.
                          pageSize={narrow ? 6 : 12}
                        />
                      </>
                    )}
                  </div>
                )}
              </DroppableWrapper>
            )}

            <div className={styles.boardTables}>
              {ev.tables.length > 0 && (
                <div className={styles.tablesToolbar}>
                  <span className={styles.tablesToolbarTitle} role="heading" aria-level={2}>השולחנות שלי ({ev.tables.length})</span>
                  <div className={styles.tablesToolbarActions}>
                    {nExpanded > 0 && (
                      <span className={styles.tablesToolbarCount}>{nExpanded} פתוחים</span>
                    )}
                    <button
                      className={styles.expandAllBtn}
                      onClick={expandAllTables}
                      disabled={allExpanded}
                      title="פתחו את פירוט האורחים בכל השולחנות — נשאר פתוח עד שתסגרו"
                    >
                      <Icon name="chevronDown" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 5 }} />
                      פתחו הכל
                    </button>
                    <button
                      className={[styles.expandAllBtn, styles.collapseAllBtn].join(" ")}
                      onClick={collapseAllTables}
                      disabled={noneExpanded}
                      title="סגרו את פירוט האורחים בכל השולחנות"
                    >
                      <Icon name="chevronUp" size={15} style={{ verticalAlign: "middle", marginInlineEnd: 5 }} />
                      סגרו הכל
                    </button>
                  </div>
                </div>
              )}

              {ev.tables.length > 0 && (
                <div
                  ref={tablesRef}
                  tabIndex={-1}
                  aria-label="שולחנות"
                  data-tour="seating.tables"
                  className={[styles.tableCards, activeId ? styles.tableCardsDragging : ""].filter(Boolean).join(" ")}
                >
                  {tablesShown.map((t, i) => (
                    <TableCard
                      key={cardKeys[i]}
                      cardKey={cardKeys[i]}
                      table={t}
                      guests={guestsByTable.get(t.id) || EMPTY_GUESTS}
                      seats={seatsByTable.get(t.id) || 0}
                      expanded={expandedIds.has(cardKeys[i])}
                      locked={lockedTablesSet.has(t.id)}
                      hasViolation={violatedTables.has(t.name)}
                      runKey={runKey}
                      tables={tablesShown}
                      anyWaiting={unassigned.length > 0}
                      getWaiting={getWaiting}
                      getSeats={getSeats}
                      lockedGuests={lockedGuestsSet}
                      activeId={activeId}
                      draggedSeats={activeGuest?.count || 1}
                      sideLabel={sideLabel}
                      onToggle={toggleTable}
                      onRename={renameTable}
                      onClearTable={clearTable}
                      onToggleTableLock={toggleTableLock}
                      onToggleGuestLock={toggleGuestLock}
                      onAssign={assignFromCard}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* The smart assistant floats over the screen (195.5): it was a
              closed card under the last table (192 SEAT-01) that nobody
              reached. Inert, and its button disabled, while the engine runs
              (192 P-04); out of the way while a guest is dragged. */}
          {(ev.guests.length > 0 && ev.tables.length > 0) && (
            <div inert={running}>
              <SuggestionsPanel
                suggestions={suggestions}
                qualityScore={qualityScore}
                onApply={handleApplySuggestion}
                problems={violations.length}
                waiting={nAssigned > 0 ? unassigned.length : 0}
                onRerun={rerunHelps ? runAuto : undefined}
                onUndo={seatingHistory.length > 0 ? undo : undefined}
                busy={running}
                hidden={!!activeId}
              />
            </div>
          )}

          {/* The day-before job (send each guest their table), so it comes
              last and starts closed: one line and a count, the list on a tap
              (192 SEAT-01, SEAT-02). It was an 83-row box that scrolled by
              itself above the board — a swipe on it never moved the page. */}
          {whatsappBulkCount > 0 && nAssigned > 0 && (
            <div className={styles.waNotifyCard}>
              <button
                type="button"
                className={styles.waNotifyToggle}
                aria-expanded={waOpen}
                onClick={() => setWaOpen(o => !o)}
              >
                <span className={styles.waNotifyIcon}><Icon name="chat" size={22} /></span>
                <span className={styles.waNotifyText}>
                  <span className={styles.waNotifyTitle}>שלחו מספר שולחן בווטסאפ ({whatsappBulkCount})</span>
                  <span className={styles.waNotifySub}>
                    {whatsappBulkCount} אורחים משובצים עם מספר טלפון — הודעה אישית לכל אחד עם מספר השולחן.
                  </span>
                </span>
                <span className={styles.waNotifyChevron} aria-hidden="true"><Icon name={waOpen ? "chevronUp" : "chevronDown"} size={16} /></span>
              </button>
              {waOpen && (
                <div className={styles.waNotifyList}>
                  {activeGuests
                    .filter(g => ev.seating[g.id] && g.phone && g.phone.replace(/\D/g, ""))
                    // By the table's place in the board (192 SEAT-09) — a
                    // text sort put "שולחן 10"–"19" before "שולחן 2".
                    .sort((a, b) =>
                      (tableIndex.get(ev.seating[a.id]) ?? 1e9) - (tableIndex.get(ev.seating[b.id]) ?? 1e9)
                      || (a.name || "").localeCompare(b.name || "", "he"))
                    .map(g => {
                      const url = buildWhatsAppTableMsg(g);
                      const table = ev.tables.find(t => t.id === ev.seating[g.id]);
                      return url ? (
                        <a key={g.id} href={url} target="_blank" rel="noreferrer" className={styles.waNotifyItem}
                          onClick={e => { if (!guard("ההודעה עם כרטיס הכניסה")) e.preventDefault(); }}>
                          {/* Named, not colour only (192 AV-11): the two side
                              colours merge for a colour-blind host. */}
                          <SideDot side={g.side} label={sideLabel(g.side)} />
                          <span className={styles.waNotifyName}>{g.name}</span>
                          <span className={styles.waNotifyTable}>{tableLabel(table)}</span>
                          <span className={styles.waNotifyArrow}><Icon name="send" size={16} /></span>
                        </a>
                      ) : null;
                    })
                  }
                </div>
              )}
            </div>
          )}
        </div>

        <DragOverlay>
          {activeGuest ? (
            <div className={styles.dragOverlayRow}>
              <SideDot side={activeGuest.side} />
              <span className={styles.dragOverlayName}>{activeGuest.name}</span>
              <span className={styles.dragOverlayMeta}>{sideLabel(activeGuest.side)}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* ── Print-only view ─────────────────────────────────────────────────
          Hidden on screen via display:none. @media print swaps visibility:
          hides .screenContent, shows .printView.
          data-print-mode="full"    → shows detailed 2-col grid
          data-print-mode="compact" → shows 3-col name-only grid for venue staff
      ─────────────────────────────────────────────────────────────────── */}
      {printing && (
      <div className={styles.printView} data-print-mode={printMode}>

        {/* ── Header (both modes) ── */}
        <div className={styles.pvHeader}>
          <div className={styles.pvBrand}>{COMPANY.name}</div>
          <h1 className={styles.pvTitle}>{ev.name}</h1>
          {(ev.date || ev.venue) && (
            <p className={styles.pvMeta}>
              {ev.date && <span>{fmtDate(ev.date)}</span>}
              {ev.date && ev.venue && <span> · </span>}
              {ev.venue && <span>{ev.venue}</span>}
            </p>
          )}
          <p className={styles.pvStats}>
            {nActiveAssigned}/{nActiveTotal} רשומות שובצו ({nAssignedSeats}/{totalSeats} מקומות) · {ev.tables.length} שולחנות · {totalCap} קיבולת האולם
          </p>
          <div className={styles.pvModeLabel}>
            {printMode === "compact" ? "גרסת צוות האולם — שמות בלבד" : "סידור הושבה מלא"}
          </div>
        </div>

        <hr className={styles.pvDivider} />

        {/* ── Full mode (detailed 2-col grid) ── */}
        <div className={styles.pvFullOnly}>
          {violations.length > 0 && (
            <div className={styles.pvViolWarn}>
              <Icon name="alert" /> שימו לב: {violations.length} {violations.length === 1 ? "הפרה" : "הפרות"} אילוצים בסידור הנוכחי
            </div>
          )}

          {ev.tables.length > 0 ? (
            <div className={styles.pvGrid}>
              {tablesShown.map(t => {
                const tg      = printGuests(t.id);
                const tgSeats = tableSeats(t.id);
                const capOver = tgSeats > t.capacity;
                return (
                  <div key={t.id} className={[styles.pvTable, capOver ? styles.pvTableOver : ""].filter(Boolean).join(" ")}>
                    <div className={styles.pvTableHead}>
                      <span className={styles.pvTableName}>{t.name}</span>
                      <span className={styles.pvTableCount}>{tgSeats}/{t.capacity}{capOver ? <> <Icon name="alert" size={12} /></> : ""}</span>
                    </div>
                    <div className={styles.pvTableBody}>
                      {tg.length === 0
                        ? <span className={styles.pvEmpty}>שולחן ריק</span>
                        : tg.map(g => (
                            <div key={g.id} className={styles.pvGuest}>
                              <span className={styles.pvGuestName}>
                                {g.name}
                                {(g.count || 1) > 1 && <span className={styles.pvGuestCount}> ×{g.count}</span>}
                              </span>
                              <span className={styles.pvGuestMeta}>
                                {sideLabel(g.side)}{g.group ? " · " + g.group : ""}
                              </span>
                              {/* Everyone else on the booking, by name. The
                                  printed sheet used to say "טל שוורץ ×2" and
                                  leave the second chair to be guessed. */}
                              {guestCompanionNames(g).length > 0 && (
                                <span className={styles.pvGuestSeats}>
                                  {guestCompanionNames(g).join(" · ")}
                                </span>
                              )}
                            </div>
                          ))
                      }
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className={styles.pvEmpty} style={{ marginBottom: 12 }}>לא הוגדרו שולחנות</p>
          )}

          {unassigned.length > 0 && (
            <div className={styles.pvUnassigned}>
              <div className={styles.pvUnassignedTitle}><Icon name="chair" size={14} /> ממתינים לשיבוץ ({unassigned.length})</div>
              <div className={styles.pvUnassignedList}>
                {unassigned.map(g => (
                  <span key={g.id} className={styles.pvUnassignedGuest}>
                    {g.name} — {sideLabel(g.side)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── Compact mode (3-col name-only grid for venue staff) ── */}
        <div className={styles.pvCompactOnly}>
          <div className={styles.pvCompactGrid}>
            {tablesShown.map(t => {
              const tg    = printGuests(t.id);
              const seats = tableSeats(t.id);
              // The staff sheet is the one the venue works from, so an
              // over-full table is marked on it too — in words and a shape,
              // not colour alone, since it is often printed in black and
              // white (192 SEAT-18).
              const capOver = seats > t.capacity;
              return (
                <div key={t.id} className={[styles.pvCompactTable, capOver ? styles.pvCompactOver : ""].filter(Boolean).join(" ")}>
                  <div className={styles.pvCompactHead}>
                    <span className={styles.pvCompactName}>{t.name}</span>
                    <span className={styles.pvCompactCount}>
                      {seats}/{t.capacity}
                      {capOver && <> <Icon name="alert" size={11} /> חריגה</>}
                    </span>
                  </div>
                  <div className={styles.pvCompactBody}>
                    {tg.length === 0
                      ? <span className={styles.pvCompactEmpty}>ריק</span>
                      : tg.map(g => (
                          <div key={g.id} className={styles.pvCompactGuest}>
                            {g.name}{(g.count || 1) > 1 ? " ×" + g.count : ""}
                            {guestCompanionNames(g).length > 0 && (
                              <span className={styles.pvCompactSeats}>
                                {guestCompanionNames(g).join(" · ")}
                              </span>
                            )}
                          </div>
                        ))
                    }
                  </div>
                </div>
              );
            })}
          </div>

          {unassigned.length > 0 && (
            <div className={styles.pvCompactUnassigned}>
              <Icon name="chair" size={12} /> ממתינים לשיבוץ ({unassigned.length}): {unassigned.map(g => g.name).join(" · ")}
            </div>
          )}
        </div>

        {/* ── Cards mode — one card per table, meant to be cut and placed on tables ── */}
        <div className={styles.pvCardsOnly}>
          <div className={styles.pvCardsGrid}>
            {/* By number, like the screen (192 SEAT-08). */}
            {tablesShown.filter(t => printGuests(t.id).length > 0).map(t => {
              const tg = printGuests(t.id);
              return (
                <div key={t.id} className={styles.pvCard}>
                  <div className={styles.pvCardBrand}>{COMPANY.name} · {ev.name || "האירוע"}</div>
                  <div className={styles.pvCardTableName}>{t.name}</div>
                  <div className={styles.pvCardDivider} />
                  <div className={styles.pvCardGuests}>
                    {tg.map(g => (
                      <div key={g.id} className={styles.pvCardGuest}>
                        {g.name}{(g.count || 1) > 1 ? ` (${g.count})` : ""}
                        {guestCompanionNames(g).length > 0 && (
                          <span className={styles.pvCardGuestSeats}>
                            {guestCompanionNames(g).join(" · ")}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                  {/* Unspaced for the same reason as the run-card stats above, and
                      it matters more here because it goes to PAPER: the printed
                      cluster was "6 / 3", which anyone reading the slash as a
                      fraction takes for a table seating six of three. */}
                  <div className={styles.pvCardFooter}>{tableSeats(t.id)}/{t.capacity} מקומות</div>
                </div>
              );
            })}
          </div>
        </div>

        <div className={styles.pvFooter}>
          הופק באמצעות {COMPANY.name} · {new Date().toLocaleDateString("he-IL")}
        </div>
      </div>
      )}
    </>
  );
}
