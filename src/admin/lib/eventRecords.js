import { formatCount } from "./adminFormat.js";
import { FREE_RECORDS } from "../../utils/packageRecords.js";

/* רשומות בחבילה (195.8) — the words of the admin's records row. The bound is
   admin_set_event_records' own (1 to 100,000). */
export const RECORDS_MAX = 100000;

export function recordsSource(d) {
  if (Number.isInteger(d?.override)) {
    return Number.isInteger(d.purchased)
      ? `נקבע ידנית (נקנו ${formatCount(d.purchased)})`
      : "נקבע ידנית";
  }
  if (Number.isInteger(d?.purchased)) return "כפי שנקנה";
  return d?.plan === "free" || !d?.plan
    ? `החבילה החינמית — ${formatCount(FREE_RECORDS)} להתראות בלבד`
    : "לא נשמר כמה נקנו — אין התראות";
}
