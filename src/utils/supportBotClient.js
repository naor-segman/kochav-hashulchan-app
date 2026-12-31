/**
 * The support assistant, from the app's side (WORKPLAN 195, 16c/16d).
 *
 * The server keeps no conversation: every turn sends the whole of it, and the
 * screen the customer is on. Whatever goes wrong — no Supabase in this build,
 * the function not deployed yet, the day's ceiling, the model down, a timeout
 * — comes back as `{ ok: false }`, and the panel offers "להעביר לצוות" in its
 * place. It never throws.
 */
import { readFunctionFailure } from "./functionError.js";
import { MAX_TURNS, MAX_INPUT, handoffMessage } from "../../supabase/functions/_shared/supportBot.js";
import { BOT_NAME } from "../../supabase/functions/_shared/botPersona.js";

export { BOT_NAME, MAX_TURNS, MAX_INPUT, handoffMessage };

/**
 * @param {object|null} client   the Supabase client (null when not configured)
 * @param {{messages: {role: "user"|"assistant", text: string}[], screen?: string}} req
 * @returns {Promise<{ok: true, answer: string, handoff: boolean} | {ok: false, capped: boolean, noAccess?: true}>}
 */
export async function askSupportBot(client, req) {
  if (!client?.functions?.invoke) return { ok: false, capped: false };
  try {
    const { data, error } = await client.functions.invoke("support-bot", { body: req });
    const failure = await readFunctionFailure(error, data);
    // no_access (round 3): neither a paid package nor the admin's opening —
    // the panel points to the contact form instead of a hand-off.
    if (failure) return { ok: false, capped: failure.code === "limit", ...(failure.code === "no_access" ? { noAccess: true } : {}) };
    if (typeof data?.answer !== "string" || !data.answer.trim()) return { ok: false, capped: false };
    return { ok: true, answer: data.answer.trim(), handoff: data.handoff === true };
  } catch {
    return { ok: false, capped: false };
  }
}
