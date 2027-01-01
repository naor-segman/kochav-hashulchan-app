import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { handleProblemReport } from "../functions/_shared/problemReport.js";
import { supportReportEmail, customerReceiptEmail, SUPPORT_ADDRESS, REPLY_REACHES, REPLY_UNCONFIRMED } from "../functions/_shared/problemReportEmail.js";
import { COMPANY } from "../../src/data/company.js";

/* report-problem (195.7b) with fake clients. The SQL half (ceilings, the
 * event-ownership check, the once-only mail result) runs on a real Postgres
 * in qa/supportToolsSql.mjs; this pins the HTTP half — above all that a
 * missing Resend key is not a failure, and that the only addresses mail goes
 * to are support and the caller's own CONFIRMED one. */

const APP = "https://plan.unica-events.co.il";
const EV = "11111111-1111-4111-8111-111111111111";
const REPORT = { ok: true, id: "f1", fresh: true, reply_ok: true, kind: "bug", message: "השולחנות נעלמו", event_name: "החתונה", route: "/x", device: "390×844" };

function setup({ user = { id: "u1", email: "host@x.test", email_confirmed_at: "2026-01-01" }, submit, key = "re_test_key_123", keyErr = null, send } = {}) {
  const calls = [];
  const sent = [];
  const userClient = vi.fn(() => ({
    auth: { getUser: async () => (user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "bad jwt" } }) },
    rpc: async (fn, args) => { calls.push(["user.rpc", fn, args]); return submit ? submit(args) : { data: REPORT, error: null }; },
  }));
  const svc = {
    rpc: async (fn, args) => {
      calls.push(["svc.rpc", fn, args]);
      if (fn === "summary_email_key") return { data: key, error: keyErr };
      if (fn === "problem_report_mail_result") return { data: true, error: null };
      return { data: null, error: { message: "unexpected" } };
    },
  };
  const makeSender = vi.fn((opts) => async (mail, idem) => { sent.push({ opts, mail, idem }); return send ? send(mail) : { ok: true, status: 200 }; });
  const log = { error: vi.fn() };
  return { calls, sent, deps: { userClient, serviceClient: () => svc, makeSender, env: {}, log }, log, makeSender };
}
const req = (body, { method = "POST", auth = "Bearer a.b.c", origin = APP } = {}) => new Request("https://x.supabase.co/functions/v1/report-problem", {
  method, headers: { ...(auth ? { Authorization: auth } : {}), ...(origin ? { Origin: origin } : {}), "Content-Type": "application/json", "User-Agent": "UA-test" },
  body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
});
const run = async (body, opts, stubs) => {
  const s = setup(stubs);
  const res = await handleProblemReport(req(body, opts), s.deps);
  return { ...s, res, status: res.status, json: await res.json().catch(() => null) };
};
const BODY = { kind: "bug", message: "השולחנות נעלמו", route: "/x", device: "390×844", event_id: EV };

describe("report-problem: the request", () => {
  it("CORS: the app's origin is echoed (default list when APP_ORIGINS is unset), a foreign one is not", async () => {
    expect((await run(BODY)).res.headers.get("Access-Control-Allow-Origin")).toBe(APP);
    expect((await run(BODY, { origin: "https://evil.example" })).res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
  it("no JWT → 401, nothing runs", async () => {
    const r = await run(BODY, { auth: null });
    expect(r.status).toBe(401);
    expect(r.calls).toEqual([]);
  });
  it("a JWT Auth does not accept → 401", async () => {
    expect((await run(BODY, undefined, { user: null })).status).toBe(401);
  });
  it("not JSON / no message → 400; over 8 KB → 413", async () => {
    expect((await run("{")).status).toBe(400);
    expect((await run({ kind: "bug" })).status).toBe(400);
    expect((await run({ message: "x".repeat(9000) })).status).toBe(413);
  });
  it("the RPC gets the caller's fields; a non-uuid event id is dropped; the UA falls back to the header", async () => {
    const r = await run({ ...BODY, event_id: "'; drop" });
    const [, fn, args] = r.calls[0];
    expect(fn).toBe("submit_problem_report");
    expect(args).toMatchObject({ p_kind: "bug", p_message: "השולחנות נעלמו", p_event: null, p_user_agent: "UA-test", p_device: "390×844" });
  });
  it("throttled → 429 and no mail; a double tap → 200 duplicate and no mail", async () => {
    const t = await run(BODY, undefined, { submit: () => ({ data: { ok: false, reason: "throttled" }, error: null }) });
    expect(t.status).toBe(429);
    expect(t.sent).toEqual([]);
    const d = await run(BODY, undefined, { submit: () => ({ data: { ...REPORT, fresh: false }, error: null }) });
    expect(d.status).toBe(200);
    expect(d.json).toEqual({ ok: true, id: "f1", duplicate: true });
    expect(d.sent).toEqual([]);
  });
  it("the migration not applied → 503 not_migrated (never 404)", async () => {
    const r = await run(BODY, undefined, { submit: () => ({ data: null, error: { code: "PGRST202", message: "x" } }) });
    expect(r.status).toBe(503);
    expect(r.json.code).toBe("not_migrated");
  });
});

describe("report-problem: the mail", () => {
  it("both emails: support (reply-to the customer) and the receipt to the account's own address", async () => {
    const r = await run(BODY);
    expect(r.status).toBe(200);
    expect(r.json.mail).toEqual({ support: "sent", customer: "sent" });
    expect(r.sent.map((x) => x.mail.to)).toEqual([SUPPORT_ADDRESS, "host@x.test"]);
    expect(r.sent[0].opts.replyTo).toBe("host@x.test");
    expect(r.sent[1].opts.replyTo).toBe(SUPPORT_ADDRESS);
    expect(r.sent.map((x) => x.idem)).toEqual(["report-f1-support", "report-f1-customer"]);
    expect(r.calls.at(-1)).toEqual(["svc.rpc", "problem_report_mail_result", { p_id: "f1", p_support: "sent", p_customer: "sent", p_reason: null }]);
  });
  it("NO KEY: still 200 ok, nothing sent, recorded as skipped/no_key and logged", async () => {
    const r = await run(BODY, undefined, { key: null });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, id: "f1", mail: { support: "skipped", customer: "skipped" } });
    expect(r.makeSender).not.toHaveBeenCalled();
    expect(r.calls.at(-1)[2]).toMatchObject({ p_support: "skipped", p_customer: "skipped", p_reason: "no_key" });
    expect(r.log.error.mock.calls.flat().join(" ")).toMatch(/mail skipped/);
  });
  it("reading the key failing is the same as no key — never an error to the customer", async () => {
    const r = await run(BODY, undefined, { key: null, keyErr: { message: "vault down" } });
    expect(r.status).toBe(200);
    expect(r.json.mail.support).toBe("skipped");
  });
  it("an UNCONFIRMED address gets no receipt, and is not the support mail's reply-to", async () => {
    const r = await run(BODY, undefined, { user: { id: "u1", email: "victim@x.test", email_confirmed_at: null } });
    expect(r.sent.map((x) => x.mail.to)).toEqual([SUPPORT_ADDRESS]);
    expect(r.sent[0].opts.replyTo).toBeUndefined();
    expect(r.calls.at(-1)[2]).toMatchObject({ p_support: "sent", p_customer: "skipped", p_reason: "unconfirmed" });
    // 195 review #6: and the support mail does not promise that a reply reaches the customer.
    expect(r.sent[0].mail.text).toContain(REPLY_UNCONFIRMED);
    expect(r.sent[0].mail.text).not.toContain(REPLY_REACHES);
    expect(r.sent[0].mail.html).not.toContain(REPLY_REACHES);
  });
  it("a CONFIRMED address: reply-to is the customer, and the mail says a reply reaches them", async () => {
    const r = await run(BODY);
    expect(r.sent[0].opts.replyTo).toBe("host@x.test");
    expect(r.sent[0].mail.text).toContain(REPLY_REACHES);
    expect(r.sent[0].mail.html).toContain(REPLY_REACHES);
    expect(r.sent[0].mail.text).not.toContain(REPLY_UNCONFIRMED);
  });
  it("the day's receipts used up (reply_ok false): support only", async () => {
    const r = await run(BODY, undefined, { submit: () => ({ data: { ...REPORT, reply_ok: false }, error: null }) });
    expect(r.sent.map((x) => x.mail.to)).toEqual([SUPPORT_ADDRESS]);
    expect(r.calls.at(-1)[2].p_reason).toBe("daily_limit");
  });
  it("the address in the body is ignored — mail only ever goes to support and the JWT's own address", async () => {
    const r = await run({ ...BODY, email: "someone@else.test", to: "someone@else.test", contact: "someone@else.test" });
    expect(r.sent.map((x) => x.mail.to)).toEqual([SUPPORT_ADDRESS, "host@x.test"]);
  });
  it("Resend failing: 200 to the customer, recorded as failed", async () => {
    const r = await run(BODY, undefined, { send: () => ({ ok: false, status: 500 }) });
    expect(r.status).toBe(200);
    expect(r.json.mail).toEqual({ support: "failed", customer: "failed" });
  });
});

describe("the two emails", () => {
  it("support: the report, who, the event, screen and device; escaped (bug class 8)", () => {
    const m = supportReportEmail({ report: { ...REPORT, message: "<b>$&</b> x", event_name: "דנה & יוסי" }, userEmail: "host@x.test" });
    expect(m.to).toBe("plansupport@unica-events.co.il");
    expect(m.subject).toBe("דיווח חדש: משהו לא עובד — דנה & יוסי");
    expect(m.html).toContain("&lt;b&gt;$&amp;&lt;/b&gt; x");
    expect(m.html).not.toContain("<b>$&");
    for (const s of ["host@x.test", "דנה &amp; יוסי", "390×844", "/x"]) expect(m.html).toContain(s);
    expect(m.text).toContain("מאת: host@x.test");
    expect(m.html).toMatch(/^<!doctype html>\n<html lang="he" dir="rtl">/);
  });
  it("the preview on a lock screen is what was written, not the subject again (31.12)", () => {
    // What a mail client reads after the subject: the body's first text.
    const first = (html) => html.slice(html.indexOf("<body")).replace(/<body[^>]*>/, "").match(/>([^<]+)/)[1].replace(/(&zwnj;&nbsp;)+$/, "");
    const r = customerReceiptEmail({ report: REPORT, to: "host@x.test" });
    expect(first(r.html)).toMatch(/^קיבלנו את הדיווח שלכם/);
    expect(first(r.html)).not.toContain(r.subject);
    expect(first(supportReportEmail({ report: { ...REPORT, message: "<b>$&</b> x" }, userEmail: "h@x.test" }).html)).toBe("&lt;b&gt;$&amp;&lt;/b&gt; x");
  });
  it("the link opens the panel on its own domain", () => {
    expect(supportReportEmail({ report: REPORT, userEmail: "h@x.test" }).html).toContain('href="https://admin.plan.unica-events.co.il/admin/feedback"');
  });
  it("a subject never carries a line break (a subject is a header)", () => {
    const m = supportReportEmail({ report: { ...REPORT, event_name: "a\r\nBcc: x@y" }, userEmail: "h@x.test" });
    expect(m.subject).not.toMatch(/[\r\n]/);
  });
  it("the receipt: the owner's words, the phone line, the brand from company.js", () => {
    const m = customerReceiptEmail({ report: REPORT, to: "host@x.test" });
    expect(m.subject).toBe("הדיווח שלכם על תקלה התקבל");
    expect(m.text).toContain("במידת הצורך ניצור קשר גם בטלפון.");
    expect(m.html).toContain(COMPANY.name);
    const idea = customerReceiptEmail({ report: { ...REPORT, kind: "idea" }, to: "host@x.test" });
    expect(idea.subject).toBe("ההודעה שלכם התקבלה");
  });
  it("config.toml verifies the JWT for report-problem and account-delete", () => {
    const toml = readFileSync(new URL("../config.toml", import.meta.url), "utf8");
    expect(toml).toMatch(/\[functions\.report-problem\]\s*\nverify_jwt = true/);
    expect(toml).toMatch(/\[functions\.account-delete\]\s*\nverify_jwt = true/);
  });
});
