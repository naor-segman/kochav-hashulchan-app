import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: false }));
const { fetchSupportBotAccess, readSupportBotAccess, _clearSupportBotAccess } = await import("./supportBotAccess.js");

/* Round 3 (owner 30.12): the menu shows "שאלו את העוזר" only on a clear yes
 * from my_support_bot_access — anything else hides it (the server's gate,
 * claim_support_turn, refuses the rest anyway). */
const client = (answer) => ({ rpc: vi.fn(async () => answer) });

beforeEach(() => _clearSupportBotAccess());

describe("supportBotAccess", () => {
  it("yes only when the server says allowed: true", async () => {
    expect(await fetchSupportBotAccess(client({ data: { allowed: true, why: "paid" }, error: null }))).toBe(true);
    expect(await fetchSupportBotAccess(client({ data: { allowed: false, why: null }, error: null }))).toBe(false);
    expect(await fetchSupportBotAccess(client({ data: null, error: { code: "PGRST202" } }))).toBe(false);
    expect(await fetchSupportBotAccess({ rpc: async () => { throw new Error("offline"); } })).toBe(false);
    expect(await fetchSupportBotAccess(null)).toBe(false);
  });
  it("asks my_support_bot_access, once per account while it is fresh; a 'no' is asked again", async () => {
    const yes = client({ data: { allowed: true }, error: null });
    expect(await readSupportBotAccess("u1", yes)).toBe(true);
    expect(await readSupportBotAccess("u1", yes)).toBe(true);
    expect(yes.rpc).toHaveBeenCalledTimes(1);
    expect(yes.rpc).toHaveBeenCalledWith("my_support_bot_access");
    const no = client({ data: { allowed: false }, error: null });
    await readSupportBotAccess("u2", no);
    await readSupportBotAccess("u2", no);
    expect(no.rpc).toHaveBeenCalledTimes(2);
    expect(await readSupportBotAccess(null, yes)).toBe(false);
  });
});
