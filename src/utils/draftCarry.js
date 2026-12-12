// Drafts made without an account, carried into the account that signs in
// (33d, owner 2.10).
//
// A draft in the logged-out bucket used to join WHICHEVER account signed in
// next on that browser — on a shared computer, a stranger's guest list, with
// phone numbers, landing in someone else's account. Now a draft joins an
// account only when the person says so: by the banner after signing in, or by
// starting the signup or login from INSIDE the draft (the "הצטרפו" button in
// the app header, the "כדי לשתף צריך חשבון" dialog). The second is the same
// consent, given one screen earlier, and the dialog promises "כל מה שבניתם עד
// עכשיו עובר איתכם" — so it has to come along without a further question.
//
// The mark lives in sessionStorage (this tab only) and expires: a signup
// abandoned half an hour ago does not authorise whoever signs in next.

const KEY = "kochav_carry_drafts";
export const CARRY_TTL_MS = 30 * 60 * 1000;

/** Called by a signup/login link shown inside the logged-out app. */
export function markDraftCarry(now = Date.now()) {
  try { sessionStorage.setItem(KEY, String(now)); } catch { /* private mode: the banner still asks */ }
}

/** Whether a fresh mark is set, without spending it — the signup page asks,
 *  so the account can say "a draft is waiting on the device you signed up
 *  from" when the link is confirmed on another one (192 ACC-03). */
export function peekDraftCarry(now = Date.now()) {
  try {
    const at = Number(sessionStorage.getItem(KEY));
    return at > 0 && now >= at && now - at < CARRY_TTL_MS;
  } catch {
    return false;
  }
}

/** Read once, at sign-in. Always clears the mark; true only while it is fresh. */
export function takeDraftCarry(now = Date.now()) {
  try {
    const at = Number(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    return at > 0 && now >= at && now - at < CARRY_TTL_MS;
  } catch {
    return false;
  }
}

/* Which BROWSER the signup with a draft was made in (verifier, 192 ACC-03).
 * The carry mark above is per tab, so the confirmation link opened in a new
 * tab of the same browser read "on the device you signed up from" — about
 * the very computer it was on. This one is per browser and names the
 * address, so the confirmation page can tell "this browser, another tab" from
 * "another device". It authorises nothing: it only picks the wording. It
 * lasts as long as a confirmation link does (a day). */
const SIGNUP_HERE_KEY = "kochav_signup_draft_here";
export const SIGNUP_HERE_TTL_MS = 24 * 60 * 60 * 1000;

export function markSignupDraftHere(email, now = Date.now()) {
  try { localStorage.setItem(SIGNUP_HERE_KEY, JSON.stringify({ email: String(email).trim().toLowerCase(), at: now })); } catch { /* blocked */ }
}

/** Was the signup for this address, with a draft, made in this browser? */
export function signupDraftHere(email, now = Date.now()) {
  try {
    const m = JSON.parse(localStorage.getItem(SIGNUP_HERE_KEY) || "null");
    if (!m || !email || m.email !== String(email).trim().toLowerCase()) return false;
    return m.at > 0 && now >= m.at && now - m.at < SIGNUP_HERE_TTL_MS;
  } catch {
    return false;
  }
}

export function clearSignupDraftHere() {
  try { localStorage.removeItem(SIGNUP_HERE_KEY); } catch { /* blocked */ }
}

const declinedKey = (userId) => `kochav_drafts_declined_${userId}`;

/** Draft ids this account said "not mine" to — never offered to it again. */
export function readDeclinedDrafts(userId) {
  try {
    const ids = JSON.parse(localStorage.getItem(declinedKey(userId)) || "[]");
    return new Set(Array.isArray(ids) ? ids.filter(x => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function addDeclinedDrafts(userId, ids) {
  const all = readDeclinedDrafts(userId);
  ids.forEach(id => all.add(id));
  // Capped: ids of drafts long gone are worth nothing, and this must not grow forever.
  try { localStorage.setItem(declinedKey(userId), JSON.stringify([...all].slice(-200))); } catch { /* best effort */ }
}
