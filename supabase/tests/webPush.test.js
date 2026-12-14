// 166 — Web Push on WebCrypto: the RFC 8291 worked example byte for byte, a
// round trip through an independent decryption (node:crypto), and a VAPID JWT
// that node:crypto verifies with the public key.
import { describe, it, expect } from "vitest";
import { createECDH, createDecipheriv, createPublicKey, verify, hkdfSync, generateKeyPairSync } from "node:crypto";
import { encryptPayload, vapidAuthorization, sendWebPush, b64uDecode, b64uEncode, isPushEndpoint, generateVapidKeys } from "../functions/_shared/webPush.js";
import { readFileSync } from "node:fs";

// RFC 8291, Appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** An independent RFC 8291 decryption on node:crypto (createECDH / hkdfSync / createDecipheriv). */
function decrypt(body, uaPrivateB64u, authB64u) {
  const b = Buffer.from(body);
  const salt = b.subarray(0, 16);
  const idlen = b[20];
  const asPublic = b.subarray(21, 21 + idlen);
  const sealed = b.subarray(21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(b64uDecode(uaPrivateB64u)));
  const uaPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, Buffer.from(b64uDecode(authB64u)), info, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);   // the last record's delimiter
  return { text: plain.subarray(0, plain.length - 1).toString("utf8"), rs: b.readUInt32BE(16) };
}

describe("aes128gcm (RFC 8291)", () => {
  it("reproduces the RFC's worked example byte for byte", async () => {
    const body = await encryptPayload({
      p256dh: RFC.uaPublic, auth: RFC.auth, payload: RFC.plaintext, salt: b64uDecode(RFC.salt),
      local: { publicRaw: b64uDecode(RFC.asPublic), privateD: b64uDecode(RFC.asPrivate) },
    });
    expect(b64uEncode(body)).toBe(RFC.body);
  });

  it("the RFC's own message decrypts with the independent decryption (the check checks)", () => {
    expect(decrypt(b64uDecode(RFC.body), RFC.uaPrivate, RFC.auth).text).toBe(RFC.plaintext);
  });

  it("a fresh key and salt every time, and it decrypts — Hebrew included", async () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const p256dh = b64uEncode(ecdh.getPublicKey());
    const auth = b64uEncode(new Uint8Array(16).map((_, i) => i * 7));
    const payload = JSON.stringify({ title: "החתונה — סיכום היום", body: "3 אישרו · 1 לא מגיעים" });
    const a = await encryptPayload({ p256dh, auth, payload });
    const b = await encryptPayload({ p256dh, auth, payload });
    expect(b64uEncode(a)).not.toBe(b64uEncode(b));
    const out = decrypt(a, b64uEncode(ecdh.getPrivateKey()), auth);
    expect(out.text).toBe(payload);
    expect(out.rs).toBe(4096);
  });

  it("refuses bad keys and an oversized payload", async () => {
    await expect(encryptPayload({ p256dh: "AAAA", auth: RFC.auth, payload: "x" })).rejects.toThrow();
    await expect(encryptPayload({ p256dh: RFC.uaPublic, auth: RFC.auth, payload: "x".repeat(4000) })).rejects.toThrow(/too large/);
  });
});

function vapidKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
  return { publicKey: b64uEncode(pub), privateKey: jwk.d, nodePublic: publicKey };
}

describe("VAPID (RFC 8292)", () => {
  it("an ES256 JWT for the push service's origin that verifies with the public key", async () => {
    const k = vapidKeys();
    const h = await vapidAuthorization({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc:def", publicKey: k.publicKey, privateKey: k.privateKey,
      subject: "mailto:plansupport@example.com", nowSec: 1_800_000_000,
    });
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
    expect(m).toBeTruthy();
    expect(m[4]).toBe(k.publicKey);
    expect(JSON.parse(Buffer.from(m[1], "base64url"))).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(Buffer.from(m[2], "base64url"))).toEqual({
      aud: "https://fcm.googleapis.com", exp: 1_800_000_000 + 12 * 3600, sub: "mailto:plansupport@example.com",
    });
    const sig = Buffer.from(m[3], "base64url");
    expect(sig.length).toBe(64);
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64uEncode(b64uDecode(k.publicKey).slice(1, 33)), y: b64uEncode(b64uDecode(k.publicKey).slice(33)) }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: "ieee-p1363" }, sig)).toBe(true);
    // And not for other bytes.
    expect(verify("sha256", Buffer.from(`${m[1]}.${m[2]}x`), { key, dsaEncoding: "ieee-p1363" }, sig)).toBe(false);
  });
});

describe("sendWebPush", () => {
  const sub = () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", p256dh: b64uEncode(ecdh.getPublicKey()), auth: "BTBZMqHH6r4Tts7J_aSIgg", priv: ecdh.getPrivateKey() };
  };

  it("POSTs the encrypted body with the protocol's headers", async () => {
    const s = sub();
    const calls = [];
    const r = await sendWebPush(s, '{"title":"x"}', vapidKeys(), { fetch: async (url, init) => { calls.push({ url, init }); return { status: 201 }; } });
    expect(r).toEqual({ status: 201, gone: false, ok: true });
    expect(calls[0].url).toBe(s.endpoint);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(calls[0].init.headers.TTL).toBe("43200");
    expect(calls[0].init.headers.Authorization).toMatch(/^vapid t=.+, k=.+$/);
    expect(decrypt(calls[0].init.body, b64uEncode(s.priv), s.auth).text).toBe('{"title":"x"}');
  });

  it("404 and 410 mean the subscription is gone; 500 is kept", async () => {
    for (const [status, gone, ok] of [[410, true, false], [404, true, false], [500, false, false], [429, false, false]]) {
      expect(await sendWebPush(sub(), "x", vapidKeys(), { fetch: async () => ({ status }) })).toEqual({ status, gone, ok });
    }
  });

  it("a stored address that is not a push service is never fetched, and reported gone", async () => {
    let called = 0;
    const s = { ...sub(), endpoint: "https://evil.example/collect" };
    const r = await sendWebPush(s, "x", vapidKeys(), { fetch: async () => { called++; return { status: 201 }; } });
    expect(called).toBe(0);
    expect(r).toEqual({ status: 0, gone: true, ok: false });
  });

  it("the push request carries a timeout signal", async () => {
    let init;
    await sendWebPush(sub(), "x", vapidKeys(), { fetch: async (_u, i) => { init = i; return { status: 201 }; } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("only known push services", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x",
                      "https://web.push.apple.com/QX", "https://wns2-db5p.notify.windows.com/w/?token=x"]) {
      expect(isPushEndpoint(ok)).toBe(true);
    }
    for (const bad of ["https://evil.example/x", "https://fcm.googleapis.com.evil.example/x", "https://evilfcm.googleapis.com/x",
                       "https://fcm.googleapis.com:8443/x", "https://u:p@fcm.googleapis.com/x", "https://localhost/x", "https://127.0.0.1/x"]) {
      expect(isPushEndpoint(bad)).toBe(false);
    }
  });

  it("only https endpoints", () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/x")).toBe(true);
    expect(isPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isPushEndpoint("javascript:alert(1)")).toBe(false);
    expect(isPushEndpoint("https://x/" + "a".repeat(1000))).toBe(false);
    expect(isPushEndpoint(null)).toBe(false);
  });
});

// 166, 14.12: the server makes its own pair and keeps it in Vault.
describe("generateVapidKeys", () => {
  it("a P-256 pair in the shapes the browser and vapidAuthorization take, and they belong together", async () => {
    const k = await generateVapidKeys();
    expect(k.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(k.privateKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const raw = b64uDecode(k.publicKey);
    expect(raw[0]).toBe(4);
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(b64uDecode(k.privateKey)));
    expect(b64uEncode(ecdh.getPublicKey())).toBe(k.publicKey);
    // It signs, and the signature verifies with the public half.
    const h = await vapidAuthorization({ endpoint: "https://fcm.googleapis.com/x", ...k, subject: "mailto:a@b.co", nowSec: 1_800_000_000 });
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64uEncode(raw.slice(1, 33)), y: b64uEncode(raw.slice(33)) }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(m[3], "base64url"))).toBe(true);
  });
  it("a new pair every time", async () => {
    const [a, b] = await Promise.all([generateVapidKeys(), generateVapidKeys()]);
    expect(a.privateKey).not.toBe(b.privateKey);
  });
});

describe("send-daily-summary needs no secret set by hand (14.12)", () => {
  const src = readFileSync(new URL("../functions/send-daily-summary/index.ts", import.meta.url), "utf8");
  it("checks the caller against Vault when DAILY_SUMMARY_SECRET is unset, never lets an empty header through", () => {
    expect(src).toMatch(/rpc\("daily_summary_secret_ok", \{ p_secret: got \}\)/);
    expect(src).toMatch(/if \(got\.length < 16\) return json\(\{ error: "forbidden" \}, 403\)/);
    expect(src).toMatch(/okSecret !== true\) return json\(\{ error: "forbidden" \}, 403\)/);
  });
  it("reads the VAPID pair from Vault and makes one on the first run", () => {
    expect(src).toMatch(/rpc\("push_vapid_keys"\)/);
    expect(src).toMatch(/generateVapidKeys\(\)/);
    expect(src).toMatch(/rpc\("push_store_vapid_keys"/);
    expect(src).toMatch(/mailto:plansupport@unica-events\.co\.il/);
  });
});
