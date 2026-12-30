import { sideWords } from "./eventDetail.js";

/* The admin's remote tools for one event (WORKPLAN 195.7b): which public
   links can be replaced, and the guest list as rows for a file. */

/** The public links, in the words of the host's own share screen. */
export const LINK_LABELS = {
  rsvp: "אישור הגעה",
  invite: "אתר האירוע / הזמנה",
  gift: "מתנות",
  album: "אלבום התמונות",
  hostess: "עמדת הכניסה (דיילת)",
  collab: "טבלה שיתופית",
};
export const LINK_KEYS = Object.keys(LINK_LABELS);

/** The links this event has — admin_event_detail's `tokens` ({rsvp: true, …}). */
export function rotatableLinks(tokens) {
  return LINK_KEYS.filter((k) => tokens?.[k] === true);
}

const RSVP_WORDS = { confirmed: "מגיע/ה", declined: "לא מגיע/ה", maybe: "אולי", pending: "עוד לא ענו" };
export const EXPORT_HEADER = ["שם", "מקומות", "צד", "קבוצה", "טלפון", "שולחן", "אישור הגעה"];

/**
 * admin_event_guests_export's answer → the sheet's rows (header first). The
 * sides in the event's own words (getSideLabel), the answer in Hebrew.
 */
export function guestExportRows(data) {
  const labels = data?.labels ?? {};
  const rows = (data?.guests ?? []).map((g) => [
    g.name ?? "",
    Number(g.count) > 0 ? Number(g.count) : 1,
    sideWords(labels, g.side) ?? "",
    g.group ?? "",
    g.phone ?? "",
    g.table ?? "",
    RSVP_WORDS[g.rsvp] ?? (g.rsvp ? String(g.rsvp) : ""),
  ]);
  return [EXPORT_HEADER, ...rows];
}

/** A file name from an event name: letters, digits, spaces and dashes only. */
export function exportFileName(eventName) {
  const n = String(eventName ?? "").replace(/[^\p{L}\p{N} -]/gu, "").trim().slice(0, 60);
  return `אורחים-${n || "אירוע"}.xlsx`;
}

/** Download the rows as an RTL .xlsx (xlsx loaded only when asked). */
export async function downloadGuestFile(data) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.aoa_to_sheet(guestExportRows(data));
  ws["!cols"] = [{ wch: 24 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "אורחים");
  // xlsx 0.18.5: workbook-level RTL is the one that survives (exportHelpers.js).
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.writeFile(wb, exportFileName(data?.event_name));
}

/* What the swap did to the old owner (20261230100300): they stay on as the
 * second manager — unless they already manage 20 others' events, the ceiling
 * every other way in holds (old_owner_kept false). */
export function swapNote(res, ownerEmail) {
  const who = ownerEmail || "הבעלים הקודם/ת";
  return res?.old_owner_kept === false
    ? ` ${who} לא נוסף/ה כמנהל/ת נוסף/ת — כבר מנהל/ת 20 אירועים של אחרים, המקסימום לחשבון.`
    : ` הוחלפו תפקידים: ${who} נשאר/ה כמנהל/ת נוסף/ת.`;
}
