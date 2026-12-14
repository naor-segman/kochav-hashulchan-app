/**
 * The AI step of the spreadsheet import (WORKPLAN 153) — only when the code's
 * own reader found no column of names (guestSheetImport.js `needsAI`).
 *
 * What leaves the device: the first 25 non-empty rows, each cell cut to 80
 * characters, every phone's digits after the third replaced with X (owner
 * approved, 11.12). The same function masks again on the server. What comes
 * back is column numbers; every row is then read here, by the code.
 */
import { sheetSample } from "../../supabase/functions/_shared/guestSheetMap.js";
import { readFunctionFailure } from "./functionError.js";

// The function's own answers carry a Hebrew note. What does not — the
// platform cutting the function, a gateway with no body, the network, a
// signed-out session, a server error with a code only — used to reach the
// host as "לא הצלחנו לקרוא את הקובץ: Edge Function returned a non-2xx status
// code" (14.12). Each gets a Hebrew sentence of its own.
const SOFT = ["event_limit", "rate_limited", "event_not_found", "refused", "unreadable_result", "model_timeout"];
const NOT_NOW = "לא הצלחנו לקרוא את הקובץ כרגע. נסו שוב בעוד רגע, או העתיקו את השמות והדביקו אותם.";
const SIGNED_OUT = "החיבור לחשבון פג. התחברו מחדש ונסו שוב.";
// The function gives up on the model at 30 s; this is the belt to that (every
// function call is cut at 90 s anyway, src/lib/supabase.js deadlineFor).
const CLIENT_TIMEOUT_MS = 45_000;

/** The sample, and where each of its rows sits in the sheet (empty rows are
 *  left out of the sample, so its row 3 is not always the sheet's row 3). */
export function sampleOf(aoa) {
  const at = [];
  (Array.isArray(aoa) ? aoa : []).forEach((r, i) => {
    if (Array.isArray(r) && r.some(c => String(c ?? "").trim())) at.push(i);
  });
  return { rows: sheetSample(aoa), at };
}

/**
 * @returns {Promise<{ok: true, columns: object, headerRow: number|null, note: string|null}
 *                 | {ok: false, level: "warn"|"err", message: string}>}
 */
export async function requestSheetMapping(supabase, aoa, eventId) {
  if (!eventId) return { ok: false, level: "warn", message: "האירוע עוד לא נשמר בחשבון. חכו רגע ונסו שוב." };
  const { rows, at } = sampleOf(aoa);
  if (rows.length < 2) return { ok: false, level: "warn", message: "לא מצאנו אורחים בקובץ." };
  try {
    const { data, error } = await supabase.functions.invoke("read-guest-sheet", { body: { rows, eventId }, timeout: CLIENT_TIMEOUT_MS });
    const failure = await readFunctionFailure(error, data);
    if (failure) {
      const level = SOFT.includes(failure.code) ? "warn" : "err";
      if (failure.note) return { ok: false, level, message: failure.note };
      return { ok: false, level, message: failure.status === 401 ? SIGNED_OUT : NOT_NOW };
    }
    if (!data?.columns || (data.columns.name === undefined && data.columns.first === undefined)) {
      return { ok: false, level: "warn", message: data?.note || "לא מצאנו בקובץ עמודה של שמות. העתיקו את השמות והדביקו אותם כאן." };
    }
    return { ok: true, columns: data.columns, headerRow: Number.isInteger(data.headerRow) ? at[data.headerRow] : null, note: data.note ?? null };
  } catch {
    return { ok: false, level: "err", message: NOT_NOW };
  }
}
