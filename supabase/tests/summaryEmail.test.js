// 166 — the evening summary by email: Hebrew RTL, the host's own words
// escaped (bug class 8: `$&` and friends stay literal), the same lines as the
// card, a link to the event, an unsubscribe line, and the brand from
// src/data/company.js.
import { describe, it, expect } from "vitest";
import { summaryEmail, esc, BRAND, EMAIL_FROM, EMAIL_REPLY_TO, ACCOUNT_URL, EMAIL_COLORS, EMAIL_MAX_EVENTS } from "../functions/_shared/summaryEmail.js";
import { computeDailySummary } from "../functions/_shared/dailySummary.js";
import { COMPANY } from "../../src/data/company.js";
import { readFileSync } from "node:fs";

const NOW = new Date("2026-12-14T18:00:00Z");   // 20:00 Israel
const summary = (event, responses = [], views = []) => computeDailySummary({ event, responses, views, now: NOW });
const EV = {
  name: "החתונה של דנה ויוסי", date: "2026-12-23",
  guests: [{ id: "g1", rsvp: "pending", count: 2 }, { id: "g2", rsvp: "pending" }, { id: "g3", rsvp: "confirmed" }],
  tasks: [{ id: "t1", title: "לאסוף את השמלה", due: "2026-12-15", status: "todo" }],
};
const YES = { status: "yes", phone: "0521234567", guests_count: 3, created_at: "2026-12-14T10:00:00Z" };
const VIEW = { guest_id: "g1", first_viewed_at: "2026-12-14T09:00:00Z" };

describe("summaryEmail", () => {
  it("one event: subject, RTL Hebrew, the fuller lines, the event's link, the unsubscribe line", () => {
    const m = summaryEmail([{ summary: summary(EV, [YES], [VIEW]), url: "/events/loc-1" }], { subject: "החתונה של דנה ויוסי — סיכום היום" });
    expect(m.subject).toBe("החתונה של דנה ויוסי — סיכום היום");
    expect(m.html).toMatch(/^<!doctype html>\n<html lang="he" dir="rtl">/);
    expect(m.html).toContain('<body dir="rtl"');
    expect(m.html).not.toMatch(/<style|class=/);           // inline styles only
    for (const line of ["1 אישרו הגעה · 3 אורחים", "1 פתחו את הקישור האישי", "מחר: לאסוף את השמלה", "2 עוד לא ענו · 3 אורחים", "עוד 9 ימים לאירוע"]) {
      expect(m.html).toContain(line);
      expect(m.text).toContain(line);
    }
    expect(m.html).toContain('href="https://plan.unica-events.co.il/events/loc-1"');
    expect(m.text).toContain("לאירוע באפליקציה: https://plan.unica-events.co.il/events/loc-1");
    expect(m.html).toContain(`href="${ACCOUNT_URL}"`);
    expect(m.text).toContain(`להפסקת המיילים: החשבון שלי, באזור "סיכום יומי" — ${ACCOUNT_URL}`);
    // No guest names travel by email — counts only.
    expect(m.html).not.toContain("g1");
  });

  it("a host-controlled name is escaped, and `$&` / `$'` / `` $` `` stay literal (bug class 8)", () => {
    const evil = { ...EV, name: `<img src=x onerror=alert(1)> "$&" $' $\` & ש`, tasks: [{ id: "t", title: "<b>$&</b>", due: "2026-12-15", status: "todo" }] };
    const m = summaryEmail([{ summary: summary(evil, [YES]), url: "/events/x" }]);
    expect(m.html).not.toContain("<img");
    expect(m.html).not.toContain("<b>$&</b>");
    expect(m.html).toContain("&lt;img src=x onerror=alert(1)&gt; &quot;$&amp;&quot; $&#39; $` &amp; ש");
    expect(m.html).toContain("מחר: &lt;b&gt;$&amp;&lt;/b&gt;");
    // The page itself was never spliced into an attribute or a line.
    expect(m.html.match(/<!doctype/g)).toHaveLength(1);
    expect(m.text).toContain(`<img src=x onerror=alert(1)> "$&" $' $\` & ש — סיכום היום`);
    expect(m.subject).toBe(`<img src=x onerror=alert(1)> "$&" $' $\` & ש — סיכום היום`);
  });

  it("a subject is one line — a name with a line break cannot add a header", () => {
    const m = summaryEmail([{ summary: summary({ ...EV, name: "א\r\nBcc: x@evil.example" }, [YES]), url: "/events/x" }]);
    expect(m.subject).toBe("א Bcc: x@evil.example — סיכום היום");
    expect(m.subject).not.toMatch(/[\r\n]/);
  });

  it("esc escapes the five characters with a function replacement", () => {
    expect(esc(`<a href="x">'&$&$'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;$&amp;$&#39;&lt;/a&gt;");
    expect(esc(null)).toBe("");
  });

  it("several events: a block each, capped, the rest counted", () => {
    const items = Array.from({ length: EMAIL_MAX_EVENTS + 2 }, (_, i) => ({ summary: summary({ ...EV, name: `אירוע ${i}` }, [YES]), url: `/events/e${i}` }));
    const m = summaryEmail(items, { subject: "סיכום היום" });
    expect(m.subject).toBe("סיכום היום");
    expect((m.html.match(/לאירוע באפליקציה/g) || []).length).toBe(EMAIL_MAX_EVENTS);
    expect(m.html).toContain("ועוד 2 אירועים");
    expect(m.text).toContain("ועוד 2 אירועים: https://plan.unica-events.co.il/app");
  });

  it("nothing to tell: no email", () => {
    expect(summaryEmail([])).toBeNull();
    expect(summaryEmail(null)).toBeNull();
  });

  it("the brand and the addresses are the company's (src/data/company.js)", () => {
    expect(BRAND.name).toBe(COMPANY.name);
    expect(BRAND.site).toBe(COMPANY.site);
    expect(BRAND.domain).toBe(COMPANY.domain);
    expect(BRAND.contactMailbox).toBe(COMPANY.contactMailbox);
    expect(BRAND.supportMailbox).toBe(COMPANY.supportMailbox);
    expect(EMAIL_FROM).toBe("Unica Plan <plan@unica-events.co.il>");
    expect(EMAIL_REPLY_TO).toBe("plansupport@unica-events.co.il");
  });

  it("the colours are the app's tokens, and every text colour reads on its ground (≥ 4.5:1)", () => {
    const css = readFileSync(new URL("../../src/styles/tokens.css", import.meta.url), "utf8");
    const token = (n) => (css.match(new RegExp(`--${n}:\\s*(#[0-9A-Fa-f]{6})`)) || [])[1]?.toUpperCase();
    expect(EMAIL_COLORS.bg).toBe(token("bg"));
    expect(EMAIL_COLORS.text).toBe(token("text"));
    expect(EMAIL_COLORS.text2).toBe(token("text2"));
    expect(EMAIL_COLORS.muted).toBe(token("muted"));
    expect(EMAIL_COLORS.accentText).toBe(token("accent-text"));
    expect(EMAIL_COLORS.cta).toBe(token("cta-dark"));
    expect(EMAIL_COLORS.warn).toBe(token("warn"));
    const lum = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const C = EMAIL_COLORS;
    for (const fg of [C.text, C.text2, C.muted, C.accentText, C.warn]) expect(ratio(fg, C.surface)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(C.onAccent, C.cta)).toBeGreaterThanOrEqual(4.5);
  });
});
