/* Leads (WORKPLAN 195, owner's decision 17, 30.12): the four statuses
   ("חדש / בטיפול / נסגר / לא רלוונטי"), the three sources, where a signed-up
   account stopped, and what happened to the mail to plan@ — in words. */
// do_not_contact (owner 30.12, Privacy §10): the person asked not to be
// contacted. The account is not made a "signup" lead again, and the panel
// offers no way to reach them while it stands.
export const LEAD_STATUSES = ["new", "in_progress", "closed", "irrelevant", "do_not_contact"];
const STATUS = { new: "חדש", in_progress: "בטיפול", closed: "נסגר", irrelevant: "לא רלוונטי", do_not_contact: "ביקש/ה לא לפנות" };
export const leadStatusLabel = (st) => STATUS[st] ?? "לא ידוע";

const SOURCE = { form: "טופס באתר", bot: "בוט החבילות", signup: "נרשמו ולא סיימו" };
export const leadSourceLabel = (src) => SOURCE[src] ?? "לא ידוע";

const STAGE = {
  no_event: "נרשמו ולא פתחו אירוע",
  no_guests: "פתחו אירוע ולא הוסיפו אורחים",
  no_purchase: "יש אורחים, לא רכשו חבילה",
  done: "התקדמו מאז — רכשו, או מנהלים אירוע משותף",
};
export const leadStageLabel = (stage) => STAGE[stage] ?? null;

/** One line about the mail to plan@ (leads.mail), or null (a signup row has none). */
export function leadMailLine(mail) {
  if (!mail || typeof mail !== "object") return null;
  if (mail.reason === "no_key") return "המייל לא יצא — שירות המיילים עוד לא מחובר (מפתח Resend). הליד נשמר כאן.";
  if (mail.plan === "sent") return "נשלח אליכם במייל";
  if (mail.plan === "failed") return "המייל אליכם נכשל — הליד נשמר כאן";
  return "המייל לא יצא — הליד נשמר כאן";
}
