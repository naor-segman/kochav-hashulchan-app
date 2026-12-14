/**
 * The host's evening summary as an EMAIL (WORKPLAN 166) — the same
 * computation as the push (dailySummary.js), written out fuller: per event,
 * what happened today, who has not answered yet, what is due, and a link to
 * the event in the app.
 *
 * 💬 Owner 14.12: "כן, עם אופציה לבחירה אם הם רוצים גם למייל."
 *
 * Plain JavaScript, imports only its neighbour: the Deno function and vitest
 * both load it.
 *
 * COUNTS, NOT GUEST NAMES. The email says "2 פתחו את הקישור האישי", as the
 * card in the app and the push do — never which guests. Every line goes
 * through the email provider; the host's guests' names do not need to.
 *
 * ESCAPING. Event names and task titles are typed by the host. Every one goes
 * through esc() — a replacement FUNCTION, never a replacement string, so a
 * name holding "$&" or "$'" stays literal text (bug class 8). Nothing is
 * assembled with String.replace on a template.
 *
 * INLINE STYLES ONLY. Mail clients drop <style> blocks and know nothing of
 * the app's CSS variables, so the colours are the app's tokens copied below
 * (src/styles/tokens.css) and pinned by supabase/tests/summaryEmail.test.js.
 */
import { summaryLines } from "./dailySummary.js";

/**
 * The brand and the addresses — src/data/company.js's COMPANY, copied because
 * a Supabase function cannot import from src/ (only supabase/functions/ is
 * deployed). supabase/tests/summaryEmail.test.js fails if they drift apart.
 */
export const BRAND = {
  name: "Unica Plan",
  site: "https://plan.unica-events.co.il",
  domain: "unica-events.co.il",
  contactMailbox: "plan",
  supportMailbox: "plansupport",
};
export const EMAIL_FROM = `${BRAND.name} <${BRAND.contactMailbox}@${BRAND.domain}>`;
export const EMAIL_REPLY_TO = `${BRAND.supportMailbox}@${BRAND.domain}`;
export const ACCOUNT_URL = `${BRAND.site}/account`;

/** tokens.css, light theme. */
export const EMAIL_COLORS = {
  bg: "#F5F5F6",        // --bg
  surface: "#FFFFFF",   // --surface
  border: "#E4E4E7",    // --border
  text: "#14161A",      // --text
  text2: "#4A4F57",     // --text2
  muted: "#666C74",     // --muted
  accentText: "#B01253", // --accent-text (text on a light ground, 6.9:1)
  cta: "#B01253",       // --cta-dark: the button's fill, white text on it
  onAccent: "#FFFFFF",  // --on-accent
  warn: "#96600A",      // --warn
};

/** Events written out in one email; the rest are counted. */
export const EMAIL_MAX_EVENTS = 10;

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** HTML-escape — the replacement is a function, so `$&` and friends stay literal. */
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

/** One line: no control characters (a subject is a header). */
const oneLine = (v) => Array.from(String(v ?? ""), (ch) => {
  const c = ch.charCodeAt(0);
  return c < 32 || c === 127 ? " " : ch;
}).join("").replace(/\s+/g, () => " ").trim();

const daysLeftText = (n) => {
  if (n == null || n < 0) return "";
  if (n === 0) return "האירוע היום";
  if (n === 1) return "האירוע מחר";
  return `עוד ${n} ימים לאירוע`;
};

/** A line of summaryLines as words: the number next to its Hebrew word (bug class 7). */
const lineText = (l) => {
  const head = l.value != null && l.value !== "" ? `${l.value} ${l.label}` : l.label;
  return l.note ? `${head} · ${l.note}` : head;
};

const C = EMAIL_COLORS;
const FONT = "Arial, 'Segoe UI', Helvetica, sans-serif";

function listHtml(title, lines) {
  if (!lines.length) return "";
  const items = lines.map((l) => {
    const color = l.tone === "warn" ? C.warn : C.text;
    return `<li style="margin:0 0 6px;color:${color};font-size:15px;line-height:1.5;">${esc(lineText(l))}</li>`;
  }).join("");
  return `<p style="margin:14px 0 6px;font-size:13px;font-weight:bold;color:${C.text2};">${esc(title)}</p>`
    + `<ul style="margin:0;padding:0 20px 0 0;" dir="rtl">${items}</ul>`;
}

/**
 * The email for one host.
 *
 * @param {{ summary: object, url: string }[]} items the events worth telling about
 *        (the same list the push message is made from)
 * @param {{ subject?: string, site?: string }} [o] subject: the push's title, so the
 *        two channels name the evening the same way
 * @returns {{ subject: string, html: string, text: string } | null}
 */
export function summaryEmail(items, o = {}) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x && x.summary);
  if (!list.length) return null;
  const site = o.site || BRAND.site;
  const subject = oneLine(o.subject)
    || (list.length === 1 ? `${oneLine(list[0].summary.eventName) || "האירוע שלכם"} — סיכום היום` : "סיכום היום");

  const shown = list.slice(0, EMAIL_MAX_EVENTS);
  const blocks = [];
  const texts = [];
  for (const { summary: s, url } of shown) {
    const name = oneLine(s.eventName) || "האירוע שלכם";
    const { news, ahead } = summaryLines(s);
    const when = daysLeftText(s.daysLeft);
    const href = site + (typeof url === "string" && url.startsWith("/") ? url : "/app");
    blocks.push(
      `<tr><td style="padding:20px 24px;border-top:1px solid ${C.border};">`
      + `<h2 style="margin:0;font-size:18px;line-height:1.4;color:${C.text};" dir="auto">${esc(name)}</h2>`
      + (when ? `<p style="margin:2px 0 0;font-size:13px;color:${C.muted};">${esc(when)}</p>` : "")
      + listHtml("מה קרה היום", news)
      + listHtml("מה מחכה", ahead)
      + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;"><tr>`
      + `<td style="background:${C.cta};">`
      + `<a href="${esc(href)}" style="display:inline-block;padding:12px 20px;font-family:${FONT};font-size:15px;font-weight:bold;color:${C.onAccent};text-decoration:none;">לאירוע באפליקציה</a>`
      + `</td></tr></table>`
      + `</td></tr>`,
    );
    const t = [name];
    if (when) t.push(when);
    if (news.length) t.push("מה קרה היום:", ...news.map((l) => `• ${lineText(l)}`));
    if (ahead.length) t.push("מה מחכה:", ...ahead.map((l) => `• ${lineText(l)}`));
    t.push(`לאירוע באפליקציה: ${href}`);
    texts.push(t.join("\n"));
  }
  const more = list.length - shown.length;
  if (more > 0) {
    blocks.push(`<tr><td style="padding:14px 24px;border-top:1px solid ${C.border};font-size:14px;color:${C.text2};">`
      + `${esc(`ועוד ${more} אירועים — כולם ב-${BRAND.name}`)} <a href="${esc(site + "/app")}" style="color:${C.accentText};">לרשימת האירועים</a></td></tr>`);
    texts.push(`ועוד ${more} אירועים: ${site}/app`);
  }

  const footer = `קיבלתם את המייל כי ביקשתם את הסיכום היומי גם במייל. מגיע רק בערב שיש בו משהו חדש, ולא יותר מפעם ביום.`;
  const html = `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body dir="rtl" style="margin:0;padding:0;background:${C.bg};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="background:${C.bg};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="rtl" style="max-width:560px;background:${C.surface};border:1px solid ${C.border};font-family:${FONT};text-align:right;">
<tr><td style="padding:22px 24px 6px;">
<p style="margin:0;font-size:13px;font-weight:bold;color:${C.accentText};letter-spacing:0.02em;" dir="ltr" align="right">${esc(BRAND.name)}</p>
<h1 style="margin:6px 0 0;font-size:22px;line-height:1.35;color:${C.text};" dir="auto">${esc(subject)}</h1>
<p style="margin:6px 0 14px;font-size:14px;color:${C.text2};">מה קרה מאז אתמול בערב, ומה מחכה בימים הקרובים.</p>
</td></tr>
${blocks.join("\n")}
<tr><td style="padding:18px 24px 22px;border-top:1px solid ${C.border};font-size:13px;line-height:1.5;color:${C.muted};">
${esc(footer)}<br>
להפסקת המיילים: <a href="${esc(ACCOUNT_URL)}" style="color:${C.accentText};">החשבון שלי</a>, באזור "סיכום יומי".
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    subject,
    "מה קרה מאז אתמול בערב, ומה מחכה בימים הקרובים.",
    "",
    texts.join("\n\n"),
    "",
    "—",
    footer,
    `להפסקת המיילים: החשבון שלי, באזור "סיכום יומי" — ${ACCOUNT_URL}`,
  ].join("\n");

  return { subject, html, text };
}
