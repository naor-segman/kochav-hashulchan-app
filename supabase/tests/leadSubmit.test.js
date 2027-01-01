import { describe, it, expect, vi } from "vitest";
import { handleLeadSubmit, clientIp } from "../functions/_shared/leadSubmit.js";
import { leadEmail, LEADS_ADDRESS } from "../functions/_shared/leadEmail.js";
import { COMPANY, contactEmail } from "../../src/data/company.js";

/* submit-lead (195, owner's decision 17) with a fake service client. The SQL
 * half (fields, consent, ceilings, double tap) runs on a real Postgres in
 * qa/leadsSql.mjs; this pins the HTTP half — above all that a missing Resend
 * key is not a failure, and that the only address mail goes to is plan@. */

const APP = "https://plan.unica-events.co.il";
const LEAD = { ok: true, id: "l1", fresh: true, source: "form", contact: "dana@example.com", message: "רוצים הצעה", context: { kind: "idea" } };

function setup({ submit, key = "re_key", keyErr = null, send, svc: noSvc = false } = {}) {
  const calls = [];
  const sent = [];
  const queue = Array.isArray(submit) ? [...submit] : null;
  const svc = {
    rpc: async (fn, args) => {
      calls.push([fn, args]);
      if (fn === "submit_lead") return queue ? queue.shift() : (submit ? submit(args) : { data: LEAD, error: null });
      if (fn === "summary_email_key") return { data: key, error: keyErr };
      if (fn === "lead_mail_result") return { data: true, error: null };
      return { data: null, error: { message: "unexpected" } };
    },
  };
  const makeSender = vi.fn((opts) => async (mail, idem) => { sent.push({ opts, mail, idem }); return send ? send(mail) : { ok: true, status: 200 }; });
  const log = { error: vi.fn() };
  return { calls, sent, log, deps: { serviceClient: () => (noSvc ? null : svc), makeSender, env: {}, log, sleep: async () => {} } };
}
const req = (body, { origin = APP, ip = "203.0.113.9" } = {}) => new Request("https://x.supabase.co/functions/v1/submit-lead", {
  method: "POST", headers: { ...(origin ? { Origin: origin } : {}), "Content-Type": "application/json", "x-forwarded-for": `${ip}, 10.0.0.1` },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const run = async (body, opts, stubs) => {
  const s = setup(stubs);
  const res = await handleLeadSubmit(req(body, opts), s.deps);
  return { ...s, res, status: res.status, json: await res.json().catch(() => null) };
};
const BODY = { source: "form", contact: "dana@example.com", message: "רוצים הצעה", context: { kind: "idea", route: "/feedback" } };

describe("submit-lead", () => {
  it("only the site's own pages: no / foreign Origin → 403, nothing saved", async () => {
    for (const origin of [null, "https://evil.example"]) {
      const r = await run(BODY, { origin });
      expect(r.status).toBe(403);
      expect(r.calls).toEqual([]);
    }
  });
  it("passes the gateway's first address to submit_lead, and the fields as given", async () => {
    const r = await run(BODY);
    const [fn, args] = r.calls[0];
    expect(fn).toBe("submit_lead");
    expect(args).toMatchObject({ p_source: "form", p_contact: "dana@example.com", p_message: "רוצים הצעה", p_ip: "203.0.113.9", p_consent: false });
    expect(clientIp(new Headers({ "cf-connecting-ip": "198.51.100.1", "x-forwarded-for": "1.1.1.1" }))).toBe("198.51.100.1");
  });
  it("a fresh lead → one email to plan@, recorded as sent", async () => {
    const r = await run(BODY);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, id: "l1", mail: "sent" });
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0].mail.to).toBe(LEADS_ADDRESS);
    expect(r.sent[0].idem).toBe("lead-l1");
    expect(r.calls.find(c => c[0] === "lead_mail_result")[1]).toEqual({ p_id: "l1", p_mail: "sent", p_reason: null });
  });
  it("NO KEY is not a failure: saved, 200, mail recorded as skipped (no_key)", async () => {
    const r = await run(BODY, undefined, { key: null });
    expect(r.status).toBe(200);
    expect(r.json.mail).toBe("skipped");
    expect(r.sent).toEqual([]);
    expect(r.calls.find(c => c[0] === "lead_mail_result")[1]).toEqual({ p_id: "l1", p_mail: "skipped", p_reason: "no_key" });
  });
  it("Resend refuses → still 200, recorded failed", async () => {
    const r = await run(BODY, undefined, { send: () => ({ ok: false, status: 422 }) });
    expect(r.status).toBe(200);
    expect(r.json.mail).toBe("failed");
  });
  it("a double tap → 200 duplicate, no second email", async () => {
    const r = await run(BODY, undefined, { submit: () => ({ data: { ok: true, id: "l1", fresh: false }, error: null }) });
    expect(r.json).toEqual({ ok: true, id: "l1", duplicate: true });
    expect(r.sent).toEqual([]);
  });
  it("throttled → 429; a refused field → 400 with the reason; not migrated → 503 (never 404)", async () => {
    expect((await run(BODY, undefined, { submit: () => ({ data: { ok: false, reason: "throttled" }, error: null }) })).status).toBe(429);
    const bad = await run(BODY, undefined, { submit: () => ({ data: { ok: false, reason: "no_consent" }, error: null }) });
    expect([bad.status, bad.json.reason]).toEqual([400, "no_consent"]);
    expect((await run(BODY, undefined, { submit: () => ({ data: null, error: { code: "PGRST202" } }) })).status).toBe(503);
  });
  it("PGRST303 is retried once", async () => {
    const r = await run(BODY, undefined, { submit: [{ data: null, error: { code: "PGRST303" } }, { data: LEAD, error: null }] });
    expect(r.status).toBe(200);
    expect(r.calls.filter(c => c[0] === "submit_lead")).toHaveLength(2);
  });
  it("not JSON → 400; over 16 KB → 413", async () => {
    expect((await run("{nope")).status).toBe(400);
    expect((await run({ ...BODY, message: "x".repeat(17000) })).status).toBe(413);
  });
});

describe("the lead email", () => {
  it("goes to plan@ — the brand's contact mailbox", () => {
    expect(LEADS_ADDRESS).toBe(contactEmail());
    expect(leadEmail({ lead: LEAD }).to).toBe("plan@unica-events.co.il");
  });
  it("escapes what the visitor typed — including $& (bug class 8) — and keeps the subject to one line", () => {
    const m = leadEmail({ lead: { ...LEAD, contact: "050\n<b>x</b>", message: "<script>$&</script>", context: { transcript: "אתם: <img src=x>" } } });
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;$&amp;&lt;/script&gt;");
    expect(m.html).not.toContain("<img src=x>");
    expect(m.subject).not.toMatch(/[\n\r]/);
    expect(m.html).toContain(COMPANY.name);
  });
  it("previews the visitor's words and links the panel's own domain (31.12)", () => {
    const html = leadEmail({ lead: { ...LEAD, message: "<i>$&</i> כמה עולה?" } }).html;
    expect(html.slice(html.indexOf("<body"))).toMatch(/^<body[^>]*>\n<div style="display:none[^>]*>&lt;i&gt;\$&amp;&lt;\/i&gt; כמה עולה\?/);
    expect(html).toContain('href="https://admin.plan.unica-events.co.il/admin/leads"');
  });
  it("a bot lead carries the event's type, the records and the chat", () => {
    const m = leadEmail({ lead: { ...LEAD, source: "bot", contact: "050-1234567", context: { type: "חתונה", records: "300", transcript: "אתם: כמה עולה?" } } });
    expect(m.text).toContain("סוג אירוע: חתונה");
    expect(m.text).toContain("רשומות: 300");
    expect(m.text).toContain("אתם: כמה עולה?");
  });
});
