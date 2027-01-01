/**
 * The email a new lead sends to plan@ (WORKPLAN 195, owner's decision 17:
 * "ליד חדש → מייל ל-plan@").
 *
 * Plain JavaScript, imports only its neighbours: the Deno function and vitest
 * both load it. Every visitor-typed value goes through esc() (a replacement
 * FUNCTION — bug class 8) and the subject through oneLine() (a header: no
 * control characters).
 */
import { BRAND, EMAIL_COLORS as C, esc } from "./summaryEmail.js";
import { oneLine, previewLine } from "./problemReportEmail.js";

export const LEADS_ADDRESS = `${BRAND.contactMailbox}@${BRAND.domain}`;
/** The panel's leads screen, on its own domain since 31.12 (176). */
export const ADMIN_LEADS_URL = "https://admin.plan.unica-events.co.il/admin/leads";

export const SOURCE_WORDS = { form: "טופס פנייה באתר (בלי חשבון)", bot: "בוט החבילות — ביקשו שנחזור אליהם" };
const FONT = "Arial, 'Segoe UI', Helvetica, sans-serif";

/**
 * @param {{ lead: object, adminUrl?: string }} a
 *   lead: submit_lead's answer (id, source, contact, message, context, created_at)
 * @returns {{ to: string, subject: string, html: string, text: string }}
 */
export function leadEmail({ lead, adminUrl = ADMIN_LEADS_URL }) {
  const l = lead ?? {};
  const ctx = l.context && typeof l.context === "object" ? l.context : {};
  const source = SOURCE_WORDS[l.source] ?? "ליד";
  const contact = oneLine(l.contact, 200) || "—";
  const subject = oneLine(`ליד חדש: ${contact} — ${l.source === "bot" ? "מהבוט" : "מהטופס"}`, 140);
  const rows = [
    ["מקור", source],
    ["פרטי קשר", contact],
    ...(ctx.type ? [["סוג אירוע", oneLine(ctx.type, 40)]] : []),
    ...(ctx.records ? [["רשומות", oneLine(ctx.records, 10)]] : []),
  ];
  const message = String(l.message ?? "");
  const transcript = String(ctx.transcript ?? "");
  const table = rows.map(([k, v]) =>
    `<tr><td style="padding:4px 0 4px 12px;font-size:13px;color:${C.muted};white-space:nowrap;vertical-align:top;">${esc(k)}</td>`
    + `<td style="padding:4px 0;font-size:14px;color:${C.text};" dir="auto">${esc(v)}</td></tr>`).join("");
  const box = (t) => `<div style="margin:14px 0 0;padding:12px 14px;background:${C.bg};border:1px solid ${C.border};font-size:15px;line-height:1.6;color:${C.text};white-space:pre-wrap;" dir="auto">${esc(t)}</div>`;
  const html = `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body dir="rtl" style="margin:0;padding:0;background:${C.bg};">
${previewLine(message || source)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="background:${C.bg};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="max-width:560px;background:${C.surface};border:1px solid ${C.border};font-family:${FONT};text-align:right;">
<tr><td style="padding:22px 24px;">
<p style="margin:0;font-size:13px;font-weight:bold;color:${C.accentText};" dir="ltr" align="right">${esc(BRAND.name)}</p>
<h1 style="margin:6px 0 0;font-size:20px;line-height:1.35;color:${C.text};" dir="auto">${esc(subject)}</h1>
${message ? box(message) : ""}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">${table}</table>
${transcript ? `<p style="margin:14px 0 0;font-size:13px;color:${C.muted};">השיחה עם הבוט:</p>${box(transcript)}` : ""}
<p style="margin:14px 0 0;font-size:15px;line-height:1.55;color:${C.text2};">אחרי שחזרתם אליהם מסמנים בפאנל — <a href="${esc(adminUrl)}" style="color:${C.accentText};">לידים</a>.</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [
    subject, "",
    ...(message ? [message, ""] : []),
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(transcript ? ["", "השיחה עם הבוט:", transcript] : []),
    "",
    `אחרי שחזרתם אליהם מסמנים בפאנל: ${adminUrl}`,
  ].join("\n");
  return { to: LEADS_ADDRESS, subject, html, text };
}
