/**
 * Web Push from a Supabase Edge Function (WORKPLAN 166) — VAPID (RFC 8292)
 * and the aes128gcm payload encryption (RFC 8291 over RFC 8188), on WebCrypto
 * alone.
 *
 * WHY NOT THE `web-push` PACKAGE. It is written against Node's `crypto`
 * (createECDH, createCipheriv) and `https`; the edge runtime is Deno. Every
 * primitive the protocol needs — ECDH P-256, HKDF-SHA-256, AES-128-GCM,
 * ECDSA P-256 — is in WebCrypto, which Deno and Node both have, so this file
 * runs unchanged in the function and under vitest. Its output is checked
 * against the RFC 8291 worked example byte for byte, decrypted by an
 * independent implementation on node:crypto, and its VAPID JWT verified by
 * node:crypto (supabase/tests/webPush.test.js).
 *
 * Plain JavaScript, no imports.
 */

const enc = new TextEncoder();

/** base64url → bytes (padding optional). */
export function b64uDecode(s) {
  const t = String(s ?? "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** bytes → base64url, no padding. */
export function b64uEncode(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** A P-256 key as a JWK, from its raw uncompressed public point (and the private scalar). */
function p256Jwk(publicRaw, privateD) {
  if (publicRaw.length !== 65 || publicRaw[0] !== 4) throw new Error("bad P-256 public key");
  const jwk = { kty: "EC", crv: "P-256", x: b64uEncode(publicRaw.slice(1, 33)), y: b64uEncode(publicRaw.slice(33, 65)), ext: true };
  if (privateD) jwk.d = b64uEncode(privateD);
  return jwk;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/**
 * Encrypt one push message for one subscription (RFC 8291, aes128gcm, one record).
 *
 * @param {object} a
 * @param {string} a.p256dh  the subscription's keys.p256dh (base64url)
 * @param {string} a.auth    the subscription's keys.auth (base64url)
 * @param {string|Uint8Array} a.payload
 * @param {Uint8Array} [a.salt]           16 bytes; random when absent (tests pass the RFC's)
 * @param {{publicRaw: Uint8Array, privateD: Uint8Array}} [a.local]  the sender's ephemeral key; random when absent
 * @returns {Promise<Uint8Array>} the request body
 */
export async function encryptPayload({ p256dh, auth, payload, salt, local }) {
  const uaPublic = b64uDecode(p256dh);
  const authSecret = b64uDecode(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("bad subscription keys");
  const plaintext = typeof payload === "string" ? enc.encode(payload) : payload;
  // One record of 4096; the payload plus its delimiter and the 16-byte tag must fit.
  if (plaintext.length > 3993) throw new Error("payload too large");

  let asPublic, asPrivate;
  if (local) {
    asPublic = local.publicRaw;
    asPrivate = await crypto.subtle.importKey("jwk", p256Jwk(local.publicRaw, local.privateD), { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  } else {
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    asPrivate = pair.privateKey;
  }
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256));

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const s = salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(s, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(s, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // 0x02: the last (and only) record's delimiter, no padding.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(s, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, sealed);
}

/**
 * A fresh VAPID key pair, made with WebCrypto (166, 14.12: the server makes
 * its own keys and keeps them in Vault — nobody pastes one). The shapes
 * vapidAuthorization and the browser take: the public key is the raw 65-byte
 * point base64url (87 characters), the private key the 32-byte scalar (43).
 * @returns {Promise<{publicKey: string, privateKey: string}>}
 */
export async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const raw = new Uint8Array(65);
  raw[0] = 4;
  raw.set(b64uDecode(jwk.x), 1);
  raw.set(b64uDecode(jwk.y), 33);
  return { publicKey: b64uEncode(raw), privateKey: jwk.d };
}

/**
 * The VAPID Authorization header for one push service (RFC 8292):
 * `vapid t=<ES256 JWT>, k=<public key>`.
 *
 * @param {object} a
 * @param {string} a.endpoint   the subscription endpoint (its origin is the audience)
 * @param {string} a.publicKey  VAPID public key, base64url raw point (65 bytes)
 * @param {string} a.privateKey VAPID private key, base64url scalar (32 bytes)
 * @param {string} a.subject    "mailto:…" or an https URL
 * @param {number} [a.nowSec]
 */
export async function vapidAuthorization({ endpoint, publicKey, privateKey, subject, nowSec }) {
  const pub = b64uDecode(publicKey);
  const d = b64uDecode(privateKey);
  if (d.length !== 32) throw new Error("bad VAPID private key");
  const key = await crypto.subtle.importKey("jwk", p256Jwk(pub, d), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  const head = b64uEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  // 12 hours: the most push services accept is 24.
  const body = b64uEncode(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: subject })));
  // WebCrypto's ECDSA signature is already r||s — the JWS shape.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${body}`)));
  return `vapid t=${head}.${body}.${b64uEncode(sig)}, k=${publicKey}`;
}

/**
 * Send one notification. Never throws for a push service's answer: the
 * caller reads `status` — 201 delivered, 404/410 the subscription is gone and
 * must be deleted, anything else is kept for the next evening.
 *
 * @param {{endpoint: string, p256dh: string, auth: string}} sub
 * @param {string} payload
 * @param {{publicKey: string, privateKey: string, subject: string}} vapid
 * @param {{ttl?: number, fetch?: typeof fetch, timeoutMs?: number}} [opts]
 * @returns {Promise<{status: number, gone: boolean, ok: boolean}>}
 */
export async function sendWebPush(sub, payload, vapid, opts = {}) {
  const doFetch = opts.fetch || fetch;
  // Not a push service: never sent, and reported gone so the row is deleted.
  if (!isPushEndpoint(sub?.endpoint)) return { status: 0, gone: true, ok: false };
  const body = await encryptPayload({ p256dh: sub.p256dh, auth: sub.auth, payload });
  const res = await doFetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidAuthorization({ endpoint: sub.endpoint, ...vapid }),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      // A summary that arrives the next afternoon is no longer today's.
      TTL: String(opts.ttl ?? 12 * 3600),
      Urgency: "normal",
    },
    body,
    // One slow push service must not hold the whole evening run (review 14.12).
    signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
  });
  const status = res.status;
  return { status, gone: status === 404 || status === 410, ok: status >= 200 && status < 300 };
}

// The push services browsers actually hand out (Chrome/Edge/Android → FCM,
// Firefox → Mozilla autopush, Safari/iOS → Apple, legacy Edge → WNS). The
// endpoint is written by a signed-in user through save_push_subscription, so
// without this list the evening run POSTs to any https address a user stores —
// our server as a request relay (review 14.12; the check existed and was never
// called).
const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com", "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];

/** Is this a push endpoint we will POST to? https, a known push service, a sane length. */
export function isPushEndpoint(url) {
  if (typeof url !== "string" || url.length > 1000) return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some(h => host === h || host.endsWith("." + h));
}
