/**
 * The two emails a problem report sends (WORKPLAN 195.7b):
 *
 *   supportReportEmail  → plansupport@ — the report, who sent it (the
 *                         account's own address, from Auth), the event, the
 *                         screen and the device, and a link to the panel.
 *   customerReceiptEmail → the customer — "קיבלנו", in the owner's words.
 *
 * 💬 Owner 22.12: "הדיווח שלכם על תקלה התקבל… ובמידת הצורך ניצור קשר
 * טלפוני" — and "אני לא כל היום יושב מול פאנל המנהל": the email is how a
 * report reaches him, the panel is where he marks it handled.
 *
 * Plain JavaScript, imports only its neighbour: the Deno function and vitest
 * both load it. Every customer-typed value goes through esc() — a
 * replacement FUNCTION (bug class 8) — and the subject through oneLine()
 * (a subject is a header: no control characters).
 */
import { BRAND, EMAIL_COLORS as C, esc } from "./summaryEmail.js";

export const SUPPORT_ADDRESS = `${BRAND.supportMailbox}@${BRAND.domain}`;
/** The panel's reports screen, on its own domain since 31.12 (176). */
export const ADMIN_REPORTS_URL = "https://admin.plan.unica-events.co.il/admin/feedback";

const FONT = "Arial, 'Segoe UI', Helvetica, sans-serif";
export const KIND_WORDS = { bug: "משהו לא עובד", idea: "רעיון לשיפור", other: "משהו אחר" };

/** One line, no control characters, at most `max` characters. */
export const oneLine = (v, max = 120) => Array.from(String(v ?? ""), (ch) => {
  const c = ch.charCodeAt(0);
  return c < 32 || c === 127 ? " " : ch;
}).join("").replace(/\s+/g, () => " ").trim().slice(0, max);

/**
 * What a phone shows next to the subject. Without it the preview is the first
 * text of the body — the brand, then the heading, which IS the subject, so the
 * owner's lock screen said it twice (31.12). The run of zero-width joiners
 * keeps the rest of the body out of the preview.
 */
export const previewLine = (t) =>
  `<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.bg};">${esc(oneLine(t, 140))}${"&zwnj;&nbsp;".repeat(90)}</div>`;

function frame(title, preview, bodyHtml) {
  return `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body dir="rtl" style="margin:0;padding:0;background:${C.bg};">
${previewLine(preview)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="background:${C.bg};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="max-width:560px;background:${C.surface};border:1px solid ${C.border};font-family:${FONT};text-align:right;">
<tr><td style="padding:22px 24px;">
<p style="margin:0;font-size:13px;font-weight:bold;color:${C.accentText};letter-spacing:0.02em;" dir="ltr" align="right">${esc(BRAND.name)}</p>
${bodyHtml}
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

const para = (t, color = C.text) => `<p style="margin:10px 0 0;font-size:15px;line-height:1.55;color:${color};">${t}</p>`;

/* What the support mail says about replying (195 review #6). */
export const REPLY_REACHES = "תשובה למייל הזה תגיע ישירות ללקוח.";
export const REPLY_UNCONFIRMED = "האימייל של הלקוח לא מאושר — תשובה למייל הזה לא תגיע אליו. עונים מהפאנל או בטלפון.";

/**
 * @param {{ report: object, userEmail: string, replyReachesCustomer?: boolean, adminUrl?: string }} a
 *   report: submit_problem_report's answer (id, kind, message, event_name, route, device, created_at)
 *   replyReachesCustomer: the mail is sent with Reply-To = the customer — only
 *   when the account's address is CONFIRMED (problemReport.js). Otherwise a
 *   reply would go nowhere useful, and the mail says so (195 review #6).
 * @returns {{ to: string, subject: string, html: string, text: string }}
 */
export function supportReportEmail({ report, userEmail, replyReachesCustomer = false, adminUrl = ADMIN_REPORTS_URL }) {
  const r = report ?? {};
  const kind = KIND_WORDS[r.kind] ?? KIND_WORDS.other;
  const who = oneLine(userEmail, 254) || "לקוח";
  const subject = oneLine(`דיווח חדש: ${kind} — ${r.event_name ? oneLine(r.event_name, 60) : who}`, 140);
  const rows = [
    ["מאת", who],
    ["סוג", kind],
    ["אירוע", r.event_name ? oneLine(r.event_name, 200) : "לא צוין"],
    ["מסך", oneLine(r.route, 200) || "—"],
    ["מכשיר", oneLine(r.device, 120) || "—"],
  ];
  const table = rows.map(([k, v]) =>
    `<tr><td style="padding:4px 0 4px 12px;font-size:13px;color:${C.muted};white-space:nowrap;vertical-align:top;">${esc(k)}</td>`
    + `<td style="padding:4px 0;font-size:14px;color:${C.text};" dir="auto">${esc(v)}</td></tr>`).join("");
  const message = String(r.message ?? "");
  const replyLine = replyReachesCustomer ? REPLY_REACHES : REPLY_UNCONFIRMED;
  const html = frame(subject, message,
    `<h1 style="margin:6px 0 0;font-size:20px;line-height:1.35;color:${C.text};" dir="auto">${esc(subject)}</h1>`
    + `<div style="margin:14px 0 0;padding:12px 14px;background:${C.bg};border:1px solid ${C.border};font-size:15px;line-height:1.6;color:${C.text};white-space:pre-wrap;" dir="auto">${esc(message)}</div>`
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">${table}</table>`
    + para(`${esc(replyLine)} אחרי הטיפול מסמנים בפאנל — <a href="${esc(adminUrl)}" style="color:${C.accentText};">תקלות ופניות</a>.`, C.text2));
  const text = [
    subject, "",
    message, "",
    ...rows.map(([k, v]) => `${k}: ${v}`), "",
    replyLine,
    `אחרי הטיפול מסמנים בפאנל: ${adminUrl}`,
  ].join("\n");
  return { to: SUPPORT_ADDRESS, subject, html, text };
}

/**
 * @param {{ report: object, to: string }} a  to: the account's own confirmed address
 * @returns {{ to: string, subject: string, html: string, text: string }}
 */
export function customerReceiptEmail({ report, to }) {
  const r = report ?? {};
  const subject = r.kind === "bug" ? "הדיווח שלכם על תקלה התקבל" : "ההודעה שלכם התקבלה";
  const lead = r.kind === "bug"
    ? "קיבלנו את הדיווח שלכם, ואנחנו כבר בודקים. ניצור קשר בהקדם — וכשהתקלה תטופל, נעדכן."
    : "קיבלנו את ההודעה שלכם, ואנחנו קוראים כל אחת. אם יהיה צורך — נחזור אליכם.";
  const phone = "במידת הצורך ניצור קשר גם בטלפון.";
  const quote = oneLine(r.message, 300);
  const html = frame(subject, lead,
    `<h1 style="margin:6px 0 0;font-size:22px;line-height:1.35;color:${C.text};">${esc(subject)}</h1>`
    + para(esc(lead))
    + para(esc(phone), C.text2)
    + (r.event_name ? para(`האירוע: ${esc(oneLine(r.event_name, 200))}`, C.text2) : "")
    + (quote ? `<p style="margin:14px 0 0;padding:10px 12px;border-inline-start:3px solid ${C.border};background:${C.bg};font-size:14px;line-height:1.55;color:${C.text2};" dir="auto">${esc(quote)}</p>` : "")
    + `<p style="margin:18px 0 0;font-size:13px;line-height:1.5;color:${C.muted};">רוצים להוסיף משהו? אפשר פשוט להשיב למייל הזה.<br>צוות ${esc(BRAND.name)}</p>`);
  const text = [
    subject, "",
    lead, phone,
    ...(r.event_name ? [`האירוע: ${oneLine(r.event_name, 200)}`] : []),
    ...(quote ? ["", `"${quote}"`] : []),
    "",
    "רוצים להוסיף משהו? אפשר פשוט להשיב למייל הזה.",
    `צוות ${BRAND.name}`,
  ].join("\n");
  return { to, subject, html, text };
}
