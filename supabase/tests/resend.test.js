// 166 — one email through Resend: the request on the wire, never a throw,
// a 10-second deadline, the pace, and one retry on 429.
import { describe, it, expect } from "vitest";
import { makeResendSender, RESEND_URL, EMAIL_TIMEOUT_MS } from "../functions/_shared/resend.js";

const MAIL = { to: "host@example.com", subject: "סיכום היום", html: "<p>שלום</p>", text: "שלום", headers: { "List-Unsubscribe": "<https://x/account>" } };
const res = (status, body = {}, headers = {}) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
});

function harness(answers) {
  const calls = [], slept = [];
  let t = 1000;
  const fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  };
  const send = makeResendSender({ apiKey: "re_test_key", from: "Unica Plan <plan@unica-events.co.il>", replyTo: "plansupport@unica-events.co.il",
    fetch, sleep: async (ms) => { slept.push(ms); t += ms; }, clock: () => t });
  return { send, calls, slept };
}

describe("makeResendSender", () => {
  it("POSTs to Resend with the key, the idempotency key and the mail", async () => {
    const { send, calls } = harness([res(200, { id: "em_1" })]);
    const r = await send(MAIL, "daily-summary/u1/2026-12-14");
    expect(r).toEqual({ ok: true, status: 200, id: "em_1" });
    expect(calls[0].url).toBe(RESEND_URL);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.Authorization).toBe("Bearer re_test_key");
    expect(calls[0].init.headers["Idempotency-Key"]).toBe("daily-summary/u1/2026-12-14");
    expect(calls[0].body).toEqual({
      from: "Unica Plan <plan@unica-events.co.il>", to: ["host@example.com"], subject: "סיכום היום",
      html: "<p>שלום</p>", text: "שלום", reply_to: "plansupport@unica-events.co.il", headers: { "List-Unsubscribe": "<https://x/account>" },
    });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(EMAIL_TIMEOUT_MS).toBe(10_000);
  });

  it("a failure is returned, never thrown: an error status, a network error, a timeout", async () => {
    const { send } = harness([res(422, { message: "bad" }), new TypeError("network"), Object.assign(new Error("t"), { name: "TimeoutError" })]);
    expect(await send(MAIL)).toEqual({ ok: false, status: 422 });
    expect(await send(MAIL)).toEqual({ ok: false, status: 0 });
    expect(await send(MAIL)).toEqual({ ok: false, status: 0 });
  });

  it("the deadline really aborts a request that does not answer", async () => {
    const send = makeResendSender({ apiKey: "k", from: "f", timeoutMs: 30,
      fetch: (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))) });
    expect(await send(MAIL)).toEqual({ ok: false, status: 0 });
  });

  it("no address: nothing sent", async () => {
    const { send, calls } = harness([]);
    expect(await send({ ...MAIL, to: "" })).toEqual({ ok: false, status: 0 });
    expect(calls).toEqual([]);
  });

  it("keeps a gap between requests (Resend: two a second)", async () => {
    const { send, slept } = harness([res(200), res(200)]);
    await send(MAIL); await send(MAIL);
    expect(slept).toEqual([550]);
  });

  it("a 429 is waited out once (Retry-After, at most 3 s) and tried again", async () => {
    const { send, calls, slept } = harness([res(429, {}, { "retry-after": "10" }), res(200, { id: "em_2" })]);
    expect(await send(MAIL, "k")).toEqual({ ok: true, status: 200, id: "em_2" });
    expect(calls.length).toBe(2);
    expect(slept[0]).toBe(3000);
    const h2 = harness([res(429), res(429)]);
    expect(await h2.send(MAIL)).toEqual({ ok: false, status: 429 });
    expect(h2.calls.length).toBe(2);
  });
});
