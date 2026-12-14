/**
 * Sending one email through Resend's HTTP API (WORKPLAN 166, the evening
 * summary by email). Plain JavaScript, no imports: the Deno function and
 * vitest both load it, with `fetch` and `sleep` stood in for in the tests.
 *
 *   POST https://api.resend.com/emails   Authorization: Bearer <key>
 *
 * NEVER THROWS. A failure — a timeout, a refused connection, a 4xx/5xx — comes
 * back as { ok: false, status } and the evening run counts it; one host's bad
 * address must not cost the hosts after it their summary.
 *
 * PACE. Resend's default limit is two requests a second per team: the sender
 * keeps `minGapMs` between requests, and a 429 is waited out once (its
 * Retry-After, at most 3 s) and tried again.
 *
 * IDEMPOTENCY. Each email carries an Idempotency-Key (host + Israel's date):
 * Resend keeps it for 24 hours, so a run repeated the same evening cannot
 * send a host the same summary twice even if recording the day failed.
 */
export const RESEND_URL = "https://api.resend.com/emails";
export const EMAIL_TIMEOUT_MS = 10_000;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} a
 * @param {string} a.apiKey
 * @param {string} a.from
 * @param {string} [a.replyTo]
 * @param {typeof fetch} [a.fetch]
 * @param {(ms: number) => Promise<void>} [a.sleep]
 * @param {() => number} [a.clock]
 * @param {number} [a.minGapMs]
 * @param {number} [a.timeoutMs]
 * @returns {(mail: {to: string, subject: string, html: string, text: string, headers?: object}, idempotencyKey?: string)
 *            => Promise<{ok: boolean, status: number, id?: string}>}
 */
export function makeResendSender({
  apiKey, from, replyTo, fetch: doFetch = fetch, sleep = wait, clock = Date.now,
  minGapMs = 550, timeoutMs = EMAIL_TIMEOUT_MS,
}) {
  let last = -Infinity;
  const post = async (mail, idempotencyKey) => {
    const gap = last + minGapMs - clock();
    if (gap > 0) await sleep(gap);
    last = clock();
    const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
    if (idempotencyKey) headers["Idempotency-Key"] = String(idempotencyKey).slice(0, 256);
    const body = {
      from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(mail.headers ? { headers: mail.headers } : {}),
    };
    try {
      const res = await doFetch(RESEND_URL, {
        method: "POST", headers, body: JSON.stringify(body),
        // One slow answer must not hold the whole evening run.
        signal: AbortSignal.timeout(timeoutMs),
      });
      let id;
      if (res.ok) { try { id = (await res.json())?.id; } catch { /* no body */ } }
      return { ok: res.ok, status: res.status, id, retryAfter: res.headers?.get?.("retry-after") };
    } catch {
      return { ok: false, status: 0 };
    }
  };
  return async (mail, idempotencyKey) => {
    if (!mail || typeof mail.to !== "string" || !mail.to.includes("@")) return { ok: false, status: 0 };
    let r = await post(mail, idempotencyKey);
    if (r.status === 429) {
      const s = Number(r.retryAfter);
      await sleep(Math.min(3000, Number.isFinite(s) && s > 0 ? s * 1000 : 1000));
      r = await post(mail, idempotencyKey);
    }
    return { ok: r.ok, status: r.status, ...(r.id ? { id: r.id } : {}) };
  };
}
