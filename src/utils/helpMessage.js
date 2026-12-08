/* 181 — the WhatsApp message the "help choosing" form writes. */

// "2027-06-01" → "1.6.2027", from the string itself: new Date("YYYY-MM-DD")
// parses as UTC and lands a day early east of Greenwich (bug class 2).
const dateText = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? `${+m[3]}.${+m[2]}.${m[1]}` : "";
};

export function helpMessage({ name, type, records, date }) {
  return [
    "היי, אשמח לעזרה בבחירת חבילה.",
    name.trim() && `שם: ${name.trim()}`,
    type && `האירוע: ${type}`,
    String(records).trim() && `בערך ${String(records).trim()} רשומות`,
    dateText(date) && `תאריך: ${dateText(date)}`,
  ].filter(Boolean).join("\n");
}
