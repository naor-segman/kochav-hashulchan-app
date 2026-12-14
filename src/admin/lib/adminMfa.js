import { COMPANY } from "../../data/company.js";

/* Second factor for the panel (WORKPLAN 176, spec night2 §5) — TOTP through
   supabase-js 2.106.1's auth.mfa, no SQL. admin_assert already demands aal2
   once a VERIFIED factor exists, so an abandoned enrolment changes nothing
   and nothing here can lock the owner out (§5.3).

   Every function takes the client and returns plain data or throws the
   auth error; mfaErrorMessage() turns that into one Hebrew sentence. */

export const MFA_ISSUER = COMPANY.name;

const unwrap = ({ data, error } = {}) => { if (error) throw error; return data; };

/** { all, totp } — all includes unverified leftovers; totp is verified only. */
export async function listFactors(client) {
  const d = unwrap(await client.auth.mfa.listFactors());
  return { all: d?.all ?? [], totp: d?.totp ?? [] };
}

/** "aal1" / "aal2" now, and what the account could reach. */
export async function assurance(client) {
  const fn = client?.auth?.mfa?.getAuthenticatorAssuranceLevel;
  if (typeof fn !== "function") return { currentLevel: null, nextLevel: null };
  const d = unwrap(await client.auth.mfa.getAuthenticatorAssuranceLevel());
  return { currentLevel: d?.currentLevel ?? null, nextLevel: d?.nextLevel ?? null };
}

/** True when the signed-in session must still type a code (aal1 → aal2). */
export async function needsChallenge(client) {
  try {
    const a = await assurance(client);
    return a.currentLevel === "aal1" && a.nextLevel === "aal2";
  } catch {
    return false;
  }
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** "מכשיר 2 · 2026-12-14" — local calendar parts, never toISOString (bug class 2). */
export function factorName(verifiedCount, now = new Date()) {
  return `מכשיר ${verifiedCount + 1} · ${ymd(now)}`;
}

/**
 * Start an enrolment: remove unverified leftovers first (they block a new
 * one), then enrol a TOTP factor. → { factorId, qr, secret }
 */
export async function startEnrol(client, now = new Date()) {
  const { all, totp } = await listFactors(client);
  for (const f of all.filter((x) => x.status === "unverified")) {
    unwrap(await client.auth.mfa.unenroll({ factorId: f.id }));
  }
  const ask = (friendlyName) => client.auth.mfa.enroll({ factorType: "totp", friendlyName, issuer: MFA_ISSUER });
  let res = await ask(factorName(totp.length, now));
  if (res?.error?.code === "mfa_factor_name_conflict") {
    const t = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    res = await ask(`${factorName(totp.length, now)} ${t}`);
  }
  const d = unwrap(res);
  return { factorId: d.id, qr: d.totp?.qr_code ?? null, secret: d.totp?.secret ?? "" };
}

/** Verify a 6-digit code for a factor; the session becomes aal2. */
export async function verifyCode(client, factorId, code) {
  return unwrap(await client.auth.mfa.challengeAndVerify({ factorId, code }));
}

/** Abandon an enrolment in progress (best effort). */
export async function dropFactor(client, factorId) {
  try { await client.auth.mfa.unenroll({ factorId }); } catch { /* an unverified leftover is cleaned next time */ }
}

/** Remove a verified device, then refresh the session so its level is current. */
export async function removeFactor(client, factorId) {
  unwrap(await client.auth.mfa.unenroll({ factorId }));
  try { await client.auth.refreshSession(); } catch { /* the next request refreshes it */ }
}

export const MFA_MESSAGES = {
  badCode: "הקוד לא נכון או שפג תוקפו — נסו את הקוד הבא שמופיע באפליקציה",
  rate: "יותר מדי ניסיונות. המתינו כמה דקות ונסו שוב.",
  disabled: "האפשרות כבויה בהגדרות השרת — זה שלב טכני שנעשה פעם אחת",
  other: "לא הצלחנו להפעיל — נסו שוב",
  network: "אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.",
};

/** One Hebrew sentence for an auth.mfa failure. */
export function mfaErrorMessage(e, { verb = "enrol" } = {}) {
  const code = typeof e?.code === "string" ? e.code : "";
  const msg = String(e?.message ?? "").toLowerCase();
  if (/_not_enabled$/.test(code) || (/not enabled|disabled/.test(msg) && /mfa|totp|factor/.test(msg))) return MFA_MESSAGES.disabled;
  if (code === "mfa_verification_failed" || code === "mfa_challenge_expired" || code === "mfa_verification_rejected" || /invalid.*(code|totp)|totp.*invalid/.test(msg)) return MFA_MESSAGES.badCode;
  if (code.startsWith("over_") || e?.status === 429 || /rate limit|too many/.test(msg)) return MFA_MESSAGES.rate;
  if (e?.name === "AuthRetryableFetchError" || e?.status === 0 || /failed to fetch|network/.test(msg)) return MFA_MESSAGES.network;
  return verb === "verify" ? "הבדיקה לא הצליחה — נסו שוב" : MFA_MESSAGES.other;
}

/** The two lines for "איבדתם את המכשיר?" (spec night2 §5.2, D8). */
export const LOST_DEVICE = [
  "משתמשים במכשיר השני שהוספתם (טלפון נוסף או מנהל הסיסמאות), ואחרי הכניסה מסירים בהגדרות את המכשיר שאבד.",
  "אין מכשיר שני? מי שמנהל את השרת מסיר את הקוד מהחשבון בלוח הבקרה של השרת, ואז נכנסים בסיסמה בלבד ומפעילים מחדש בשני מכשירים. הפירוט במדריך שבפאנל.",
];

export const SECOND_DEVICE = "מומלץ מאוד: להוסיף מכשיר שני עכשיו (טלפון נוסף, או מנהל הסיסמאות במחשב). אם הטלפון יאבד — המכשיר השני יכניס אתכם.";
