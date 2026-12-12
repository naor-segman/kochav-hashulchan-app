import { guestCompanionNames, guestSeatNames } from "./eventHelpers.js";
import { missingCompanionSeats } from "./guestForm.js";
import { TABLE_TYPES, MEAL_OPTIONS } from "../data/constants.js";
// Shared with the app rather than re-implemented. The local copy pushed the ISO
// string through `new Date()`, which parses it as UTC — so west of Greenwich the
// exported sheet showed a different date than the screen, and a New Year's Eve
// event exported as the previous year.
import { fmtDate, fmtDateTime } from "./dateFormat.js";
import { buildGuestCardUrl } from "./guestCard.js";
import { tablesInOrder } from "./tableOrder.js";
// Arrival is PER PERSON. `arrived` is only a truthful "someone on this row came"
// mirror, and reading it as if it meant the whole row is what made this report
// disagree with the app's own door counter.
import { arrivedCountOf, arrivalTotals } from "./arrival.js";

// Derived from the source of truth. The hand-written map covered 3 of the 5
// real types and carried a 'head' key the UI can never produce, so 'knight',
// 'bar' and 'small' printed as raw English in an otherwise Hebrew workbook.
const TABLE_TYPE_HE = Object.fromEntries(TABLE_TYPES.map(t => [t.value, t.label]));
const RSVP_HE = { confirmed: "אישר/ה", declined: "סירב/ה", maybe: "אולי", pending: "ממתין" };
const rsvpHe = r => RSVP_HE[r] || "ממתין";
// Read from MEAL_OPTIONS, not typed again: this was a second copy of the six
// labels, and when "לא אוכל" became "בלי ארוחה" (audit 3.10, C18) the export
// would have kept the old one (bug class 6 — a hand-kept duplicate drifts).
const MEAL_HE = Object.fromEntries(MEAL_OPTIONS.map(o => [o.value, o.label]));
const mealHe = m => MEAL_HE[m] || "רגיל";


function safeName(str) {
  return (str || "סידור הושבה").replace(/[/\\?%*:|"<>[\]]/g, "-");
}

// ── The shared collaborative table ───────────────────────────────────────────
//
// One builder, used by BOTH screens that offer to download that table: the
// relative's public page (CollabScreen) and the host's hub (CollabReviewScreen).
// They each had their own copy, and the copies had drifted into two different
// features wearing one label: the relative's button exported the collab rows,
// the host's exported `ev.guests`. Both wrote a file named
// `אורחים-<event>.xlsx` — which is also the name GuestManagerScreen's full-list
// export writes. Three buttons, three datasets, one filename in the Downloads
// folder.
//
// The rule now: this button exports THE SHARED TABLE, on both screens, under its
// own filename. The host's full guest list has its own export in the guest
// manager and does not need a second, thinner one here.

const COLLAB_FIELDS = [
  ["name",        "שם"],
  ["phone",       "טלפון"],
  ["side",        "צד"],
  ["guest_group", "קבוצה"],
];

/**
 * Which required fields a shared-table row is still missing, in Hebrew.
 * Empty array = the row is complete and syncs into the guest list.
 * `guests_count` is never listed: it always defaults to 1, so it is never
 * missing. Exported so the screen badge, the exported סטטוס column AND the sync
 * engine can never disagree about what "complete" means.
 *
 * Since 12.8 the names of the extra seats are part of "complete" (owner: a seat
 * with no name is counted twice — once as a chair, once as the person it turns
 * out to be). This is deliberately expressed HERE rather than as a new
 * mechanism: the shared table saves as you type, so blocking a keystroke would
 * make it unusable. What happens instead is exactly what already happens to a
 * row with no phone — it is saved, it is visibly incomplete, and it does not
 * enter the host's guest list until it is finished.
 */
export function collabRowMissing(row) {
  const missing = COLLAB_FIELDS
    .filter(([k]) => !((row?.[k] ?? "").toString().trim()))
    .map(([, label]) => label);
  const seats = missingCompanionSeats(row?.companions, row?.guests_count);
  if (seats.length) {
    // Numbered to match the inputs the screens render ("שם 1", "שם 2") and
    // their aria-labels, so "חסר: שם המצטרף 2" points at one specific box.
    missing.push(seats.length === 1
      ? `שם המצטרף ${seats[0]}`
      : `שמות המצטרפים (${seats.join(", ")})`);
  }
  return missing;
}

/**
 * Download the shared collaborative table as a workbook.
 *
 * @param {object[]} rows       collab rows: { name, phone, side, guest_group,
 *                              guests_count, companions, notes, updated_by }
 * @param {object}   opts
 * @param {string}   opts.eventName   used for the filename only
 * @param {object}   opts.sideLabels  { bride, groom } — already localised
 */
export async function exportCollabTableToExcel(rows, { eventName, sideLabels } = {}) {
  const XLSX = await import("xlsx");
  const sides = sideLabels || {};
  const list  = Array.isArray(rows) ? rows : [];

  const aoa = [[
    "שם מלא", "טלפון", "צד", "קבוצה", "כמות", "שמות המצטרפים", "הערות", "נוסף/עודכן ע״י", "סטטוס",
  ]];

  list.forEach(r => {
    const count = Number(r.guests_count) || 1;
    // The companion names are the reason this table exists — a host who
    // downloads it and finds "9" with nobody named has been handed a number,
    // not a guest list. Clamped to the extra seats exactly as the app clamps
    // them, so a stale longer array can't print people who have no chair.
    const companions = guestCompanionNames({ count, companions: r.companions }).join(", ");
    const missing = collabRowMissing(r);
    aoa.push([
      r.name || "",
      r.phone || "",
      sides[r.side] || "",
      r.guest_group || "",
      count,
      companions,
      // The whole point of the notes column: the dietary need / accessibility /
      // "sits with the grandparents" the relative typed reaches the host in the
      // same file as the name, instead of in a separate WhatsApp message the
      // host has to go and ask for.
      (r.notes || "").toString().trim(),
      r.updated_by || "",
      missing.length ? "חסר: " + missing.join(", ") : "מלאה — מסונכרנת",
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 22 }, { wch: 15 }, { wch: 12 }, { wch: 16 },
    { wch: 7 }, { wch: 34 }, { wch: 30 }, { wch: 16 }, { wch: 24 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "טבלה שיתופית");
  // Same reason as the seating export: without this the Hebrew sheet opens
  // left-to-right, with the first column on the wrong side.
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.writeFile(wb, `טבלה-שיתופית-${(eventName || "אירוע").replace(/[^\p{L}\p{N} -]/gu, "")}.xlsx`);
}

/**
 * @param {object}   ev
 * @param {Function} sideLabel
 * @param {Array}    violations
 * @param {Array<{donorName:string, amountILS:number, message:string, createdAt:string}>} [declaredGifts]
 *   Rows from the `gifts` table — what guests declared on the /gift page — as
 *   fetchEventGifts returns them. Passed IN rather than fetched here so this
 *   stays a pure builder the tests can drive without a network. Empty when the
 *   event has no cloud id or the read failed; the sheet is then simply absent.
 */
export async function exportToExcel(ev, sideLabel, violations, declaredGifts = [],
  origin = (typeof window !== "undefined" ? window.location.origin : "")) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();

  // Each guest's personal entry card (צ) — the QR the door scans. A column
  // only when the event has an invitation token to build it on; otherwise
  // every cell would be empty. With it, a host can mail-merge the cards from
  // this file.
  const tableOfGuest = g => ev.tables.find(t => t.id === ev.seating?.[g.id]) || null;
  const withCards = !!ev.tokens?.invite;
  const cardCol = g => (withCards ? [buildGuestCardUrl(origin, ev.tokens.invite, g, tableOfGuest(g)) || ""] : []);
  const cardHead = withCards ? ["כרטיס כניסה"] : [];

  // ── Sheet 1: Seating plan ────────────────────────────────────────────
  const rows = [];

  rows.push([ev.name || "—"]);
  if (ev.date)  rows.push(["תאריך:", fmtDate(ev.date)]);
  if (ev.venue) rows.push(["אולם:", ev.venue]);
  rows.push([]);

  rows.push([
    "שולחן", "קיבולת", "סוג שולחן", "שובצו/קיבולת",
    "שם אורח", "צד", "קבוצה", "כמות", "שמות המצטרפים",
    "אישור הגעה", "מנה", "טלפון", "הערות", ...cardHead,
  ]);

  // By number, as the screen shows them (192 SEAT-08) — not in the order the
  // tables were made, which off a venue map is the reader's order, 29, 28, 27…
  tablesInOrder(ev.tables).forEach(t => {
    // Not a guest who declined: the venue reads these counts as chairs, and the
    // app's own totals (seatingTotals) and the other sheets already leave them
    // out — "7 מתוך 10" with a declined party of 3 inside disagreed with the
    // app (29.9 review).
    const tGuests      = ev.guests.filter(g => ev.seating[g.id] === t.id && g.rsvp !== "declined");
    const typeHe       = TABLE_TYPE_HE[t.type] || t.type;
    const seatedSeats  = tGuests.reduce((s, g) => s + (g.count || 1), 0);
    // "5 מתוך 12", not "5 / 12" — and the honest reason, which is NOT the one
    // this comment first claimed.
    //
    // The workbook opens RTL (`wb.Workbook.Views[0].RTL`). I first wrote that
    // "5 / 12" has its numbers swapped and reads as overbooked. Measured token
    // positions do not support that:
    //
    //   "5 / 12"     read right-to-left: 5 · / · 12     glyphs left-to-right: 12 · / · 5
    //   "5 מתוך 12"  read right-to-left: 5 · מתוך · 12  glyphs left-to-right: 12 · מתוך · 5
    //
    // The two are geometrically IDENTICAL, and in both the reader meets the 5
    // first. So this is not a bidi defect.
    //
    // What it is: a slash between two numbers invites being read as a fraction,
    // left to right — and the glyph cluster on screen is "12 / 5", which read
    // that way says twelve of five. A Hebrew word between the numbers makes
    // that misreading impossible, because מתוך cannot be part of an LTR
    // fraction. That is a typographic choice, consistent with the standing
    // decision in CLAUDE.md, not a measured failure — and it must not be cited
    // to justify rewriting every `{a} / {b}` in the codebase.
    const occupied     = seatedSeats + " מתוך " + t.capacity;

    if (tGuests.length === 0) {
      rows.push([t.name, t.capacity, typeHe, occupied, "", "", "", "", "", "", "", "", ""]);
    } else {
      tGuests.forEach((g, i) => {
        rows.push([
          i === 0 ? t.name    : "",
          i === 0 ? t.capacity : "",
          i === 0 ? typeHe    : "",
          i === 0 ? occupied  : "",
          g.name  || "",
          sideLabel(g.side),
          g.group || "",
          g.count || 1,
          // Same column the shared table has, for the same reason: a plan that
          // says "טל שוורץ · 4" and names nobody hands the host a number, not a
          // guest list. Clamped to the seats the row has, so a stale companions
          // array cannot seat people who have no chair.
          guestCompanionNames(g).join(", "),
          rsvpHe(g.rsvp),
          mealHe(g.meal),
          g.phone || "",
          g.notes || "",
          ...cardCol(g),
        ]);
      });
    }

    rows.push([]);
  });

  const ws1 = XLSX.utils.aoa_to_sheet(rows);
  ws1["!cols"] = [
    { wch: 16 }, { wch: 8  }, { wch: 12 }, { wch: 14 },
    { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 6  }, { wch: 34 },
    { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 22 },
    ...(withCards ? [{ wch: 60 }] : []),
  ];
  XLSX.utils.book_append_sheet(wb, ws1, "סידור הושבה");

  // ── Sheet 2: Unassigned guests ───────────────────────────────────────
  // Declined guests are not waiting for anything. Listing them here handed the
  // venue a "still to seat" sheet with people who are not coming (28.9 audit)
  // — the seating screen, the hub and the table builder all exclude them.
  const unassigned = ev.guests.filter(g => !ev.seating[g.id] && g.rsvp !== "declined");
  if (unassigned.length > 0) {
    const uRows = [
      ["ממתינים לשיבוץ — " + (ev.name || "")],
      [],
      ["שם אורח", "צד", "קבוצה", "כמות", "שמות המצטרפים", "אישור הגעה", "מנה", "טלפון", "הערות", ...cardHead],
      ...unassigned.map(g => [
        g.name  || "",
        sideLabel(g.side),
        g.group || "",
        g.count || 1,
        guestCompanionNames(g).join(", "),
        rsvpHe(g.rsvp),
        mealHe(g.meal),
        g.phone || "",
        g.notes || "",
        ...cardCol(g),
      ]),
    ];
    const ws2 = XLSX.utils.aoa_to_sheet(uRows);
    ws2["!cols"] = [
      { wch: 20 }, { wch: 14 }, { wch: 14 },
      { wch: 6  }, { wch: 34 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(wb, ws2, "ממתינים לשיבוץ");
  }

  // ── Sheet 3: Alphabetical entrance list ─────────────────────────────
  {
    const tableMap = Object.fromEntries(ev.tables.map(t => [t.id, t]));
    // One row per SEAT — every individual (incl. named companions "רונית (טל)"
    // and unnamed "+1/+2") appears, so the entrance team can find anyone by name.
    const seatRows = ev.guests
      // Declined guests are excluded from every on-screen list (check-in, name
      // tags, analytics). The printed door list included them, with no RSVP
      // column to tell them apart, so the count could never be reconciled.
      .filter(g => ev.seating[g.id] && g.rsvp !== "declined")
      .flatMap(g => {
        const table = tableMap[ev.seating[g.id]]?.name || "";
        return guestSeatNames(g).map((seatName, idx) => ({
          name: seatName, table, side: sideLabel(g.side),
          count: idx === 0 ? (g.count || 1) : "",
          meal: mealHe(g.meal),
          phone: idx === 0 ? (g.phone || "") : "",
          notes: idx === 0 ? (g.notes || "") : "",
        }));
      })
      .sort((a, b) => a.name.localeCompare(b.name, "he"));
    const aRows = [
      ["רשימת כניסה לפי א׳-ב׳ — " + (ev.name || "")],
      [],
      ["שם אורח", "שולחן", "צד", "כמות", "מנה", "טלפון", "הערות"],
      ...seatRows.map(r => [r.name, r.table, r.side, r.count, r.meal, r.phone, r.notes]),
    ];
    const ws3e = XLSX.utils.aoa_to_sheet(aRows);
    ws3e["!cols"] = [
      { wch: 22 }, { wch: 16 }, { wch: 14 },
      { wch: 6  }, { wch: 14 }, { wch: 14 }, { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(wb, ws3e, "רשימת כניסה א׳-ב׳");
  }

  // ── Sheet 4: Violations (only when present) ──────────────────────────
  if (violations && violations.length > 0) {
    const typeHe = t =>
      t === "capacity" ? "חריגת קיבולת"
      : t === "apart"  ? "הפרת הפרדה"
      :                  "הפרת ישיבה משותפת";

    const vRows = [
      ["הפרות אילוצים — " + (ev.name || "")],
      [],
      ["סוג הפרה", "תיאור"],
      ...violations.map(v => [typeHe(v.type), v.text || ""]),
    ];
    const ws4 = XLSX.utils.aoa_to_sheet(vRows);
    ws4["!cols"] = [{ wch: 22 }, { wch: 50 }];
    XLSX.utils.book_append_sheet(wb, ws4, "הפרות אילוצים");
  }

  // (Sheet 5 "דוח מנות לטבח" removed per feedback — caterers don't need it.)

  // ── Sheet 6: Who actually came — per PERSON ──────────────────────────────
  //
  // This was "דוח מתנות", a gift reconciliation report with a per-guest
  // "סכום מתנה (₪)" column read from `g.giftAmount` — and NOTHING in src/ writes
  // giftAmount. The door deliberately has no gift field (EntranceScreen.jsx),
  // and the two UIs that once did were removed on purpose (SeatingScreen.jsx,
  // CostScreen.jsx). So every row, the total and the average printed ₪0 or "—",
  // on the sheet a host opens the morning after to reconcile gifts. Checklist 92.
  //
  // The column cannot be FILLED from anywhere either, which is why it was
  // removed rather than rewired: a row in `gifts` carries no guest id — only the
  // free-text name the donor typed — so there is no honest way to put a declared
  // amount on a guest's row. The arrivals half of this sheet was real and stays;
  // the declared gifts get their own sheet below, as the list they actually are.
  {
    const tableMap = Object.fromEntries(ev.tables.map(t => [t.id, t]));

    if (ev.guests.some(g => arrivedCountOf(g) > 0)) {
      // It said "סה״כ הגיעו: 2" while the app's door counter said 3 of 9 people
      // were in the room, because it counted ROWS. On a real list the two
      // diverge by hundreds.
      const arrivedSeatCount = arrivalTotals(ev.guests, ev.seating).arrivedSeats;

      const aRows = [
        ["מי הגיע — " + (ev.name || "")],
        [],
        ["סה״כ הגיעו:", arrivedSeatCount],
        [],
        ["שם אורח", "שולחן", "כמות", "הגיע/ה"],
        ...[...ev.guests]
          .sort((a, b) => {
            const aArrived = arrivedCountOf(a) > 0 ? 0 : 1;
            const bArrived = arrivedCountOf(b) > 0 ? 0 : 1;
            if (aArrived !== bArrived) return aArrived - bArrived;
            return (a.name || "").localeCompare(b.name || "", "he");
          })
          .map(g => [
            g.name || "",
            tableMap[ev.seating[g.id]]?.name || "",
            g.count || 1,
            // "כמות 4" beside a bare ✓ reads as "all four came". It is the
            // arrived-of-total pair everywhere else in the product, so it is
            // that here too; a full row still reads ✓.
            arrivedCountOf(g) === 0 ? ""
              : arrivedCountOf(g) >= (g.count || 1) ? "✓"
              : `${arrivedCountOf(g)} מתוך ${g.count || 1}`,
          ]),
      ];

      const ws6 = XLSX.utils.aoa_to_sheet(aRows);
      ws6["!cols"] = [{ wch: 22 }, { wch: 16 }, { wch: 6 }, { wch: 10 }];
      XLSX.utils.book_append_sheet(wb, ws6, "מי הגיע");
    }
  }

  // ── Sheet 7: Gifts as guests DECLARED them ───────────────────────────────
  //
  // The real data, from the `gifts` table (via fetchEventGifts, passed in). What
  // it is, stated in the sheet itself so a printout cannot be mistaken for a
  // ledger: a guest typed a name, a sum and a blessing on the gift page. No money
  // moved through the app — submit_gift_by_token writes paid = false and nothing
  // ever flips it — so this is a list of DECLARATIONS to compare against what
  // actually arrived, never a record of payments.
  //
  // Names are as the DONOR typed them ("משפחת כהן", "צוות המשרד"), and that is
  // said too, because none of them is guaranteed to be a guest-row name.
  //
  // Amounts are written as NUMBERS, not "₪1,000" strings, so the host can sum,
  // sort and filter them in Excel. Hidden blessings are included: hiding is about
  // the projector in the hall, not about the host's own record.
  if (Array.isArray(declaredGifts) && declaredGifts.length > 0) {
    const total = declaredGifts.reduce((s, gft) => s + (Number(gft.amountILS) || 0), 0);
    const dRows = [
      ["מתנות שהוצהרו — " + (ev.name || "")],
      ["מה שהאורחים כתבו בדף המתנה. הכסף עצמו לא עבר דרך האתר — זו רשימה להשוואה, לא קבלה."],
      ["השמות כפי שהתורם הקליד אותם, ולא בהכרח כפי שהם ברשימת האורחים."],
      [],
      ["סה״כ הוצהר (₪):", total, "", "מספר מתנות:", declaredGifts.length],
      [],
      ["שם (כפי שנכתב)", "סכום (₪)", "ברכה", "מתי"],
      ...declaredGifts.map(gft => [
        gft.donorName || "",
        Number(gft.amountILS) || 0,
        gft.message || "",
        // With the year: a gift list kept past New Year cannot otherwise tell
        // 3 Jan of one year from the next (T5).
        fmtDateTime(gft.createdAt, { year: true }),
      ]),
    ];
    const ws7 = XLSX.utils.aoa_to_sheet(dRows);
    ws7["!cols"] = [{ wch: 22 }, { wch: 12 }, { wch: 40 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws7, "מתנות שהוצהרו");
  }

  // xlsx 0.18.5: workbook-level RTL is the only reliable way to set sheet direction.
  // ws["!views"] is silently ignored; wb.Workbook.Views survives the write/read cycle.
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.writeFile(wb, safeName(ev.name) + ".xlsx");
}
