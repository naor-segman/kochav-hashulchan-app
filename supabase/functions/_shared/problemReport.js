/**
 * report-problem — a signed-in customer's "דווחו על תקלה" (WORKPLAN 195.7b).
 *
 * Plain JavaScript like adminUserAction.js: ../report-problem/index.ts builds
 * the real clients, supabase/tests/problemReport.test.js drives this with
 * fakes.
 *
 * THE FLOW
 *   1. The caller's JWT is checked against Auth (getUser). Their address and
 *      whether it is CONFIRMED come from Auth — never from the request. That
 *      is what keeps this from being a relay: the only addresses it ever
 *      writes to are plansupport@ and the caller's own proven one.
 *   2. submit_problem_report runs UNDER THAT JWT: it stores the report (the
 *      event only if it is the caller's), applies the per-user ceilings, and
 *      says whether this is a fresh row or a double tap.
 *   3. Only for a fresh row: the two emails through Resend (key: the
 *      RESEND_API_KEY env, else Vault's resend_api_key via the service role).
 *      NO KEY IS NOT A FAILURE: the report is saved and the customer is told
 *      so; the mail is recorded as skipped and logged. A Resend error is the
 *      same — logged, recorded, and the answer is still 200.
 *   4. problem_report_mail_result (service role) records what happened to
 *      the two emails, once.
 *
 * STATUS CODES. Never 404 — the app tells "not deployed" by exactly that and
 * falls back to the RPC (src/utils/feedbackReport.js).
 *   200 {ok, id, duplicate?, mail: {support, customer}} · 400 bad_request/empty
 *   401 auth · 413 too_large · 429 throttled · 503 not_migrated · 500 failed
 */
import { corsHeaders } from "./cors.js";
import { EMAIL_FROM } from "./summaryEmail.js";
import { SUPPORT_ADDRESS, supportReportEmail, customerReceiptEmail } from "./problemReportEmail.js";

export const MAX_REPORT_BODY = 8192;
export const DEFAULT_APP_ORIGINS = "https://plan.unica-events.co.il";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : null);

/**
 * @param {Request} req
 * @param {{ userClient: (h: string) => any, serviceClient: () => any,
 *           makeSender: (o: {apiKey: string, from: string, replyTo?: string}) => Function,
 *           env?: { APP_ORIGINS?: string, RESEND_API_KEY?: string }, log?: Console }} deps
 */
export async function handleProblemReport(req, deps) {
  const log = deps.log ?? console;
  const origin = req.headers.get("Origin");
  const cors = corsHeaders(origin, deps.env?.APP_ORIGINS || DEFAULT_APP_ORIGINS);
  const reply = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { code: "method" });

  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = (authHeader.match(/^Bearer\s+(\S+)$/i) || [])[1];
  if (!jwt) return reply(401, { code: "auth" });

  if (Number(req.headers.get("Content-Length") ?? "0") > MAX_REPORT_BODY) return reply(413, { code: "too_large" });
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_REPORT_BODY) return reply(413, { code: "too_large" });
  let body;
  try { body = JSON.parse(raw); } catch { return reply(400, { code: "bad_request" }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.message !== "string") {
    return reply(400, { code: "bad_request" });
  }

  // 1. Who — from Auth.
  const userClient = deps.userClient(authHeader);
  let user = null;
  try {
    const { data, error } = await userClient.auth.getUser(jwt);
    user = error ? null : data?.user ?? null;
  } catch { user = null; }
  if (!user) return reply(401, { code: "auth" });

  // 2. Store, under the caller's own JWT.
  const eventId = typeof body.event_id === "string" && UUID_RE.test(body.event_id) ? body.event_id : null;
  const { data: rep, error: repErr } = await userClient.rpc("submit_problem_report", {
    p_kind: str(body.kind, 20) ?? "other",
    p_message: body.message.slice(0, 4000),
    p_contact: str(body.contact, 200),
    p_route: str(body.route, 200),
    p_user_agent: str(body.user_agent, 300) ?? str(req.headers.get("User-Agent"), 300),
    p_device: str(body.device, 120),
    p_event: eventId,
  });
  if (repErr) {
    const code = String(repErr.code ?? "");
    if (code === "PGRST202" || code === "42883") return reply(503, { code: "not_migrated" });
    if (code === "42501" || code.startsWith("PGRST30")) return reply(401, { code: "auth" });
    log.error("report-problem: submit failed", code, repErr.message);
    return reply(500, { code: "failed" });
  }
  if (!rep?.ok) {
    if (rep?.reason === "throttled") return reply(429, { code: "throttled" });
    return reply(400, { code: rep?.reason === "empty" ? "empty" : "bad_request" });
  }
  if (!rep.fresh) return reply(200, { ok: true, id: rep.id, duplicate: true });

  // 3. The two emails. Nothing below can turn a saved report into an error.
  const svc = deps.serviceClient();
  const confirmed = typeof user.email === "string" && user.email.includes("@") && !!user.email_confirmed_at;
  let key = String(deps.env?.RESEND_API_KEY ?? "").trim();
  if (!key) {
    try {
      const { data, error } = await svc.rpc("summary_email_key");
      if (error) log.error("report-problem: summary_email_key failed", error.message);
      key = typeof data === "string" ? data.trim() : "";
    } catch (e) {
      log.error("report-problem: summary_email_key threw", String(e?.message ?? e));
    }
  }

  const mail = { support: "skipped", customer: "skipped" };
  let reason = null;
  if (!key) {
    reason = "no_key";
    log.error("report-problem: mail skipped — no resend_api_key in Vault (the report is saved)", rep.id);
  } else {
    try {
      const toSupport = deps.makeSender({ apiKey: key, from: EMAIL_FROM, ...(confirmed ? { replyTo: user.email } : {}) });
      const s = await toSupport(supportReportEmail({ report: rep, userEmail: user.email, replyReachesCustomer: confirmed }), `report-${rep.id}-support`);
      mail.support = s.ok ? "sent" : "failed";
      if (!s.ok) log.error("report-problem: support mail failed", rep.id, s.status);
      if (!confirmed) {
        reason = "unconfirmed";
      } else if (!rep.reply_ok) {
        reason = "daily_limit";
      } else {
        const toCustomer = deps.makeSender({ apiKey: key, from: EMAIL_FROM, replyTo: SUPPORT_ADDRESS });
        const c = await toCustomer(customerReceiptEmail({ report: rep, to: user.email }), `report-${rep.id}-customer`);
        mail.customer = c.ok ? "sent" : "failed";
        if (!c.ok) log.error("report-problem: customer mail failed", rep.id, c.status);
      }
    } catch (e) {
      log.error("report-problem: mail threw", rep.id, String(e?.message ?? e));
      if (mail.support === "skipped") mail.support = "failed";
    }
  }

  // 4. Record it. A failure here is logged; the customer's answer stands.
  try {
    const { error } = await svc.rpc("problem_report_mail_result", {
      p_id: rep.id, p_support: mail.support, p_customer: mail.customer, p_reason: reason,
    });
    if (error) log.error("report-problem: mail result not recorded", rep.id, error.message);
  } catch (e) {
    log.error("report-problem: mail result threw", rep.id, String(e?.message ?? e));
  }
  return reply(200, { ok: true, id: rep.id, mail });
}
