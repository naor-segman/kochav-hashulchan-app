/**
 * The evening summary by email — the account's choice (WORKPLAN 166, owner
 * 14.12: "כן, עם אופציה לבחירה אם הם רוצים גם למייל").
 *
 * Per ACCOUNT, not per device (push is per device): the server keeps it in
 * summary_prefs, which the account reads (RLS) and writes only through
 * set_summary_email(). Offered only while summary_email_available() says the
 * server can send email at all — no switch that cannot work.
 * Migration 20261214300200_summary_email.sql.
 */
import { supabase, isSupabaseConfigured } from "../lib/supabase.js";

/**
 * { available, on } for the account signed in. Any failure reads as "not
 * available": the switch is simply not shown.
 */
export async function loadSummaryEmail() {
  if (!isSupabaseConfigured || !supabase) return { available: false, on: false };
  try {
    const { data: available, error } = await supabase.rpc("summary_email_available");
    if (error || available !== true) return { available: false, on: false };
    const { data: row, error: readErr } = await supabase.from("summary_prefs").select("summary_email").maybeSingle();
    if (readErr) return { available: false, on: false };
    return { available: true, on: row?.summary_email === true };
  } catch {
    return { available: false, on: false };
  }
}

/** Store the choice; resolves to what the server stored. Throws on failure. */
export async function setSummaryEmail(on) {
  const { data, error } = await supabase.rpc("set_summary_email", { p_on: !!on });
  if (error) throw error;
  return data === true;
}
