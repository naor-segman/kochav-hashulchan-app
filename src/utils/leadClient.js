import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

/**
 * A lead from the site, from the page's side (WORKPLAN 195, owner's decision
 * 17): the /feedback form sent WITHOUT an account and with a way to reach the
 * sender, and the package chat's "נחזור אליכם" (a phone + the consent box).
 *
 * Goes to the submit-lead edge function: saved for the panel's "לידים" and
 * emailed to plan@. When the function cannot be reached — not deployed yet
 * (404), no network, a server error — the lead still goes in through the
 * submit_lead RPC, as anon: saved, no email. The person is told "received"
 * either way, because it was. Only a real refusal (too many, or a field the
 * server will not take) says otherwise.
 *
 * @param {{ source: "form"|"bot", contact: string, message?: string, context?: object, consent?: boolean }} lead
 * @returns {Promise<{ ok: true } | { ok: false, reason: "throttled"|"invalid"|"error"|"offline"|"empty" }>}
 */
/**
 * Is this a way to get back to someone — an address or a phone? The server's
 * rule (submit_lead, 20261230100200): an email shape, or 9–15 digits. Anything
 * else ("דנה", "בפייסבוק") is not a lead; the /feedback form then saves the
 * message as anonymous feedback with the text kept (review of 30.12 #7).
 */
export function isReachableContact(contact) {
  const c = String(contact || "").trim().slice(0, 200);
  if (!c) return false;
  const digits = c.replace(/[^0-9]/g, "");
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c) || (digits.length >= 9 && digits.length <= 15);
}

export async function submitLead({ source, contact, message, context, consent = false }, { client = supabase } = {}) {
  const who = String(contact || "").trim().slice(0, 200);
  if (!who) return { ok: false, reason: "empty" };
  if (!isSupabaseConfigured || !client) return { ok: false, reason: "offline" };
  const body = {
    source,
    contact: who,
    message: String(message || "").trim().slice(0, 4000) || null,
    context: context && typeof context === "object" ? context : null,
    consent: consent === true,
  };
  try {
    const { data, error } = await client.functions.invoke("submit-lead", { body });
    if (!error && data?.ok) return { ok: true };
    const status = typeof error?.context?.status === "number" ? error.context.status : 0;
    if (status === 429) return { ok: false, reason: "throttled" };
    if (status === 400) return { ok: false, reason: "invalid" };
    // 403 / 404 / 5xx / no answer: the RPC below.
  } catch { /* the RPC below */ }
  try {
    const { data, error } = await client.rpc("submit_lead", {
      p_source: body.source, p_contact: body.contact, p_message: body.message,
      p_context: body.context, p_consent: body.consent,
    });
    if (!error && data?.ok) return { ok: true };
    if (data?.reason === "throttled") return { ok: false, reason: "throttled" };
    if (data && data.ok === false) return { ok: false, reason: "invalid" };
  } catch { /* below */ }
  return { ok: false, reason: "error" };
}
