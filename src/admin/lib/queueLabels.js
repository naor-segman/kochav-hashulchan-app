import { COMPANY, mailtoAddress } from "../../data/company.js";

/* Words for the two work queues — errors and customer feedback (176, spec
   §4.10 / §4.11). */

/** error_reports.kind, as src/utils/errorReport.js and ErrorBoundary write it. */
export const ERROR_KINDS = {
  render:  "מסך שקרס",
  window:  "שגיאה בדף",
  promise: "פעולה ברקע שנכשלה",
};
/** feedback.kind, as the in-app feedback form writes it. */
export const FEEDBACK_KINDS = {
  bug:   "משהו לא עובד",
  idea:  "רעיון",
  other: "אחר",
};
const own = (map, k) => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null);
export const errorKindLabel = (k) => own(ERROR_KINDS, k) ?? "שגיאה";
export const feedbackKindLabel = (k) => own(FEEDBACK_KINDS, k) ?? "פנייה";

/** True for something a mailto: can be sent to. */
export function looksLikeEmail(s) {
  return /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(String(s ?? "").trim());
}

/** "Chrome 79 · Windows" — the browser with its major version, and the device. */
export function browserLabel(ua = "") {
  const u = String(ua ?? "");
  const m =
    u.match(/Edg(?:A|iOS)?\/(\d+)/) ? ["Edge", u.match(/Edg(?:A|iOS)?\/(\d+)/)[1]]
    : u.match(/OPR\/(\d+)/) ? ["Opera", u.match(/OPR\/(\d+)/)[1]]
    : u.match(/Firefox\/(\d+)/) ? ["Firefox", u.match(/Firefox\/(\d+)/)[1]]
    : u.match(/Chrome\/(\d+)/) ? ["Chrome", u.match(/Chrome\/(\d+)/)[1]]
    : u.match(/Version\/(\d+)[^ ]* (?:Mobile\/\S+ )?Safari\//) ? ["Safari", u.match(/Version\/(\d+)/)[1]]
    : null;
  const device =
    /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "אנדרואיד"
    : /Macintosh/.test(u) ? "מק" : /Windows/.test(u) ? "Windows" : "";
  const browser = m ? `${m[0]} ${m[1]}` : "דפדפן לא מזוהה";
  return device ? `${browser} · ${device}` : browser;
}

/** The reply link for a feedback row: subject in the product's name. */
export function replyHref(to) {
  return mailtoAddress(to, `${COMPANY.name} — תשובה לפנייה שלכם`);
}
