/**
 * The package-help chat, from the page's side (WORKPLAN 181 part 2).
 *
 * The server keeps no conversation: every turn sends the whole of it. Whatever goes wrong — no Supabase in this
 * build, the function not deployed yet, a ceiling, the model down, a timeout —
 * comes back as `{ ok: false }`, and the window offers WhatsApp in its place.
 * It never throws.
 */
import { readFunctionFailure } from "./functionError.js";
import { MAX_TURNS, MAX_INPUT } from "../../supabase/functions/_shared/packageAdvisor.js";
import { BOT_NAME } from "../../supabase/functions/_shared/botPersona.js";

export { BOT_NAME, MAX_TURNS, MAX_INPUT };

/** A random id for one conversation — the server counts turns by it. Held in
 *  memory only: a new window is a new conversation. */
export function newConversationId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch { /* fall through */ }
  return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

/**
 * @param {object|null} client   the Supabase client (null when not configured)
 * @param {{session: string, messages: {role: "user"|"assistant", text: string}[], context: {type?: string, records?: string}}} req
 * @returns {Promise<{ok: true, answer: string, package: string, handoff: boolean}
 *                 | {ok: false, capped: boolean}>}
 */
export async function askAdvisor(client, req) {
  if (!client?.functions?.invoke) return { ok: false, capped: false };
  try {
    const { data, error } = await client.functions.invoke("package-advisor", { body: req });
    const failure = await readFunctionFailure(error, data);
    if (failure) return { ok: false, capped: failure.code === "limit" };
    if (typeof data?.answer !== "string" || !data.answer.trim()) return { ok: false, capped: false };
    return { ok: true, answer: data.answer.trim(), package: String(data.package ?? "none"), handoff: data.handoff === true };
  } catch {
    return { ok: false, capped: false };
  }
}
