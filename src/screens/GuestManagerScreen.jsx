import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useDeferredValue, memo, Fragment } from "react";
import { whatsappLink } from "../data/messageSequence.js";
import { ensureGuestLinkToken, linkViewStatus, linkViewOf } from "../utils/guestLink.js";
import { personalInviteMessage, markInvitationSent } from "../utils/personalInvite.js";
import { useGuestLinkViews } from "../hooks/useGuestLinkViews.js";
import { ViewChip, PersonalLinkActions, ReplacePersonalLink } from "../components/guests/PersonalLink.jsx";
import { useShareGate } from "../components/share/useShareGate.jsx";
import Icon from "../components/ui/Icon.jsx";
import { GROUP_OPTIONS, BUSINESS_GROUP_OPTIONS, MEAL_OPTIONS, MEAL_DEFAULT, GROUP_NAME_MAX } from "../data/constants.js";
import { getSideLabel, getSideLabels, guestCompanionNames } from "../utils/eventHelpers.js";
import { readGuestSheet, sheetRowsFromBuffer, templateSheetRows, templateHelpRows, matchGroup, TEMPLATE_COLS } from "../utils/guestSheetImport.js";
import { uid } from "../utils/uid.js";
import { guestListSheetRows, guestExportFileName, GUEST_SHEET_COLS } from "../utils/guestListSheet.js";
import { parseGuestList, countWithPhone, countSeats } from "../utils/parseGuestList.js";
import { guestSearch } from "../utils/guestSearch.js";
import { buildImportRows, readyImportRows } from "../utils/importReview.js";
import ImportReview from "../components/guests/ImportReview.jsx";
import DuplicatesCard from "../components/guests/DuplicatesCard.jsx";
import ContactsPicker from "../components/guests/ContactsPicker.jsx";
import GuestForm from "../components/guests/GuestForm.jsx";
import { hostDraftKey, clearContactsDraft, loadContactsDraft } from "../utils/contactsDraft.js";
import {
  emptyGuestForm, guestToForm, applyGuestForm, newGuestFromForm, RSVP_OPTIONS,
} from "../utils/guestForm.js";
import { usePlan } from "../hooks/usePlan.js";
import { canAddGuest, guestSlotsLeft } from "../utils/featureGates.js";
import EmptyState from "../components/ui/EmptyState.jsx";
import NextStep from "../components/ui/NextStep.jsx";
import { buildStep, nextBuildStep, BUILD_STEP_COUNT } from "../data/eventAreas.js";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import SideDot from "../components/ui/SideDot.jsx";
import StatPill from "../components/ui/StatPill.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./GuestManagerScreen.module.css";
import { revealBelowBars } from "../components/guests/revealBelowBars.js";
import { rowWindow } from "../components/guests/rowWindow.js";
import { requestSheetMapping } from "../utils/guestSheetAI.js";
import { loadXlsx, xlsxLoadMessage } from "../utils/loadXlsx.js";
import { supabase, isSupabaseConfigured } from "../lib/supabase.js";
import RecordsNotice from "../components/billing/RecordsNotice.jsx";
import UnsavedRowsNotice from "../components/billing/UnsavedRowsNotice.jsx";
import { useRecordsRoom } from "../hooks/useRecordsRoom.js";
import { RECORDS_FULL_TEXT } from "../utils/packageRecords.js";


/* One row of the guest list (סב58).
 *
 * The rows used to be inline JSX in the screen, and the add form's state lives
 * in the screen too — so every keystroke in the name field re-rendered all of
 * them. Measured with 800 guests at 4x CPU throttle: ~240ms from keydown to
 * paint, per character. A memoised row with stable callbacks lets React skip
 * every row whose guest, table and labels did not change, which on a keystroke
 * is all of them. The props are plain values (the labels are computed by the
 * screen as strings) so the memo comparison holds. */
const GuestRow = memo(function GuestRow({ g, table: t, isEditing, flash, sideText, mealText, rsvpText, viewStatus, onWa, onEdit, onDelete }) {
  const companions = guestCompanionNames(g);
  const canWa = !!whatsappLink(g.phone, "");
  return (
    <div className={[base.gRow, styles.gRow, styles.gRowLazy, isEditing ? base.gRowActive : "", flash ? styles.gRowFlash : ""].filter(Boolean).join(" ")} data-gid={g.id}>
      <div className={[base.gInfo, styles.gInfo].join(" ")}>
        {/* The side dot on the name's own line, and the name on up to two
            lines with the "+N" OUTSIDE it (192, G-02 / M-11): the dot was a
            line of its own on a phone, and a long name cut to one line made
            two guests read the same and took the "+1" with it. */}
        <span className={styles.nameLine}>
          <SideDot side={g.side} />
          <span className={styles.nameText}>{g.name}</span>
          {(g.count || 1) > 1 && <span className={[base.gCountBadge, styles.countBadge].join(" ")}>+{(g.count || 1) - 1}</span>}
          {/* The answer at the end of the name's line — it was one more
              line of chips on a phone. */}
          {(g.rsvp === "confirmed" || g.rsvp === "declined" || g.rsvp === "maybe") && (
            <span className={[g.rsvp === "confirmed" ? base.tagSeated : base.tagUnseated, styles.rsvpChip].join(" ")}
              style={
                g.rsvp === "declined" ? { color: "var(--red)", borderColor: "var(--red)" } :
                g.rsvp === "maybe"    ? { color: "var(--warn)", borderColor: "var(--warn-border)", background: "var(--warn-bg)" } :
                undefined
              }>
              {rsvpText}
            </span>
          )}
          {/* Did they open their personal link (138)? Said only while they
              have not answered — an answer says more than a view. */}
          <ViewChip status={viewStatus} />
        </span>
        {/* The details under the name. At a desk: the companions on their
            line, the meta on its own (display: contents). On a phone they run
            as ONE wrapping line, with the table in it — a row is the name and
            one or two short lines, not five stacked blocks (192, G-02: rows
            were 104–127px, four guests to a screen). */}
        <span className={styles.details}>
          {/* The names were being stored and never shown. A pasted row
              of "ישראל ישראלי (מיכל,אורי,תמר) 052…" parsed
              correctly — companions and all — and then the list drew
              "+3" and nothing else, so the only way to find out whether
              the paste had understood anything was to open the edit
              form row by row. The seating screen and the table card had
              shown these all along; the guest list was the one place
              that hadn't. */}
          {companions.length > 0 && (
            <span className={[base.gCompanions, styles.wrapLine, styles.detailPart].join(" ")}>
              {companions.join(" · ")}
            </span>
          )}
          {/* Wraps instead of cutting (AV-23): at 320px or 200% zoom the phone
              and the notes were behind an ellipsis that nothing could open. */}
          <span className={[base.gMeta, styles.wrapLine, styles.detailPart].join(" ")}>
            {sideText} · {g.group}
            {/* Said by the "+N" beside the name; a phone row skips it. */}
            {(g.count || 1) > 1 && <span className={styles.seatsPart}>{" · " + g.count + " מקומות"}</span>}
            {mealText ? " · " + mealText : ""}
            {/* Isolated LTR: a foreign number is stored "+44…" (192), and in an
                RTL line its "+" painted on the far side of the digits. */}
            {g.phone ? <>{" · "}<bdi dir="ltr">{g.phone}</bdi></> : ""}
            {g.notes ? " · " + g.notes : ""}
          </span>
          {/* The table, inside the line — phone only; a desk has the chip. */}
          <span className={[styles.tableInline, t ? "" : styles.tableInlineNone].filter(Boolean).join(" ")}>
            {t ? t.name : "טרם שובץ"}
          </span>
        </span>
      </div>
      {/* The table and the actions: one line under the name on a phone, in
          the row's own line at a desk. */}
      <div className={styles.rowEnd}>
      {t
        ? (
          <span className={[base.tagSeated, base.tagFlexible, styles.tableChip].join(" ")} title={t.name}>
            <Icon name="hexagon" size={12} />
            <span className={base.tagFlexibleText}>{t.name}</span>
          </span>
        )
        : <span className={[base.tagUnseated, styles.tableChip].join(" ")}>טרם שובץ לשולחן</span>
      }
      <div className={styles.rowActions}>
        {/* Only a number WhatsApp can open (G-08): "abc" or "050" got a button
            that opened wa.me with no recipient. */}
        {canWa && (
          <button
            type="button"
            className={[base.btnSm, styles.waBtn].join(" ")}
            title="שלחו הזמנה אישית בוואטסאפ"
            aria-label={`וואטסאפ: ${g.name}`}
            onClick={() => onWa(g)}
          >
            <Icon name="chat" size={14} className={styles.waIcon} />
            <span className={styles.waText}>וואטסאפ</span>
          </button>
        )}
        {/* Named with the guest (AX8): a list of 300 "עריכה" and 300
            "מחקו" buttons is unusable by screen reader, and the
            delete one is the dangerous one. The visible word leads
            the name, so voice control still finds it. */}
        <button type="button" className={[base.btnSm, base.btnGhost].join(" ")}
          aria-label={`עריכה: ${g.name}`}
          aria-expanded={isEditing}
          data-act="edit"
          onClick={() => onEdit(g)}>
          עריכה
        </button>
        {/* Not on a phone row: there it is in the guest's edit form, so a row
            holds two buttons beside the name (192, G-02). */}
        <button type="button" className={[base.btnSm, base.btnDanger, styles.rowDelete].join(" ")} aria-label={`מחקו: ${g.name}`} onClick={() => onDelete(g.id, g.name)}>
          מחקו
        </button>
      </div>
      </div>
    </div>
  );
});

// The orders the list can be read in (192, G-02 — it had one: the order of adding).
const SORTS = [
  { value: "added",    label: "לפי סדר ההוספה" },
  { value: "newest",   label: "האחרונים שנוספו קודם" },
  { value: "name",     label: "לפי שם (א–ת)" },
  { value: "unseated", label: "מי שלא שובץ קודם" },
];
/* One guest is "אורח אחד" and its verb agrees (192): with a search down to a
   single guest the bulk actions said "להעביר 1 אורחים", "1 אורחים נמחקו". */
const oneOrMany = (n, one, many) => (n === 1 ? one : many);
const nGuests = (n) => oneOrMany(n, "אורח אחד", `${n} אורחים`);

// A header count's label with its unit, in two short lines (192 r3, AV-03):
// "אורחים / אישרו", and "אורח / אישר" for one.
const unitLabel = (n, one, many) => (n === 1 ? <>אורח <br />{one}</> : <>אורחים <br />{many}</>);

const byName = (a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), "he");

/* How many rows are drawn at once (192, P-05). With 1,000 guests every row
   was mounted — 15,800 elements, each keystroke and filter change walking all
   of them. The search, the filters and the bulk actions still cover the
   WHOLE list; only the drawing stops here, with "הציגו עוד" for the rest. */
const ROW_PAGE = 200;

// A touch screen (152 / 11.12). Read once: it does not change while the page is open.
const COARSE_POINTER = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

export default function GuestManagerScreen({ activeEvent: ev, patchEvent, go, showToast }) {
  // Position in the build order, from src/data/eventAreas.js — never a literal.
  const step = buildStep("guests");
  const next = nextBuildStep("guests");

  const { confirm, prompt, dialog } = useConfirm();
  const { guard, gate } = useShareGate();
  // Who opened their personal link (138). null until known — then no chip.
  const [linkViews] = useGuestLinkViews(ev.cloudId);
  // Corporate events use a business group set + default; everyone else the
  // family-oriented one. Custom groups (below) work regardless of type.
  const isBusiness   = ev.type === "אירוע עסקי";
  const baseGroups   = isBusiness ? BUSINESS_GROUP_OPTIONS : GROUP_OPTIONS;
  const defaultGroup = isBusiness ? BUSINESS_GROUP_OPTIONS[0] : "משפחה קרובה";
  const EF = emptyGuestForm(defaultGroup);
  // The guest being edited — its form opens UNDER its own row (192).
  const [editId, setEditId]       = useState(null);
  /* The open editor, its top brought under the sticky bars (scroll-margin in
     the CSS) — heading, side buttons and name field all in view. Centring the
     name field alone put the heading behind the bars on a phone (192). */
  const editorRef = useRef(null);
  useEffect(() => {
    if (editId) editorRef.current?.scrollIntoView?.({ block: "start", behavior: "instant" });
  }, [editId]);
  // Which of the three ways to add guests is open. The chooser sits at the TOP
  // of the screen: a host who types forty names by hand and only then discovers
  // the paste box and the shared link has been failed by the page.
  const [addWay, setAddWay]         = useState("manual"); // "manual" | "list" | "contacts"
  const showList                    = addWay === "list";
  const showContacts                = addWay === "contacts";   // 152
  /* Contacts picked on an earlier visit and kept on this device (152), not
     yet added. Coming back, the page opened on "פשוט להקליד" with no word of
     them (192, G-19). Read again whenever the way changes — adding them
     clears the draft. */
  const savedPicks = useMemo(() => {
    const d = loadContactsDraft(hostDraftKey(ev.id));
    return d ? Object.keys(d.picks).length : 0;
  }, [ev.id, addWay]);   // eslint-disable-line react-hooks/exhaustive-deps
  const contactsRef                 = useRef(null);
  const [listText, setListText]     = useState("");
  // null = still pasting. An array = the host is looking at what we understood.
  // Nothing reaches ev.guests while this is set.
  const [reviewRows, setReviewRows] = useState(null);
  const [listSide, setListSide]     = useState("bride");
  const [listGroup, setListGroup]   = useState(defaultGroup);
  const [filter, setFilter]       = useState({ side: "all", group: "all", rsvp: "all", search: "" });
  const [sort, setSort]           = useState("added");
  // The selects and the sort fold behind one button on a phone (192, G-02).
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The guest just added by hand: named under the form, one tap from their
  // row — it went in as row 1,001 at y=106,752 and the host saw only a toast.
  const [justAdded, setJustAdded] = useState(null);   // { id, name }
  const [flashId, setFlashId]     = useState(null);
  // Rows drawn (P-05), and a guest that must be among them — the one "הראו
  // ברשימה" goes to, even when it is row 1,001.
  const [rowLimit, setRowLimit]   = useState(ROW_PAGE);
  const [pinId, setPinId]         = useState(null);
  const addedGuest = justAdded ? ev.guests.find(g => g.id === justAdded.id) || null : null;
  // The add form's name field (the form itself is components/guests/GuestForm).
  const nameRef                   = useRef(null);

  // All group options: standard + event-level custom + any already on guests (legacy compat).
  // "אחר" is always last and acts as the trigger to create a new custom group.
  const allGroupOptions = Array.from(new Set([
    ...baseGroups.filter(g => g !== "אחר"),
    ...(ev.customGroups || []),
    ...ev.guests.map(g => g.group).filter(g => g && g !== "אחר" && !baseGroups.includes(g)),
    "אחר",
  ]));

  // Collab-table wording adapts to the event: "family" reads wrong for a
  // corporate event, so business events talk about "the team" instead.
  const collabWho   = isBusiness ? "הצוות" : "המשפחה";
  const collabWhoTo = isBusiness ? "לצוות" : "למשפחה";

  // Add a brand-new custom group to this event from anywhere a group is picked.
  // Saved to customGroups so it appears in every group list + the filter.
  const addCustomGroup = async (setSelected) => {
    const name = (await prompt("שם הקבוצה החדשה (למשל: חברים מהגן / צוות שיווק)", {
      placeholder: "שם הקבוצה",
      confirmLabel: "צרו קבוצה",
      maxLength: GROUP_NAME_MAX,
    }) || "").trim();
    if (!name) return;
    if (!allGroupOptions.includes(name)) {
      patchEvent(e => ({ ...e, customGroups: [...(e.customGroups || []), name] }));
    }
    setSelected(name);
  };
  const chooseListGroup = (value) =>
    value === "__addgroup__" ? addCustomGroup(setListGroup) : setListGroup(value);

  // Scoped to this event — see usePlan's header. (Every guest cap is Infinity
  // today, so nothing here changes behaviour; it changes which question is
  // being asked, so it stays right when a cap returns.)
  const { plan } = usePlan(ev);
  // The records cap (owner, 30.12 — WORKPLAN 195 decision 27): at 100% of the
  // package a NEW record is blocked, on every package, by every way in on
  // this screen — typing, paste, Excel, contacts. Editing is never blocked.
  // The plan's row cap (guestSlotsLeft) is Infinity while PLAN_GATES_ENFORCED
  // is off; the smaller of the two is the room, so every cap question on this
  // screen still goes through one number.
  const records   = useRecordsRoom(ev);
  const slotsLeft = Math.min(guestSlotsLeft(plan, ev.guests.length), records.room);
  const atCap     = slotsLeft === 0;
  // Said where the host tried to add, and the notice (with the upgrade
  // chooser) brought into view.
  const blockedAdd = () => {
    showToast(RECORDS_FULL_TEXT, "err");
    requestAnimationFrame(() => document.querySelector("[data-records-notice]")?.scrollIntoView?.({ block: "center", behavior: "instant" }));
  };
  // An import bigger than the room: said on the review screen, before the
  // host confirms — and again in the toast after (addFromList).
  const roomNote = (n) => (n > slotsLeft
    ? `יש מקום לעוד ${slotsLeft} רשומות בחבילה, ולכן ייכנסו רק ${slotsLeft} הראשונות. כדי להוסיף את כולן — מגדילים את החבילה.`
    : null);
  const withRoomNote = (note, n) => [note, roomNote(n)].filter(Boolean).join(" ") || null;

  /* No focus on mount (audit 3.10, V6). The name field sits under the "how to
     add guests" choice, the summary and the side picker, and focusing it on
     arrival scrolled the page ~1,070px down past all of it on a phone — and
     opened the keyboard — before the host had chosen anything. The field is
     focused when the host picks "פשוט להקליד בעצמכם", and after each save. */

  // Stable per event, so the memoised duplicates card is not redrawn by a
  // keystroke in the search box (192, P-05).
  const sideLabel = useCallback(s => getSideLabel(ev, s), [ev]);

  // The two places a host can type a guest — the add card at the top, and the
  // edit form under a row — both validate in GuestForm and land here.
  const addCustomGroupIfNew = (e, newCustom) => (newCustom && !e.customGroups?.includes(newCustom)
    ? [...(e.customGroups || []), newCustom]
    : e.customGroups || []);

  const addGuest = ({ form, group, newCustom }) => {
    if (atCap) { blockedAdd(); return false; }
    const guestGate = canAddGuest(plan, ev.guests.length);
    if (!guestGate.allowed) {
      showToast(guestGate.reason + " — שדרגו להוספת אורחים נוספים", "err");
      return false;
    }
    const newG = newGuestFromForm(form, uid(), group);
    patchEvent(e => Object.assign({}, e, { guests: e.guests.concat([newG]), customGroups: addCustomGroupIfNew(e, newCustom) }));
    showToast(form.name.trim() + " נוסף/ה לרשימה ✓");
    setJustAdded({ id: newG.id, name: newG.name });
    return true;
  };

  /* The row a guest is shown in — by id, not by a CSS selector built from it
     (an id is host data once it comes from the shared table). */
  const rowEl = (id) => [...document.querySelectorAll("[data-gid]")].find(el => el.dataset.gid === String(id)) || null;

  /* Back to the row (AV-01, M-02). The edit form folds away UNDER the row;
     the keyboard focus goes back to its "עריכה" button, which is where the
     host was before they opened it — and the row is brought out from under
     the bars. On a phone and an iPad the search bar sticks again the moment
     the form closes, right over the row the editor had brought to the top:
     the focused button was at 60–117px under it, a tap there hit "סינון
     ומיון", and scrollIntoView({block:"nearest"}) counted it as in view
     (192 r3). The bars are measured (revealBelowBars), after the frame in
     which the bar sticks again. */
  const closeEditor = (id) => {
    setEditId(null);
    if (id == null) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const row = rowEl(id);
      const btn = row?.querySelector("[data-act='edit']");
      if (!btn) return;
      btn.focus({ preventScroll: true });
      revealBelowBars(row);
    }));
  };

  /* To a guest's row: the filters cleared if they hide it, the row brought
     to the middle of the screen, marked for a moment, and the keyboard focus
     on its edit button. */
  const revealGuest = (id) => {
    if (!matchesFilter(ev.guests.find(g => g.id === id) || {})) setFilter({ side: "all", group: "all", rsvp: "all", search: "" });
    setPinId(id);
    setFlashId(id);
    // Not a smooth scroll: the rows off screen are laid out at an estimated
    // height (content-visibility) and take their real one as they come into
    // view, so a long glide lands thousands of pixels short. Jump, let the
    // rows on the way settle, and jump again.
    const land = (left) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const row = rowEl(id);
      if (!row) return;
      // "instant": reset.css makes the page scroll smooth by default.
      row.scrollIntoView?.({ block: "center", behavior: "instant" });
      if (left > 0) { land(left - 1); return; }
      row.querySelector("[data-act='edit']")?.focus({ preventScroll: true });
    }));
    land(3);
    setTimeout(() => setFlashId(f => (f === id ? null : f)), 2400);
  };

  const saveEdit = ({ form, group, newCustom }) => {
    const id = editId;
    if (!ev.guests.some(g => g.id === id)) {
      setEditId(null);
      showToast("האורח כבר נמחק", "err");
      return false;
    }
    patchEvent(e => {
      // applyGuestForm merges onto the STORED row, so every field this form
      // does not own — arrival, the gift recorded at the door, a flag some
      // future screen adds — comes through untouched, and the companion names
      // it did not touch stay exactly as typed. See utils/guestForm.js.
      const updated = e.guests.map(g => (g.id === id ? applyGuestForm(g, form, group) : g));
      return Object.assign({}, e, { guests: updated, customGroups: addCustomGroupIfNew(e, newCustom) });
    });
    showToast("פרטי האורח עודכנו ✓");
    closeEditor(id);
    return true;
  };

  // Parsed live so the button can say exactly what will be added — including
  // how many phones were detected, which is the point of the paste.
  const parsedList      = useMemo(() => parseGuestList(listText), [listText]);
  const parsedWithPhone = countWithPhone(parsedList);
  // Rows and SEATS are different numbers the moment a line says "+1", and the
  // seats are what the tables have to hold — so the button says both.
  const parsedSeats     = countSeats(parsedList);

  /**
   * Paste -> REVIEW, never paste -> guests.
   *
   * The import used to commit blind, which is what made a wrong guess into a
   * mess the host found a week later. Now the parse result is shown first and
   * nothing touches ev.guests until they confirm it.
   */
  const reviewFromList = () => {
    const parsed = parseGuestList(listText);
    if (parsed.length === 0) return;
    if (atCap) { blockedAdd(); return; }
    setReviewNote(withRoomNote(null, parsed.length));
    setReviewRows(buildImportRows(parsed, ev.guests));
  };

  // ── A spreadsheet (153) ────────────────────────────────────────────────────
  // Read by the code alone — the owner's rule is that AI comes in only when the
  // code truly cannot (164) — and shown on the same review screen as a paste.
  const sheetInputRef = useRef(null);
  const [readingSheet, setReadingSheet] = useState(false);   // false | true | "ai"
  const [reviewNote, setReviewNote] = useState(null);
  // The guests the last import added, so it can be taken back in one tap
  // (192, G-05) — a file read into the wrong side, or the wrong file.
  const [lastImport, setLastImport] = useState(null);   // { ids, n }
  const onSheetFile = async (file) => {
    if (!file) return;
    if (file.size > 5_000_000) { showToast("הקובץ גדול מדי (עד 5MB). שמרו רק את גיליון האורחים ונסו שוב.", "err"); return; }
    if (atCap) { blockedAdd(); return; }
    setReadingSheet(true);
    let XLSX;
    try { XLSX = await loadXlsx(); } catch {
      showToast(xlsxLoadMessage(), "err");
      setReadingSheet(false);
      if (sheetInputRef.current) sheetInputRef.current.value = "";
      return;
    }
    try {
      const aoa = sheetRowsFromBuffer(await file.arrayBuffer(), XLSX);
      const ctx = { labels: getSideLabels(ev), names: { bride: ev.brideName, groom: ev.groomName } };
      let res = readGuestSheet(aoa, ctx);
      let viaAI = false;
      // Only when the code found no column of names: ✦ AI reads which column
      // is which from the first rows, phones masked (153 / 164).
      // A header the code could not read still leaves it a guess (`guessed`):
      // shown only when AI is not there to read it.
      let guessNote = null;
      if (res.needsAI && isSupabaseConfigured && supabase) {
        setReadingSheet("ai");
        const m = await requestSheetMapping(supabase, aoa, ev.cloudId);
        if (m.ok) {
          res = readGuestSheet(aoa, ctx, { columns: m.columns, headerRow: m.headerRow });
          viaAI = true;
        } else if (!(res.guessed && res.rows.length)) {
          showToast(m.message, m.level); return;
        } else guessNote = "לא זיהינו את הכותרות בקובץ — זה מה שהבנו לבד. בדקו כל עמודה לפני ההוספה.";
      } else if (res.guessed && res.rows.length) {
        guessNote = "לא זיהינו את הכותרות בקובץ — זה מה שהבנו לבד. בדקו כל עמודה לפני ההוספה.";
      }
      if ((res.needsAI && !res.guessed && !viaAI) || res.rows.length === 0) {
        showToast(res.needsAI
          ? "לא מצאנו בקובץ עמודה של שמות. נסו את התבנית שלנו, או העתיקו את השמות מהקובץ והדביקו כאן."
          : "לא מצאנו אורחים בקובץ.", "warn");
        return;
      }
      setReviewNote(withRoomNote(viaAI ? "✦ AI זיהה את העמודות בקובץ — עברו על השורות לפני ההוספה." : guessNote, res.rows.length));
      // A group written a little differently from one the event has is that
      // group; any other becomes a new group in the list (owner 11.12).
      const rows = res.rows.map(r => (r.group ? { ...r, group: matchGroup(r.group, allGroupOptions) } : r));
      setReviewRows(buildImportRows(rows, ev.guests));
    } catch {
      showToast("לא הצלחנו לקרוא את הקובץ. שמרו אותו כ-Excel (xlsx) ונסו שוב.", "err");
    } finally {
      setReadingSheet(false);
      if (sheetInputRef.current) sheetInputRef.current.value = "";
    }
  };
  const downloadTemplate = async () => {
    let XLSX;
    try { XLSX = await loadXlsx(); } catch { showToast(xlsxLoadMessage(), "err"); return; }
    const ws = XLSX.utils.aoa_to_sheet(templateSheetRows(getSideLabels(ev)));
    ws["!cols"] = TEMPLATE_COLS;
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, "רשימת אורחים");
    // What to write in each column — this event's two sides and its groups.
    const help = XLSX.utils.aoa_to_sheet(templateHelpRows(getSideLabels(ev), allGroupOptions));
    help["!cols"] = [{ wch: 26 }, { wch: 80 }];
    XLSX.utils.book_append_sheet(wb, help, "מה לכתוב");
    XLSX.writeFile(wb, "תבנית-רשימת-אורחים.xlsx");
  };

  const addFromList = (skipDuplicates = false) => {
    // Whatever the host left in the review is what gets added — their
    // corrections, not our guesses — less whoever is already on the list,
    // unless the host unticked that (192, G-04).
    const allRows = readyImportRows(reviewRows || [], { skipDuplicates });
    if (allRows.length === 0) return;
    if (atCap) { blockedAdd(); return; }
    // Take what fits rather than rejecting the whole paste. Refusing 400 names
    // because 80 fit left the host with nothing and no way to see which ones
    // would have gone in.
    const rows    = allRows.slice(0, slotsLeft);
    const skipped = allRows.length - rows.length;
    const alreadyListed = readyImportRows(reviewRows || []).length - allRows.length;
    const newGuests = rows.map(r => ({
      // "ציון ציוני+1 (מיכל ציוני)" is ONE row of TWO seats — count is the seats
      // and companions the other names, exactly as the edit form stores them.
      // Hard-coding count: 1 here is what threw every "+1" in a pasted list
      // away, silently, along with the companion's name.
      // A spreadsheet row carries its own side and group (153); a pasted
      // line takes the panel's.
      id: uid(), name: r.name, count: r.count || 1, side: r.side || listSide, group: r.group || listGroup,
      phone: r.phone, notes: r.notes || "", rsvp: "pending", meal: MEAL_DEFAULT,
      companions: r.companions || [],
    }));
    patchEvent(e => Object.assign({}, e, { guests: e.guests.concat(newGuests) }));
    setLastImport({ ids: newGuests.map(g => g.id), n: newGuests.length });
    const withPhone = countWithPhone(rows);
    const seats     = countSeats(rows);
    showToast(
      oneOrMany(newGuests.length, "נוסף אורח אחד", "נוספו " + newGuests.length + " אורחים") +
      (seats > newGuests.length ? ` · ${seats} מקומות` : "") +
      (withPhone ? ` · ${withPhone} עם טלפון` : "") +
      (alreadyListed ? ` · ${alreadyListed} שכבר ברשימה לא נוספו שוב` : "") +
      (skipped ? ` · ${skipped} לא נוספו — הגעתם למספר הרשומות בחבילה` : "") + " ✓",
      skipped ? "warn" : undefined
    );
    setListText("");
    setReviewRows(null);
    // Added — the contacts picks kept on the device are done with (152).
    if (showContacts) clearContactsDraft(hostDraftKey(ev.id));
    setAddWay("manual");
    setTimeout(() => nameRef.current && nameRef.current.focus(), 50);
  };

  /* Guests out of the event, with everything that points at them: the seat,
     constraints (ConstraintsScreen hides rows whose guest is gone, but
     autoAssign still unions through them — two guests stayed glued together by
     a rule the host could no longer see or delete; the collab delete path
     already did this) and locks. One place for one delete, a filtered bulk
     delete and the undo of an import (192, G-05). */
  const removeGuests = (ids) => {
    const gone = new Set(ids);
    if (editId && gone.has(editId)) setEditId(null);
    patchEvent(e => Object.assign({}, e, {
      guests:       e.guests.filter(g => !gone.has(g.id)),
      seating:      Object.fromEntries(Object.entries(e.seating || {}).filter(([gid]) => !gone.has(gid))),
      constraints:  (e.constraints  || []).filter(c => !gone.has(c.guestA) && !gone.has(c.guestB)),
      lockedGuests: (e.lockedGuests || []).filter(g => !gone.has(g)),
    }));
  };

  /* 195.7a — a cloud-backed event keeps earlier versions (גרסאות קודמות), so
     a delete there is no longer final. Signed out, or not yet in the cloud,
     it still is. */
  const undoNote = isSupabaseConfigured && !!ev.cloudId
    ? "\n\nאורח שנמחק — אפשר להחזיר מגרסה קודמת (פרטי האירוע ← גרסאות קודמות)."
    : "\n\nפעולה זו אינה ניתנת לביטול.";
  const delGuest = async (id, name) => {
    const tableId   = ev.seating[id];
    const tableName = tableId ? (ev.tables.find(t => t.id === tableId)?.name || null) : null;
    /* Only where a shared table exists (192, G-17): every event is minted a
       collab token, so the sentence was on every delete — signed out, never
       shared. The table lives in the cloud, and only while its link is on. */
    const sharedTable = isSupabaseConfigured && !!ev.cloudId && !!ev.tokens?.collab && ev.collabActive !== false;
    const collabNote = sharedTable ? `\n\nהאורח יימחק גם מהטבלה השיתופית של ${collabWho}.` : "";
    // "שולחן 12" already says שולחן (M-14: "שובץ לשולחן שולחן 12").
    const atTable = tableName && (/^שולחן(\s|$)/.test(tableName) ? "ל" + tableName : "לשולחן " + tableName);
    const msg = tableName
      ? "למחוק את \"" + name + "\"?\n\nהאורח שובץ " + atTable + " — שיבוצו יוסר אוטומטית." + collabNote + undoNote
      : "למחוק את \"" + name + "\" מרשימת האורחים?" + collabNote + undoNote;
    if (!await confirm(msg, { danger: true, confirmLabel: "מחקו" })) return;
    removeGuests([id]);
    showToast(name + " הוסר/ה מהרשימה ✓");
  };

  const rsvpLabel = v => RSVP_OPTIONS.find(o => o.value === v)?.label || "ממתין";
  const mealLabel = v => MEAL_OPTIONS.find(o => o.value === v)?.label || "";

  // Excel is a report, not a workspace: one button that always downloads the
  // full, current guest list as a spreadsheet.
  const exportGuestsExcel = async () => {
    let XLSX;
    try { XLSX = await loadXlsx(); } catch { showToast(xlsxLoadMessage(), "err"); return; }
    // Rows built in utils/guestListSheet.js — which also carries the
    // companion names this export used to drop (89), and each guest's table
    // (192, G-15: half the list was seated and the file did not say where).
    const tableName = (id) => tableOf(id)?.name || "";
    const ws = XLSX.utils.aoa_to_sheet(guestListSheetRows(ev.guests, { sideLabel, mealLabel, tableName }));
    ws["!cols"] = GUEST_SHEET_COLS;
    const wb = XLSX.utils.book_new();
    // Right to left, like the template (G-15: the export opened LTR).
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, "רשימת אורחים");
    XLSX.writeFile(wb, guestExportFileName(ev.name));
  };

  // Open WhatsApp to a specific guest with a personal invite.
  //
  // The link is the INVITATION stage's own (checklist 88): the event site when
  // it is published, else the page that stage falls back to — never a raw
  // /invite/ link to a site that says "not published yet", which is what this
  // button sent until the 29.9 review. Guarded like every other send (a guest-
  // mode link resolves to nothing), and recorded as sent on the messages
  // screen, so the sequence there knows this family already got it.
  // Was a second copy of the phone normaliser with its own divergences (no
  // minimum length, so "050" produced wa.me/97250) and a raw `ל${ev.name}`,
  // which reads "להחתונה של דנה" — in Hebrew the attached ל absorbs the
  // definite article. renderTemplate + whatsappLink already handle both, and
  // they are the versions that have tests (via utils/personalInvite.js).
  // Since 138 the link is the guest's PERSONAL one: the page greets them by
  // name, their answer lands on this row, and the row says when they opened it.
  const waGuest = (guest) => guard("ההזמנה לאורח", () => {
    const linkToken = ensureGuestLinkToken(guest, patchEvent);
    const msg = personalInviteMessage(ev, { ...guest, linkToken }, window.location.origin);
    const url = whatsappLink(guest.phone, msg);
    window.open(url || ("https://wa.me/?text=" + encodeURIComponent(msg)), "_blank", "noopener");
    markInvitationSent(patchEvent, guest.id);
  });

  /* The filtered, sorted list — computed once per change, not on every
     render (192, P-05), and the search read a beat behind the typing: with
     1,000 guests at 4x CPU a keystroke in the box took 250–900ms, because
     each letter refiltered and redrew the list before the next could land. */
  const search = useDeferredValue(filter.search);
  const { matchesFilter, matching, visible } = useMemo(() => {
    const hit = guestSearch(search);
    const matchesFilter = (g) => {
      if (filter.side !== "all" && g.side !== filter.side) return false;
      if (filter.group !== "all" && g.group !== filter.group) return false;
      if (filter.rsvp !== "all" && (g.rsvp || "pending") !== filter.rsvp) return false;
      if (hit && !hit(g)) return false;
      return true;
    };
    // What the filter picked — the bulk actions act on exactly these.
    const matching = ev.guests.filter(matchesFilter);
    // What is drawn: the same, plus the guest being edited even when the edit
    // takes them out of the filter — the form is under their row — in the
    // order the host picked.
    const shownRows = editId && !matching.some(g => g.id === editId)
      ? ev.guests.filter(g => g.id === editId || matchesFilter(g))
      : matching;
    const seated = ev.seating || {};
    const visible = sort === "added" ? shownRows
      : sort === "newest" ? shownRows.slice().reverse()
      : sort === "name" ? shownRows.slice().sort(byName)
      : shownRows.filter(g => !seated[g.id]).concat(shownRows.filter(g => seated[g.id]));
    return { matchesFilter, matching, visible };
  }, [ev.guests, ev.seating, filter.side, filter.group, filter.rsvp, search, sort, editId]);
  // What is DRAWN: the first rowLimit of them, and on their own after those
  // the row being edited or revealed (components/guests/rowWindow.js).
  const { head: drawn, tail: drawnFar } = useMemo(
    () => rowWindow(visible, rowLimit, [editId, pinId]),
    [visible, rowLimit, editId, pinId],
  );
  const drawnCount = drawn.length + drawnFar.length;
  /* What was SAVED, read back from the stored row — the side, the group, the
     seats, the phone as it was stored, the companions — right where the host
     is typing: inside the form, directly above the name field the cursor goes
     back to (192 r3, G-02). Above the whole form it was the side picker and
     the group away from that field, and off screen after an add on a phone.
     The row itself is at the far end of the list (192, G-02). */
  const justAddedLine = addedGuest && (
    <p className={styles.justAdded} role="status">
      <span>
        נוסף/ה לרשימה: <b>{addedGuest.name}</b>
        {(addedGuest.count || 1) > 1 ? ` +${(addedGuest.count || 1) - 1}` : ""}
        <span className={styles.justAddedMeta}>
          {" · " + sideLabel(addedGuest.side) + " · " + addedGuest.group}
          {addedGuest.phone ? <>{" · "}<bdi dir="ltr">{addedGuest.phone}</bdi></> : ""}
          {guestCompanionNames(addedGuest).length ? " · עם " + guestCompanionNames(addedGuest).join(", ") : ""}
        </span>
      </span>
      <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => revealGuest(justAdded.id)}>
        הראו ברשימה
      </button>
    </p>
  );

  const filtersSet = (filter.side !== "all") + (filter.group !== "all") + (filter.rsvp !== "all") + (sort !== "added");

  const bulkSetRsvp = async (rsvpValue) => {
    const ids = new Set(matching.map(g => g.id));
    // One tap used to overwrite every filtered guest's answer — a confirmed
    // family of 8 became "declined", silently left the meal and seat counts,
    // and stayed seated (29.9 review). Say how many, and how many answers
    // that differ will be replaced.
    const label0 = RSVP_OPTIONS.find(o => o.value === rsvpValue)?.label || rsvpValue;
    const changing = matching.filter(g => (g.rsvp || "pending") !== rsvpValue && (g.rsvp || "pending") !== "pending").length;
    const ok = await confirm(
      `לסמן ${nGuests(ids.size)} כ"${label0}"?` +
      (!changing ? ""
        : ids.size === 1 ? "\n\nהוא כבר ענה אחרת — התשובה שלו תוחלף."
        : changing === 1 ? "\n\nאחד מהם כבר ענה אחרת — התשובה שלו תוחלף."
        : `\n\n${changing} מהם כבר ענו אחרת — התשובה שלהם תוחלף.`),
      { confirmLabel: "סמנו", danger: changing > 0 },
    );
    if (!ok) return;
    patchEvent(e => ({
      ...e,
      guests: e.guests.map(g => ids.has(g.id) ? { ...g, rsvp: rsvpValue } : g),
    }));
    const label = RSVP_OPTIONS.find(o => o.value === rsvpValue)?.label || rsvpValue;
    showToast(`${oneOrMany(ids.size, "אורח אחד עודכן", `${ids.size} אורחים עודכנו`)} ל"${label}" ✓`);
  };

  const undoImport = async () => {
    if (!lastImport) return;
    const ids = new Set(lastImport.ids);
    const still = ev.guests.filter(g => ids.has(g.id));
    if (!still.length) { setLastImport(null); return; }
    const seated = still.filter(g => ev.seating[g.id]).length;
    // Taking back what was just added needs no question — unless some of it
    // has been seated since, which the undo would also take back.
    if (seated && !await confirm(
      `להסיר את ${oneOrMany(still.length, "האורח שנוסף", `${still.length} האורחים שנוספו`)} מהרשימה?\n\n` +
      (still.length === 1 ? "הוא כבר שובץ — השיבוץ שלו יוסר."
        : seated === 1 ? "אחד מהם כבר שובץ — השיבוץ שלו יוסר."
        : `${seated} מהם כבר שובצו — השיבוץ שלהם יוסר.`),
      { danger: true, confirmLabel: "הסירו" },
    )) return;
    removeGuests(still.map(g => g.id));
    setLastImport(null);
    showToast(`ההוספה בוטלה — ${oneOrMany(still.length, "אורח אחד הוסר", `${still.length} אורחים הוסרו`)} ✓`);
  };

  /* The filtered rows, all at once (192, G-05). A list pasted into the wrong
     side or group meant 50 × (עריכה → change → save); a bad import meant
     50 × (מחקו → confirm). One confirm that says how many, then done. */
  const bulkMove = async (field, value, label) => {
    const ids = new Set(matching.map(g => g.id));
    const already = matching.filter(g => g[field] === value).length;
    if (already === ids.size) { showToast(`${oneOrMany(ids.size, "האורח המסונן", `כל ${ids.size} המסוננים`)} כבר ב${label}`); return; }
    if (!await confirm(`להעביר ${nGuests(ids.size)} ל${label}?`, { confirmLabel: "העבירו" })) return;
    patchEvent(e => ({ ...e, guests: e.guests.map(g => (ids.has(g.id) ? { ...g, [field]: value } : g)) }));
    showToast(`${oneOrMany(ids.size, "אורח אחד הועבר", `${ids.size} אורחים הועברו`)} ל${label} ✓`);
  };
  const bulkSide = (side) => side && bulkMove("side", side, sideLabel(side));
  const bulkGroup = (group) => {
    if (!group) return;
    if (group === "__addgroup__") { addCustomGroup(g => bulkMove("group", g, "קבוצה " + g)); return; }
    bulkMove("group", group, "קבוצה " + group);
  };
  const bulkDelete = async () => {
    const ids = matching.map(g => g.id);
    const seated = matching.filter(g => ev.seating[g.id]).length;
    const ok = await confirm(
      `למחוק ${nGuests(ids.length)} מהרשימה?` +
      (!seated ? ""
        : ids.length === 1 ? "\n\nהוא משובץ — השיבוץ שלו יוסר."
        : seated === 1 ? "\n\nאחד מהם משובץ — השיבוץ שלו יוסר."
        : `\n\n${seated} מהם משובצים — השיבוץ שלהם יוסר.`) +
      undoNote,
      { danger: true, confirmLabel: oneOrMany(ids.length, "מחקו", `מחקו ${ids.length}`) },
    );
    if (!ok) return;
    removeGuests(ids);
    setFilter({ side: "all", group: "all", rsvp: "all", search: "" });
    showToast(`${oneOrMany(ids.length, "אורח אחד נמחק", `${ids.length} אורחים נמחקו`)} ✓`);
  };

  const groups     = Array.from(new Set(ev.guests.map(g => g.group))).sort();
  /* PEOPLE, not rows (192, G-06): a family of five is one row and five
     people. The pills counted rows — "220 סה״כ" for 476 invited — and 476
     appeared nowhere on the screen. The same rule as the hub's "מוזמנים" /
     "אישרו הגעה" and the seating screen's seat count. */
  const people     = (list) => list.reduce((s, g) => s + Math.max(1, Number(g.count) || 1), 0);
  const nInvited   = people(ev.guests);
  const nBride     = people(ev.guests.filter(g => g.side === "bride"));
  const nGroom     = people(ev.guests.filter(g => g.side === "groom"));
  const nSeated    = people(ev.guests.filter(g => ev.seating[g.id]));
  const nConfirmed = people(ev.guests.filter(g => g.rsvp === "confirmed"));
  const nDeclined  = people(ev.guests.filter(g => g.rsvp === "declined"));
  // MEALS, not rows: a row is a party, and a vegetarian family of four is four
  // vegetarian meals. And a guest who declined eats nothing. The chips counted
  // rows including declined ones, which is not a number a kitchen can use
  // (107, 28.9).
  const coming     = ev.guests.filter(g => g.rsvp !== "declined");
  const comingSeats = coming.reduce((s, g) => s + Math.max(1, g.count || 1), 0);
  const mealCounts = MEAL_OPTIONS.reduce((acc, o) => {
    const n = coming.filter(g => (g.meal || MEAL_DEFAULT) === o.value)
                    .reduce((s, g) => s + Math.max(1, g.count || 1), 0);
    if (n > 0) acc.push({ ...o, n });
    return acc;
  }, []).filter(o => o.value !== MEAL_DEFAULT || o.n < comingSeats);
  // The meal chips count everyone who has not declined — including those who
  // have not answered yet, while the RSVP screen's forecast counts confirmed
  // guests only. Two honest numbers for two questions; this one now says what
  // it includes (ב3, owner 2.10).
  const unansweredSeats = coming.filter(g => g.rsvp !== "confirmed")
                                .reduce((s, g) => s + Math.max(1, g.count || 1), 0);
  const tableById  = useMemo(() => new Map(ev.tables.map(t => [t.id, t])), [ev.tables]);
  const tableOf    = id => { const tid = ev.seating[id]; return tid ? tableById.get(tid) || null : null; };

  // The row callbacks must keep their identity across renders, or every
  // memoised GuestRow re-renders anyway. They call through a ref to the
  // current render's handlers, refreshed after each commit — a click only
  // ever happens after one.
  const rowActions = useRef(null);
  useLayoutEffect(() => {
    rowActions.current = {
      wa: waGuest,
      del: delGuest,
      // The form opens under the row itself (192): no jump to the top of a
      // 25,000px page, and the place in the list is kept.
      edit: (g) => setEditId(g.id),
    };
  });
  const onRowWa     = useCallback((g) => rowActions.current.wa(g), []);
  const onRowEdit   = useCallback((g) => rowActions.current.edit(g), []);
  const onRowDelete = useCallback((id, name) => rowActions.current.del(id, name), []);
  const isFiltered = filter.side !== "all" || filter.group !== "all" || filter.rsvp !== "all" || filter.search.trim() !== "";

  // The side and group every pasted / picked name gets — shared by the paste
  // panel and the contacts panel (152).
  const listAssign = (
    <div className={styles.listAddRow}>
      <div className={base.seg} role="group" aria-label="הצד שכל השמות ברשימה יקבלו">
        {["bride", "groom"].map(s => (
          <button
            key={s}
            type="button"
            aria-pressed={listSide === s}
            className={[base.segBtn, styles.noWrap, listSide === s ? (s === "bride" ? base.segBride : base.segGroom) : ""].filter(Boolean).join(" ")}
            onClick={() => setListSide(s)}
          >
            {sideLabel(s)}
          </button>
        ))}
      </div>
      <select
        className={base.select}
        aria-label="הקבוצה שכל השמות ברשימה יקבלו"
        value={listGroup}
        onChange={e => chooseListGroup(e.target.value)}
      >
        {allGroupOptions.filter(g => g !== "אחר").map(g => <option key={g} value={g}>{g}</option>)}
        <option value="__addgroup__">+ קבוצה חדשה…</option>
      </select>
    </div>
  );

  /* One guest's row — and their edit form under it while it is open. */
  const renderRow = (g) => (
    <Fragment key={g.id}>
      <GuestRow
        g={g}
        table={tableOf(g.id)}
        isEditing={editId === g.id}
        flash={flashId === g.id}
        sideText={sideLabel(g.side)}
        mealText={g.meal && g.meal !== MEAL_DEFAULT ? mealLabel(g.meal) : ""}
        rsvpText={rsvpLabel(g.rsvp)}
        viewStatus={(g.rsvp || "pending") === "pending" ? linkViewStatus(g, linkViews) : ""}
        onWa={onRowWa}
        onEdit={onRowEdit}
        onDelete={onRowDelete}
      />
      {g.id === editId && (
        <div ref={editorRef} className={[base.card, base.cardEdit, styles.inlineEditor].join(" ")}
          role="group" aria-label={"עריכת אורח — " + g.name}>
          <SectionLabel>{"עריכת אורח — " + g.name}</SectionLabel>
          <GuestForm
            key={g.id}
            mode="edit"
            initial={guestToForm(g, defaultGroup)}
            groupOptions={allGroupOptions}
            defaultGroup={defaultGroup}
            sideLabel={sideLabel}
            onSubmit={saveEdit}
            onCancel={() => closeEditor(g.id)}
            onDelete={() => onRowDelete(g.id, g.name)}
            focusOnMount
          />
          {/* 138 — this guest's own link: their name on the invitation, the
              form filled in, the answer on this row. */}
          <div className={styles.personalLink} data-tour="guests.personal">
            <span className={styles.personalLinkTitle}>
              קישור אישי
              <ViewChip status={linkViewStatus(g, linkViews)} view={linkViewOf(g, linkViews)} />
            </span>
            <span className={base.fieldHint}>
              הקישור פותח את ההזמנה עם השם „<bdi>{g.name}</bdi>”, הטופס כבר ממולא, והתשובה נכנסת לשורה הזאת.
            </span>
            <PersonalLinkActions ev={ev} guest={g} patchEvent={patchEvent} showToast={showToast} guard={guard} />
            <ReplacePersonalLink key={g.id} guest={g} patchEvent={patchEvent} confirm={confirm} showToast={showToast} />
          </div>
        </div>
      )}
    </Fragment>
  );

  return (
    <div className={base.page}>
      {dialog}
      {gate}
      <PageHeader
        title="אורחים"
        mark="guests"
        /* What this screen IS, in one line — because the owner's hosts kept
           trying to answer questions here that only the guest can answer. */
        sub="רשימת המוזמנים: מי הוזמן, מאיזה צד, וכמה מקומות לשמור לו. מי באמת הגיע נרשם ביום האירוע, בעמדת הכניסה."
        aside={
          /* Four numbers, one of them leading. The sides and the meal
             breakdown moved to the quiet strip below the header: eleven equal
             boxes in five ink colours gave the eye nowhere to land. */
          /* Each label names its unit (192 r3, AV-03) — the hub's words:
             "אורחים" are people, "רשומות" rows of the list. "238 אישרו"
             beside "220 רשומות" read as 238 of the 220. Two short lines, so
             the five still fit one row on a phone. */
          <div className={base.pills} data-tour="guests.counts" data-tour-fit>
            <StatPill n={nInvited} label={unitLabel(nInvited, "הוזמן", "הוזמנו")} primary />
            {nInvited !== ev.guests.length && <StatPill n={ev.guests.length} label={ev.guests.length === 1 ? <>רשומה <br />ברשימה</> : <>רשומות <br />ברשימה</>} />}
            {nConfirmed > 0 && <StatPill n={nConfirmed} label={unitLabel(nConfirmed, "אישר", "אישרו")} color="var(--green)" />}
            {nDeclined > 0 && <StatPill n={nDeclined} label={unitLabel(nDeclined, "סירב", "סירבו")} color="var(--red)" />}
            {nSeated > 0 && <StatPill n={nSeated} label={unitLabel(nSeated, "שובץ", "שובצו")} color="var(--green)" />}
          </div>
        }
      />

      {ev.guests.length > 0 && (
        <div className={base.statStrip}>
          <span className={base.statStripLabel}>פילוח:</span>
          <span className={base.statChip}>
            <SideDot side="bride" /><span className={base.statChipN}>{nBride}</span> {sideLabel("bride")}
          </span>
          <span className={base.statChip}>
            <SideDot side="groom" /><span className={base.statChipN}>{nGroom}</span> {sideLabel("groom")}
          </span>
          {mealCounts.map(m => (
            <span key={m.value} className={base.statChip}>
              <span className={base.statChipN}>{m.n}</span> {m.value === "none" ? "בלי מנה" : m.n === 1 ? `מנה ${m.label}` : `מנות ${m.label}`}
            </span>
          ))}
          {mealCounts.length > 0 && unansweredSeats > 0 && (
            <span className={base.statChip}>
              {unansweredSeats === 1 ? "כולל מקום אחד שעוד לא ענה" : `כולל ${unansweredSeats} מקומות שעוד לא ענו`}
            </span>
          )}
        </div>
      )}

      <div className={base.stepGuide}>
        {/* From the model — see the note in TableBuilderScreen. */}
        <span className={base.stepBadge}>
          {"שלב " + step.num + " מתוך " + BUILD_STEP_COUNT + " — " + step.label}
        </span>
        <span className={base.stepText}>בחרו איך להכניס את המוזמנים, ואחר כך ממשיכים לשולחנות. הכל נשמר לבד.</span>
      </div>

      {/* 195.8 + 30.12 — the records notice: 90% / 95%, and at 100% the block
          with the upgrade chooser. While the list is full it stays here, without
          ✕ — it is why the add button is shut. */}
      <RecordsNotice ev={ev} blocking={records.full} />
      {/* Rows this device let go when the cloud was full (review of 30.12 #5). */}
      <UnsavedRowsNotice ev={ev} />

      {/* ── The three ways in — FIRST, because they are what the page is for ──
          They used to sit under the manual form: a host typed forty names by
          hand and only then met the paste box and the shared link. Each option
          is titled by what HAPPENS, not by what it is called. */}
      <div className={styles.ways} data-tour="guests.ways">
          {/* "מה ההבדל?" on the heading's own line (192 r3, M-03): on its own
              line under the four ways it cost 52px of a phone's first screen,
              and the add form's first field was below it. Opened, the
              explanations take the full width under the heading. */}
          <div className={styles.waysHead}>
            <SectionLabel>איך להכניס את המוזמנים לרשימה</SectionLabel>
            <details className={styles.waysHelp}>
              <summary>מה ההבדל?</summary>
              <dl>
                <dt>להקליד</dt>
                <dd>אתם ממלאים שם, טלפון וכמה מקומות לשמור. הצד והקבוצה נשארים כפי שבחרתם, כך שאפשר להזין משפחה שלמה ברצף.</dd>
                <dt>להדביק רשימה</dt>
                <dd>שמות בהודעת וואטסאפ, בפתק או בגיליון — מדביקים הכל בבת אחת, שם אחד בכל שורה. טלפון שנמצא באותה שורה נקלט לבד. כולם נכנסים לאותו צד ולאותה קבוצה. יש לכם כבר קובץ אקסל? מעלים אותו כמו שהוא — הצד והקבוצה של כל אחד נלקחים מהקובץ.</dd>
                <dt>מאנשי הקשר</dt>
                <dd>מייצאים את אנשי הקשר מהטלפון לקובץ ומעלים אותו (באנדרואיד אפשר גם לבחור ישר). עוברים על הרשימה — או אחד-אחד, בהחלקה — ובוחרים מי מוזמן וכמה הם. הקובץ לא נשלח אלינו.</dd>
                <dt>לשלוח קישור</dt>
                <dd>שולחים קישור אחד בוואטסאפ. כל מי שפותח אותו מוסיף את המוזמנים שלו לאותה טבלה, בלי הרשמה ובלי סיסמה. כל שורה שהושלמה מופיעה כאן מיד.</dd>
              </dl>
            </details>
          </div>
          <div className={styles.waysGrid}>
            <button
              type="button"
              className={[styles.way, addWay === "manual" ? styles.wayOn : ""].filter(Boolean).join(" ")}
              aria-pressed={addWay === "manual"}
              aria-label="פשוט להקליד בעצמכם"
              onClick={() => { setAddWay("manual"); setTimeout(() => nameRef.current && nameRef.current.focus(), 50); }}
            >
              <span className={styles.wayIcon}><Icon name="edit" size={18} /></span>
              <span className={styles.wayTitle}>פשוט להקליד בעצמכם</span>
              <span className={styles.wayShort} aria-hidden="true">להקליד</span>
            </button>

            <button
              type="button"
              className={[styles.way, addWay === "list" ? styles.wayOn : ""].filter(Boolean).join(" ")}
              aria-pressed={addWay === "list"}
              aria-label="להדביק רשימה שכבר יש לכם"
              onClick={() => setAddWay("list")}
            >
              <span className={styles.wayIcon}><Icon name="clipboard" size={18} /></span>
              <span className={styles.wayTitle}>להדביק רשימה שכבר יש לכם</span>
              <span className={styles.wayShort} aria-hidden="true">להדביק רשימה</span>
            </button>

            <button
              type="button"
              className={[styles.way, addWay === "contacts" ? styles.wayOn : ""].filter(Boolean).join(" ")}
              aria-pressed={addWay === "contacts"}
              aria-label="לבחור מאנשי הקשר בטלפון"
              onClick={() => { setReviewRows(null); setAddWay("contacts"); }}
            >
              <span className={styles.wayIcon}><Icon name="phone" size={18} /></span>
              <span className={styles.wayTitle}>לבחור מאנשי הקשר בטלפון</span>
              <span className={styles.wayShort} aria-hidden="true">מאנשי הקשר</span>
            </button>

            <button
              type="button"
              className={styles.way}
              aria-label={`לשלוח קישור ${collabWhoTo} — והם ממלאים`}
              onClick={() => go("collab")}
            >
              <span className={styles.wayIcon}><Icon name="link" size={18} /></span>
              <span className={styles.wayTitle}>לשלוח קישור {collabWhoTo} — והם ממלאים</span>
              <span className={styles.wayShort} aria-hidden="true">קישור {collabWhoTo}</span>
            </button>
          </div>
          {/* The explanations fold away (136 stage D: "ההסברים מתקפלים"). As
              three open cards they put the add form ~1,050px down at 390 and
              the name field at ~1,380. The buttons say what each way IS; how it
              works is one tap away. */}
          {savedPicks > 0 && !showContacts && (
            <p className={styles.resume}>
              <span>{savedPicks === 1 ? "בחרתם איש קשר אחד ועוד לא הוספתם אותו." : `בחרתם ${savedPicks} אנשי קשר ועוד לא הוספתם אותם.`}</span>
              <button type="button" className={[base.btnSm, base.btnGhost].join(" ")}
                onClick={() => { setReviewRows(null); setAddWay("contacts"); }}>
                להמשיך מאיפה שעצרתם
              </button>
            </p>
          )}
      </div>

      <div className={base.card} data-tour="guests.form">
        <SectionLabel>
          {showList ? "הדביקו את הרשימה" : showContacts ? "בחירה מאנשי הקשר" : "הוספת אורח"}
        </SectionLabel>

        {(showList || showContacts) && (
          <div className={styles.listAddPanel}>
            {/* One example, not a format spec. A host with a list already in
                WhatsApp will not rewrite it to match our rules — so the parser
                stays forgiving and this shows the shape that gets the most out
                of it, rather than demanding it. The example is wrapped in <bdi>
                because it mixes Hebrew names with a Latin-digit phone number,
                and the neutral parentheses between them would otherwise resolve
                against the surrounding paragraph (bug class 7). */}
            {showList && <p className={styles.listAddHint}>
              שם אחד בכל שורה. הצורה שנקלטת הכי טוב:{" "}
              <bdi className={styles.listAddSample}>ישראל ישראלי (מיכל, אורי, תמר) 052-1234567</bdi>{" "}
              — השם הראשי, מי שמצטרף אליו בסוגריים, והטלפון. תקבלו שורה אחת עם ארבעה
              מקומות וכל השמות. גם רשימה פשוטה של שמות בלבד עובדת, וגם "+1"; מה שלא
              יזוהה תוכלו לתקן במסך האישור לפני שמשהו נכנס. בחרו למטה לאיזה צד ולאיזו
              קבוצה כולם שייכים; אפשר לשנות לכל אחד בנפרד אחר כך.
            </p>}
            {reviewRows ? (
              <ImportReview
                rows={reviewRows}
                existingGuests={ev.guests}
                onChange={setReviewRows}
                onConfirm={addFromList}
                onCancel={() => {
                  setReviewRows(null);
                  // Back to the contacts picker — where they were (152).
                  if (showContacts) setTimeout(() => contactsRef.current?.scrollIntoView?.({ block: "start" }), 0);
                }}
                disabled={atCap}
                sideLabel={sideLabel}
                note={reviewNote}
              />
            ) : null}
            {/* The picker stays MOUNTED under the review, only hidden: going
                back from the review returns to the same card and the same
                picks (owner 11.12 — "כשחזרתי הוא מחק את כל מה שעשיתי"). */}
            {showContacts ? (
              <div hidden={!!reviewRows} ref={contactsRef}>
                {listAssign}
                <ContactsPicker
                  draftKey={hostDraftKey(ev.id)}
                  existingGuests={ev.guests}
                  onCancel={() => setAddWay("manual")}
                  onPicked={rows => {
                    if (atCap) { blockedAdd(); return; }
                    setReviewNote(withRoomNote(null, rows.length));
                    setReviewRows(buildImportRows(rows, ev.guests));
                  }}
                />
              </div>
            ) : !reviewRows && (
            <>
            {/* 153 — a spreadsheet they already have, or our template. */}
            <div className={styles.sheetRow}>
              <button type="button" className={base.btnSecondary} onClick={() => sheetInputRef.current?.click()} disabled={readingSheet}>
                <Icon name="list" size={16} /> {readingSheet === "ai" ? "✦ AI מזהה את העמודות…" : readingSheet ? "קוראים את הקובץ…" : "העלו קובץ אקסל"}
              </button>
              <button type="button" className={styles.sheetTemplate} onClick={downloadTemplate}>
                או הורידו את התבנית שלנו
              </button>
              <input
                ref={sheetInputRef}
                type="file"
                hidden
                accept=".xlsx,.xls,.csv,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                aria-label="קובץ אקסל של רשימת האורחים"
                onChange={e => onSheetFile(e.target.files?.[0])}
              />
            </div>
            <textarea
              className={[base.input, styles.listAddTextarea].join(" ")}
              value={listText}
              onChange={e => setListText(e.target.value)}
              /* No dash inside the sample numbers: at 294px the first line
                 broke at "052-" / "1234567" (192, G-20). */
              placeholder={"ישראל ישראלי (מיכל, אורי, תמר) 0521234567\nשרה כהן, 0547654321\nדוד לוי\nציון ציוני+1 (מיכל ציוני)\n..."}
              rows={6}
              /* Not on a phone (owner 11.12): the keyboard came up over the
                 upload buttons and the page jumped to the box. There the
                 host taps the box when they are ready to paste. */
              autoFocus={!COARSE_POINTER}
              aria-label="הדביקו כאן את רשימת השמות"
            />
            {listAssign}
            <div className={base.formActions}>
              <button
                className={[base.btnPrimary, base.btnWrap].join(" ")}
                onClick={reviewFromList}
                disabled={parsedList.length === 0}
              >
                בדקו {nGuests(parsedList.length)} לפני ההוספה
                {parsedSeats > parsedList.length ? ` · ${parsedSeats} מקומות` : ""}
                {parsedWithPhone > 0 ? ` · ${parsedWithPhone} עם טלפון` : ""}
              </button>
              <button className={base.btnSecondary} onClick={() => setAddWay("manual")}>ביטול</button>
            </div>
            </>
            )}
          </div>
        )}
        {/* Mounted while the paste / contacts panel is open, only hidden: a
            half-typed guest is still there when the host comes back. */}
        <div hidden={showList || showContacts}>
          <GuestForm
            mode="add"
            initial={EF}
            groupOptions={allGroupOptions}
            defaultGroup={defaultGroup}
            sideLabel={sideLabel}
            onSubmit={addGuest}
            disabled={atCap}
            disabledTitle={RECORDS_FULL_TEXT}
            nameRef={nameRef}
            notice={justAddedLine}
          />
        </div>
      </div>

      {lastImport && (
        <div className={styles.undoStrip} role="status">
          <span>{lastImport.n === 1 ? "נוסף אורח אחד מהרשימה." : `נוספו ${lastImport.n} אורחים מהרשימה.`}</span>
          <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} onClick={undoImport}>
            <Icon name="undo" size={12} /> בטלו את ההוספה
          </button>
          <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} aria-label="סגירת ההודעה" onClick={() => setLastImport(null)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      )}

      {ev.guests.length > 0 && (
        /* The search stays at the top of the screen while the list scrolls on
           a phone (192, G-02): it was a static 276px block — the search and
           three full-width selects — so finding someone meant scrolling back
           up past every guest. There the selects and the sort fold behind
           "סינון ומיון"; at a desk they sit on the one line (G-12: each
           select took a whole 810px line, the bar was 261px tall). */
        /* While a guest's form is open under their row the bar lets go of the
           top: stuck there, it covered the form's heading and its side
           buttons on a phone (192 regression of G-01). */
        <div className={[base.filterBar, styles.filterBar, editId ? styles.filterBarEditing : ""].filter(Boolean).join(" ")} data-tour="guests.filter" data-sticky-bar>
          <span className={styles.filterLabel}>סינון:</span>
          <input
            className={[base.input, styles.searchInput].join(" ")}
            type="search"
            enterKeyHint="search"
            value={filter.search}
            aria-label="חיפוש אורח לפי שם, מצטרף או טלפון"
            placeholder="חיפוש לפי שם או טלפון..."
            onChange={e => setFilter(p => Object.assign({}, p, { search: e.target.value }))}
          />
          <button
            type="button"
            className={[base.btnSm, base.btnGhost, styles.filterToggle].join(" ")}
            aria-expanded={filtersOpen}
            aria-controls="guest-filter-more"
            onClick={() => setFiltersOpen(o => !o)}
          >
            <Icon name="list" size={12} /> סינון ומיון{filtersSet > 0 ? ` (${filtersSet})` : ""}
          </button>
          {/* On a phone the panel folds again once a choice is made: open, it
              hangs from the sticky bar over the list (and the bulk bar). */}
          <div id="guest-filter-more" className={[styles.filterMore, filtersOpen ? styles.filterMoreOpen : ""].filter(Boolean).join(" ")}>
            <select className={[base.select, base.selectInline].join(" ")} aria-label="סינון לפי צד" value={filter.side}
              onChange={e => { setFilter(p => Object.assign({}, p, { side: e.target.value })); setFiltersOpen(false); }}>
              <option value="all">כל הצדדים</option>
              <option value="bride">{sideLabel("bride")}</option>
              <option value="groom">{sideLabel("groom")}</option>
            </select>
            <select className={[base.select, base.selectInline].join(" ")} aria-label="סינון לפי קבוצה" value={filter.group}
              onChange={e => { setFilter(p => Object.assign({}, p, { group: e.target.value })); setFiltersOpen(false); }}>
              <option value="all">כל הקבוצות</option>
              {groups.map(g => <option key={g}>{g}</option>)}
            </select>
            <select className={[base.select, base.selectInline].join(" ")} aria-label="סינון לפי סטטוס הגעה" value={filter.rsvp}
              onChange={e => { setFilter(p => Object.assign({}, p, { rsvp: e.target.value })); setFiltersOpen(false); }}>
              <option value="all">כל הסטטוסים</option>
              {RSVP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {/* The list had one order — the order of adding (G-02). */}
            <select className={[base.select, base.selectInline].join(" ")} aria-label="סדר הרשימה" value={sort}
              onChange={e => { setSort(e.target.value); setFiltersOpen(false); }}>
              {SORTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {/* The export belongs to the LIST, not to the add form it used to
                sit in — you download what you are looking at. */}
            <button type="button" className={[base.btnSm, base.btnGhost, styles.exportBtn].join(" ")} onClick={exportGuestsExcel}>
              <Icon name="download" size={12} /> הורדה לאקסל
            </button>
          </div>
          <div className={[styles.filterMeta, isFiltered ? "" : styles.filterMetaIdle].filter(Boolean).join(" ")}>
            {isFiltered ? (
              <>
                <span className={base.filterCount}>מציג {matching.length} מתוך {ev.guests.length}</span>
                <button type="button" className={[base.btnSm, base.btnGhost].join(" ")}
                  onClick={() => setFilter({ side: "all", group: "all", rsvp: "all", search: "" })}>
                  נקו <Icon name="close" size={12} />
                </button>
              </>
            ) : (
              <span className={base.filterCount}>{ev.guests.length} רשומות</span>
            )}
          </div>
        </div>
      )}

      {/* Owner 11.12 — the same person from two sources (the shared table and a
          file), or a companion listed on their own too. */}
      <DuplicatesCard ev={ev} patchEvent={patchEvent} sideLabel={sideLabel} confirm={confirm} showToast={showToast} />

      {isFiltered && matching.length > 0 && (
        <div className={styles.bulkBar} role="group" aria-label={`פעולות על ${oneOrMany(matching.length, "האורח המסונן", `${matching.length} המסוננים`)}`}>
          <span className={styles.bulkLabel}>{oneOrMany(matching.length, "עדכנו את האורח המסונן:", `עדכנו ${matching.length} מסוננים:`)}</span>
          <div className={styles.bulkRow}>
            {RSVP_OPTIONS.map(o => (
              <button
                key={o.value}
                type="button"
                className={styles.bulkRsvpBtn}
                style={o.style}
                onClick={() => bulkSetRsvp(o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className={styles.bulkRow}>
            {/* A select that acts on choosing: it always shows its prompt, and
                goes back to it after every move. */}
            <select className={[base.select, base.selectInline, styles.bulkSelect].join(" ")} value=""
              aria-label="העבירו את המסוננים לצד" onChange={e => bulkSide(e.target.value)}>
              <option value="">העבירו לצד…</option>
              <option value="bride">{sideLabel("bride")}</option>
              <option value="groom">{sideLabel("groom")}</option>
            </select>
            <select className={[base.select, base.selectInline, styles.bulkSelect].join(" ")} value=""
              aria-label="העבירו את המסוננים לקבוצה" onChange={e => bulkGroup(e.target.value)}>
              <option value="">העבירו לקבוצה…</option>
              {allGroupOptions.filter(g => g !== "אחר").map(g => <option key={g} value={g}>{g}</option>)}
              <option value="__addgroup__">+ קבוצה חדשה…</option>
            </select>
            <button type="button" className={[base.btnSm, base.btnDanger, styles.bulkDelete].join(" ")} onClick={bulkDelete}>
              מחקו {nGuests(matching.length)}
            </button>
          </div>
        </div>
      )}

      {/* Deleted on another device (or merged as a duplicate) while its form
          was open: say so, rather than let a save bring the row back. */}
      {editId && !ev.guests.some(g => g.id === editId) && (
        <p className={styles.editGone} role="alert">
          האורח שערכתם נמחק מהרשימה בזמן העריכה, והשינויים לא נשמרו.{" "}
          <button type="button" className={[base.btnSm, base.btnGhost].join(" ")} onClick={() => setEditId(null)}>סגירה</button>
        </p>
      )}

      {visible.length > 0 && (
        <div className={base.gList} data-tour="guests.list">
          {drawn.map(renderRow)}
          {drawnFar.map(({ g, skipped }) => (
            <Fragment key={"far-" + g.id}>
              {skipped > 0 && (
                <p className={styles.rowsSkipped}>
                  {skipped === 1 ? "רשומה אחת לא מוצגת כאן" : `${skipped} רשומות לא מוצגות כאן`} — {"\"הציגו עוד\""} בסוף הרשימה
                </p>
              )}
              {renderRow(g)}
            </Fragment>
          ))}
        </div>
      )}
      {visible.length > drawnCount && (
        <div className={styles.moreRows}>
          <span className={base.filterCount}>
            מוצגים {drawnCount} מתוך {visible.length} — חיפוש מוצא כל אורח ברשימה.
          </span>
          <button type="button" className={[base.btnSm, base.btnGhost].join(" ")}
            onClick={() => setRowLimit(drawn.length + ROW_PAGE)}>
            {`הציגו עוד ${Math.min(ROW_PAGE, visible.length - drawn.length)} (מתוך ${visible.length - drawnCount} שנותרו)`}
          </button>
        </div>
      )}

      {ev.guests.length === 0 && (
        <EmptyState mark="guests" illustration="list" title="כל אירוע מתחיל ברשימה"
          text={`כל מי שאתם רוצים לראות באירוע. בחרו למעלה איך להתחיל: להקליד שורה-שורה, להדביק רשימה שכבר יש לכם, או לשלוח קישור ${collabWhoTo} שימלאו במקומכם.`} />
      )}
      {visible.length === 0 && ev.guests.length > 0 && (
        <EmptyState icon={<Icon name="search" />} title="אין תוצאות לסינון הנוכחי"
          text='לחצו על "נקו" כדי לאפס את הסינון ולראות את כל האורחים.' />
      )}

      <NextStep
        label={"המשיכו ל" + next.label}
        hint={ev.tables.length === 0 ? "כמה שולחנות יש באולם ומה הקיבולת שלהם"
          : ev.tables.length === 1 ? "שולחן אחד מוגדר"
          : ev.tables.length + " שולחנות מוגדרים"}
        onClick={() => go(next.id)}
      />
    </div>
  );
}
