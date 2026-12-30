import { supabase, isSupabaseConfigured } from "../lib/supabase.js";
import { cloudQuotaNote } from "./cloudSync.js";

/* 195.7a — an event's earlier versions, and the events in "אירועים שנמחקו".
 *
 * The server keeps both (migration 20261222100100_event_history): a copy of
 * the cloud row every few hours of editing and before every big deletion, 30
 * days back; and a deleted event for 30 days before it is purged. Nothing
 * here writes an event — a restore is the server's, and the caller then takes
 * the restored row in through useEvents' adoptRestored, which is what keeps
 * the next save on this device from undoing it. */

const notReady = () => new Error("not_configured");

function raise(error) {
  const e = new Error(error?.message || "request failed");
  e.code = error?.code;
  e.hint = error?.hint;
  throw e;
}

/* A version with more records than the event's package (review of 30.12 #3,
 * migration 20261230100500): the server says why in its hint; the numbers
 * are in the message too, for a hint that did not arrive. */
function versionRecordsNote(err) {
  const m = /version_records: the version holds (\d+) records, the package (\d+)/.exec(String(err?.message ?? ""));
  if (!m) return null;
  const hint = typeof err?.hint === "string" && /רשומות/.test(err.hint) ? err.hint : null;
  return hint || `הגרסה הזו מכילה ${m[1]} רשומות, יותר מהחבילה של האירוע (${m[2]}). כדי לשחזר אותה — מגדילים קודם את החבילה.`;
}

/** The versions of one event, newest first — the list only, never a payload. */
export async function listEventVersions(cloudId) {
  if (!isSupabaseConfigured || !supabase) throw notReady();
  if (!cloudId) return [];
  const { data, error } = await supabase
    .from("event_versions")
    .select("id, created_at, reason, actor, guest_count, guest_rows, table_count, seated_rows")
    .eq("event_id", cloudId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(40);
  if (error) raise(error);
  return Array.isArray(data) ? data : [];
}

async function call(fn, args) {
  if (!isSupabaseConfigured || !supabase) throw notReady();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) raise(error);
  return data;
}

export const restoreEventVersion = (versionId) => call("restore_event_version", { p_version: versionId });
export const listDeletedEvents   = async () => { const d = await call("my_deleted_events", {}); return Array.isArray(d) ? d : []; };
export const restoreDeletedEvent = (cloudId) => call("restore_deleted_event", { p_event: cloudId });
export const forgetDeletedEvent  = (cloudId) => call("forget_deleted_event", { p_event: cloudId });

/** What the host is told when one of the calls above fails. */
export function historyErrorNote(err) {
  const code = String(err?.code ?? "");
  // The migration is not on the server yet (PostgREST: unknown function/table).
  if (/^(PGRST202|PGRST205|42883|42P01)$/.test(code) || err?.message === "not_configured") {
    return "האפשרות הזו עוד לא פעילה. נסו שוב מאוחר יותר.";
  }
  const records = versionRecordsNote(err);
  if (records) return records;
  const quota = cloudQuotaNote(err);
  if (quota) return /count/.test(String(err?.message)) ? "הגעתם למספר האירועים המרבי בחשבון. מחקו אירוע אחר ונסו שוב." : quota;
  if (code === "P0002") return "זה כבר לא נמצא — ייתכן שזה השתנה במכשיר אחר. רעננו את הדף.";
  return "לא הצלחנו. בדקו את החיבור ונסו שוב.";
}

/** Why a version exists, in the host's words. */
export function versionReason(v) {
  if (v?.reason === "big_change") return "לפני מחיקה גדולה";
  if (v?.reason === "deletion") return "לפני מחיקה";
  if (v?.reason === "before_restore") return v.actor === "admin" ? "לפני שחזור של צוות התמיכה" : "לפני שחזור";
  return "שמירה אוטומטית";
}

const pad = (n) => String(n).padStart(2, "0");
/** "22.12.2026 · 14:05", in this device's own time. A timestamptz carries its
 *  offset, so `new Date` reads it right (bug class 2 is the date-only string). */
export function versionWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Whole days left before a binned event is purged (0 on its last day). */
export function daysLeft(purgeAtIso, now = Date.now()) {
  const t = new Date(purgeAtIso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((t - now) / 86400000));
}

/** "רשומה אחת · 3 שולחנות" — rows of the list, as everywhere else. */
export function countsLine(rows, tables) {
  const r = rows === 1 ? "רשומה אחת" : `${rows || 0} רשומות`;
  const t = tables === 1 ? "שולחן אחד" : `${tables || 0} שולחנות`;
  return `${r} · ${t}`;
}
